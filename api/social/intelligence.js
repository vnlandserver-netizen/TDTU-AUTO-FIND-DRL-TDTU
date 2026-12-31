'use strict';

const { timingSafeEqual } = require('node:crypto');
const { runActivityAnalysis } = require('../_lib/activity-analysis-service');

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
    ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
    ...extra
  };
}

function endpoint(path) {
  const base = new URL(process.env.SUPABASE_URL || '');
  if (base.protocol !== 'https:' || base.username || base.password || base.port) throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  return new URL(`/rest/v1/${path}`, base.origin);
}

async function request(path, options = {}) {
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!key) throw new Error('Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(endpoint(path), {
      ...options,
      signal: controller.signal,
      headers: supabaseHeaders(key, { Accept: 'application/json', ...(options.headers || {}) })
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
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
  if (!['GET', 'POST', 'PATCH'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!adminAuthorized(req)) return res.status(401).json({ ok: false, error: 'Admin token không hợp lệ hoặc chưa được cấu hình.' });

  try {
    if (req.method === 'GET') {
      const url = endpoint('tdtu_activity_intelligence');
      url.searchParams.set('select', 'id,news_id,classification,activity_type,event_date,registration_deadline,location,organizer,eligibility,registration_url,suggested_criterion,confidence,summary,evidence,provider,model,review_status,review_note,analyzed_at,news:tdtu_news!inner(id,title,description,url,source,source_url,published_at,date)');
      url.searchParams.set('order', 'analyzed_at.desc');
      url.searchParams.set('limit', '80');
      const rows = await request(`${url.pathname.split('/rest/v1/')[1]}${url.search}`, { method: 'GET' });
      return res.status(200).json({ ok: true, analyses: Array.isArray(rows) ? rows : [] });
    }

    const body = readBody(req);
    if (req.method === 'POST') {
      if (body.action !== 'analyze') return res.status(400).json({ ok: false, error: 'Action không hợp lệ.' });
      const result = await runActivityAnalysis({ limit: 6 });
      return res.status(200).json(result);
    }

    const id = String(body.id || '').trim();
    const status = String(body.review_status || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: 'ID phân tích không hợp lệ.' });
    if (!['pending', 'relevant', 'irrelevant'].includes(status)) return res.status(400).json({ ok: false, error: 'Trạng thái xem xét không hợp lệ.' });
    const url = endpoint('tdtu_activity_intelligence');
    url.searchParams.set('id', `eq.${id}`);
    const rows = await request(`${url.pathname.split('/rest/v1/')[1]}${url.search}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({
        review_status: status,
        review_note: String(body.review_note || '').slice(0, 500),
        reviewed_at: status === 'pending' ? null : new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
    });
    if (!Array.isArray(rows) || !rows.length) return res.status(404).json({ ok: false, error: 'Không tìm thấy bản phân tích.' });
    return res.status(200).json({ ok: true, analysis: rows[0] });
  } catch (error) {
    console.error('[api/social/intelligence]', String(error.message || 'Activity intelligence request failed').slice(0, 400));
    const message = String(error.message || 'Không thể xử lý phân tích hoạt động.');
    return res.status(/URL phải|ID phân tích|Trạng thái|Action/.test(message) ? 400 : 503).json({ ok: false, error: message.slice(0, 500) });
  }
};
