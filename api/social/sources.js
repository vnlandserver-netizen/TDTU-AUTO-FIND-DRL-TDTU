'use strict';

const { timingSafeEqual } = require('node:crypto');
const { normalizeSocialSource } = require('../_lib/social');

function adminAuthorized(req) {
  const expected = String(process.env.TDTU_HUB_ADMIN_TOKEN || '');
  const supplied = String(req.headers['x-tdtu-admin-token'] || '');
  if (expected.length < 32 || !supplied) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function supabaseHeaders(key, extra = {}) {
  return {
    apikey: key,
    ...(String(key).startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
    ...extra
  };
}

function supabaseEndpoint(path, env = process.env) {
  const base = new URL(env.SUPABASE_URL || '');
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  return new URL(`/rest/v1/${path}`, base.origin);
}

async function requestSupabase(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(supabaseEndpoint(path), {
      ...options,
      signal: controller.signal,
      headers: supabaseHeaders(key, { Accept: 'application/json', ...(options.headers || {}) })
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}: ${body.slice(0, 350)}`);
    return body ? JSON.parse(body) : null;
  } finally { clearTimeout(timer); }
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (_) { return {}; }
  }
  return {};
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!adminAuthorized(req)) return res.status(401).json({ ok: false, error: 'Admin token không hợp lệ hoặc chưa được cấu hình.' });

  try {
    if (req.method === 'GET') {
      const endpoint = supabaseEndpoint('tdtu_social_sources');
      endpoint.searchParams.set('select', 'id,platform,source_type,name,url,external_id,collect_mode,active,last_fetched_at,last_success_at,last_error,created_at');
      endpoint.searchParams.set('order', 'created_at.desc');
      endpoint.searchParams.set('limit', '200');
      const rows = await requestSupabase(`${endpoint.pathname.replace('/rest/v1/', '')}${endpoint.search}`, { method: 'GET' });
      return res.status(200).json({ ok: true, sources: Array.isArray(rows) ? rows : [] });
    }

    const body = readBody(req);
    if (req.method === 'POST') {
      if (Array.isArray(body.sources)) {
        if (body.sources.length < 1 || body.sources.length > 100) {
          return res.status(400).json({ ok: false, error: 'Mỗi lần nhập hàng loạt cần từ 1 đến 100 nguồn.' });
        }
        const normalized = [];
        const errors = [];
        body.sources.forEach((item, index) => {
          try { normalized.push(normalizeSocialSource(item)); }
          catch (error) { errors.push({ row: index + 1, error: String(error.message || 'Nguồn không hợp lệ.').slice(0, 220) }); }
        });
        if (errors.length) return res.status(400).json({ ok: false, error: 'Có nguồn không hợp lệ; chưa lưu nguồn nào.', errors });
        const unique = [...new Map(normalized.map(source => [source.url, source])).values()];
        const endpoint = supabaseEndpoint('tdtu_social_sources');
        endpoint.searchParams.set('on_conflict', 'url');
        const rows = await requestSupabase(`${endpoint.pathname.replace('/rest/v1/', '')}${endpoint.search}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Prefer: 'resolution=ignore-duplicates,return=representation'
          },
          body: JSON.stringify(unique)
        });
        const inserted = Array.isArray(rows) ? rows : [];
        return res.status(201).json({
          ok: true,
          received: body.sources.length,
          normalized: normalized.length,
          unique: unique.length,
          inserted: inserted.length,
          skippedDuplicates: body.sources.length - inserted.length,
          sources: inserted
        });
      }
      const source = normalizeSocialSource(body);
      const rows = await requestSupabase('tdtu_social_sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(source)
      });
      return res.status(201).json({ ok: true, source: Array.isArray(rows) ? rows[0] : rows });
    }

    const id = String(body.id || req.query?.id || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: 'ID nguồn không hợp lệ.' });
    const endpoint = supabaseEndpoint('tdtu_social_sources');
    endpoint.searchParams.set('id', `eq.${id}`);
    if (req.method === 'PATCH') {
      if (typeof body.active !== 'boolean') return res.status(400).json({ ok: false, error: 'Trường active phải là boolean.' });
      const rows = await requestSupabase(`${endpoint.pathname.replace('/rest/v1/', '')}${endpoint.search}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ active: body.active, updated_at: new Date().toISOString() })
      });
      if (!Array.isArray(rows) || !rows.length) return res.status(404).json({ ok: false, error: 'Không tìm thấy nguồn.' });
      return res.status(200).json({ ok: true, source: rows[0] });
    }
    await requestSupabase(`${endpoint.pathname.replace('/rest/v1/', '')}${endpoint.search}`, { method: 'DELETE' });
    return res.status(200).json({ ok: true, deleted: true });
  } catch (error) {
    console.error('[api/social/sources]', error);
    const message = String(error.message || 'Không thể xử lý nguồn social.');
    const status = /URL phải|URL này là Group|Tên nguồn|Page ID|Group|ID nguồn|active phải/.test(message) ? 400 : 503;
    return res.status(status).json({ ok: false, error: message.slice(0, 500) });
  }
};
