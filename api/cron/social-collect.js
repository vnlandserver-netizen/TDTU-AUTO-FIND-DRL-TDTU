'use strict';

const { timingSafeEqual } = require('node:crypto');
const { toActivityRows } = require('../_lib/social');

function cronAuthorized(req) {
  const secret = String(process.env.CRON_SECRET || '');
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+([^\s]+)$/i);
  if (secret.length < 32 || !match) return false;
  const a = Buffer.from(secret, 'utf8');
  const b = Buffer.from(match[1], 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function supabaseEndpoint(path) {
  const base = new URL(process.env.SUPABASE_URL || '');
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  return new URL(`/rest/v1/${path}`, base.origin);
}

function supabaseHeaders(extra = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  return {
    apikey: key,
    ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
    ...extra
  };
}

async function supabaseRequest(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(supabaseEndpoint(path), {
      ...options,
      signal: controller.signal,
      headers: supabaseHeaders({ Accept: 'application/json', ...(options.headers || {}) })
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  } finally { clearTimeout(timer); }
}

async function fetchMetaPage(source, token, version) {
  const endpoint = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(source.external_id)}/posts`);
  endpoint.searchParams.set('fields', 'id,message,permalink_url,created_time,full_picture');
  endpoint.searchParams.set('limit', '100');
  // Keep the long-lived Meta token out of the URL so it is not exposed in access logs.

  const since = source.last_fetched_at ? Date.parse(source.last_fetched_at) : Date.now() - 14 * 86400000;
  if (Number.isFinite(since)) endpoint.searchParams.set('since', String(Math.floor(Math.max(since - 2 * 86400000, Date.now() - 30 * 86400000) / 1000)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': 'TDTU-HUB-SocialCollector/1.6.4' }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.error) {
      const detail = body.error?.message || `HTTP ${response.status}`;
      throw new Error(`Meta Graph API: ${String(detail).slice(0, 240)}`);
    }
    return Array.isArray(body.data) ? body.data : [];
  } finally { clearTimeout(timer); }
}

async function updateSource(sourceId, fields) {
  const endpoint = supabaseEndpoint('tdtu_social_sources');
  endpoint.searchParams.set('id', `eq.${sourceId}`);
  await supabaseRequest(`${endpoint.pathname.replace('/rest/v1/', '')}${endpoint.search}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() })
  });
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!cronAuthorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized.' });

  const startedAt = Date.now();
  const metaToken = String(process.env.META_GRAPH_ACCESS_TOKEN || '');
  const version = String(process.env.META_GRAPH_API_VERSION || '');
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(200).json({ ok: true, configured: false, skipped: 'supabase_not_configured' });
  }
  if (!metaToken || !/^v\d+\.\d+$/.test(version)) {
    return res.status(200).json({
      ok: true, configured: false, skipped: 'meta_not_configured',
      message: 'Đã có bộ thu thập Facebook Page nhưng chưa cấu hình META_GRAPH_ACCESS_TOKEN và META_GRAPH_API_VERSION.'
    });
  }

  try {
    const sourceEndpoint = supabaseEndpoint('tdtu_social_sources');
    sourceEndpoint.searchParams.set('select', 'id,name,url,external_id,source_type,collect_mode,last_fetched_at');
    sourceEndpoint.searchParams.set('active', 'eq.true');
    sourceEndpoint.searchParams.set('source_type', 'eq.page');
    sourceEndpoint.searchParams.set('collect_mode', 'eq.meta_graph');
    sourceEndpoint.searchParams.set('order', 'last_fetched_at.asc.nullsfirst');
    sourceEndpoint.searchParams.set('limit', String(Math.min(8, Math.max(1, Number(process.env.META_SOCIAL_MAX_SOURCES) || 5))));
    const sources = await supabaseRequest(`${sourceEndpoint.pathname.replace('/rest/v1/', '')}${sourceEndpoint.search}`);
    if (!Array.isArray(sources)) throw new Error('Supabase trả về danh sách nguồn Facebook không hợp lệ.');

    const result = { ok: true, configured: true, sourcesChecked: sources.length, sourceFailures: 0, postsRead: 0, activityCandidates: 0, saved: 0, skippedNonActivity: 0, durationMs: 0 };
    // Fetch Page feeds concurrently, then perform one Supabase upsert. This
    // keeps the function within Vercel's execution budget when several Pages
    // are registered and reduces the number of database round trips.
    const checks = await Promise.all(sources.map(async source => {
      try {
        const graphPosts = await fetchMetaPage(source, metaToken, version);
        const rows = toActivityRows(source, graphPosts);
        return { source, ok: true, graphPosts, rows, error: '' };
      } catch (error) {
        return { source, ok: false, graphPosts: [], rows: [], error: String(error.message || 'Facebook request failed').slice(0, 300) };
      }
    }));
    for (const check of checks) {
      result.postsRead += check.graphPosts.length;
      result.activityCandidates += check.rows.length;
      result.skippedNonActivity += Math.max(0, check.graphPosts.length - check.rows.length);
      if (!check.ok) result.sourceFailures += 1;
    }

    const candidates = checks.flatMap(check => check.rows);
    let persistenceError = '';
    if (candidates.length) {
      try {
        const endpoint = supabaseEndpoint('tdtu_news');
        endpoint.searchParams.set('on_conflict', 'url');
        const saved = await supabaseRequest(`${endpoint.pathname.replace('/rest/v1/', '')}${endpoint.search}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=representation'
          },
          body: JSON.stringify(candidates)
        });
        result.saved = Array.isArray(saved) ? saved.length : candidates.length;
      } catch (error) {
        persistenceError = String(error.message || 'Supabase upsert failed').slice(0, 300);
        result.sourceFailures += checks.filter(check => check.ok && check.rows.length).length;
      }
    }

    const now = new Date().toISOString();
    const updates = await Promise.all(checks.map(async check => {
      let lastError = check.ok ? persistenceError : check.error;
      if (check.ok && !persistenceError) {
        try {
          await updateSource(check.source.id, { last_fetched_at: now, last_success_at: now, last_error: null });
          return { statusUpdated: true, error: '' };
        } catch (error) {
          lastError = String(error.message || 'Could not update source status').slice(0, 300);
        }
      }
      try {
        // Preserve last_fetched_at on failures so the next attempt retries the same overlap window.
        await updateSource(check.source.id, { last_error: lastError || 'Chưa lưu được bài đăng.' });
        return { statusUpdated: true, error: lastError || 'Chưa lưu được bài đăng.' };
      } catch (error) {
        const detail = String(error.message || 'Could not update source status').slice(0, 300);
        console.warn('[cron/social-collect] source status update failed:', detail);
        return { statusUpdated: false, error: lastError || detail };
      }
    }));
    result.sourceFailures += updates.filter(update => !update.statusUpdated).length;
    result.sourceResults = checks.map((check, index) => {
      const update = updates[index];
      const error = !check.ok ? check.error : (persistenceError || update.error || '');
      return {
        name: check.source.name,
        url: check.source.url,
        status: check.ok && !persistenceError && update.statusUpdated ? 'success' : 'failed',
        postsRead: check.graphPosts.length,
        activityCandidates: check.rows.length,
        error: String(error || '').slice(0, 300)
      };
    });
    result.durationMs = Date.now() - startedAt;
    result.status = result.sourceFailures ? (result.sourcesChecked > result.sourceFailures ? 'partial' : 'failed') : 'success';
    return res.status(200).json(result);
  } catch (error) {
    console.error('[cron/social-collect]', error);
    return res.status(500).json({ ok: false, error: 'Facebook collection failed. Check Vercel function logs.' });
  }
};
