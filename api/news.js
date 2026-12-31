'use strict';

function isSafeOfficialUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.protocol === 'https:' && (host === 'tdtu.edu.vn' || host.endsWith('.tdtu.edu.vn')) &&
      !url.username && !url.password && !url.port;
  } catch (_) {
    return false;
  }
}

function isSafeFacebookActivity(row) {
  if (row?.source_kind !== 'facebook_page' || row?.category !== 'activity') return false;
  try {
    const post = new URL(String(row.url || ''));
    const source = new URL(String(row.source_url || ''));
    const allowed = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com']);
    const postPath = `${post.pathname.toLowerCase()}/`;
    const isPost = /\/(posts|permalink|photo\.php|watch|videos|reel|reels)\//.test(postPath) || post.pathname.toLowerCase() === '/watch' || post.pathname.toLowerCase() === '/photo.php';
    return post.protocol === 'https:' && source.protocol === 'https:' && allowed.has(post.hostname.toLowerCase()) && allowed.has(source.hostname.toLowerCase()) &&
      !post.username && !post.password && !post.port && !source.username && !source.password && !source.port && isPost;
  } catch (_) { return false; }
}

function isSafeFacebookSourceUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && ['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(host) &&
      !url.username && !url.password && !url.port && !url.pathname.toLowerCase().startsWith('/groups/');
  } catch (_) { return false; }
}

function isSafeHttpsImage(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && !url.username && !url.password && !url.port;
  } catch (_) {
    return false;
  }
}

function sanitizeIntelligence(value) {
  const item = Array.isArray(value) ? value[0] : value;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const safeDate = input => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input || ''))) return null;
    const [year, month, day] = String(input).split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? String(input) : null;
  };
  let registrationUrl = null;
  try {
    const candidate = new URL(String(item.registration_url || ''));
    if (candidate.protocol === 'https:' && !candidate.username && !candidate.password && !candidate.port) registrationUrl = candidate.href;
  } catch (_) {}
  return {
    classification: ['activity', 'not_activity', 'uncertain'].includes(item.classification) ? item.classification : 'uncertain',
    activity_type: ['volunteer', 'academic', 'competition', 'sports', 'culture', 'blood_donation', 'club', 'event', 'recruitment', 'other'].includes(item.activity_type) ? item.activity_type : 'other',
    event_date: safeDate(item.event_date),
    registration_deadline: safeDate(item.registration_deadline),
    location: String(item.location || '').slice(0, 180),
    organizer: String(item.organizer || '').slice(0, 180),
    suggested_criterion: ['I', 'II', 'III', 'IV', 'V'].includes(item.suggested_criterion) ? item.suggested_criterion : null,
    confidence: Math.min(1, Math.max(0, Number(item.confidence) || 0)),
    summary: String(item.summary || '').slice(0, 700),
    provider: ['gemini', 'groq'].includes(item.provider) ? item.provider : 'rules',
    review_status: ['pending', 'relevant', 'irrelevant'].includes(item.review_status) ? item.review_status : 'pending',
    registration_url: registrationUrl
  };
}

function sanitizeRows(rows) {
  return rows.filter(row => row && typeof row === 'object' && !Array.isArray(row) &&
    String(row.title || '').trim() && (isSafeOfficialUrl(row.url) || isSafeFacebookActivity(row)))
    .map(row => ({
      id: String(row.id || '').slice(0, 80),
      title: String(row.title || '').slice(0, 400),
      description: String(row.description || '').slice(0, 900),
      url: String(row.url).slice(0, 2048),
      source: String(row.source || 'Đại học Tôn Đức Thắng').slice(0, 200),
      source_url: typeof row.source_url === 'string' && row.source_url.length <= 2048 && (isSafeOfficialUrl(row.source_url) || isSafeFacebookSourceUrl(row.source_url)) ? row.source_url : null,
      category: ['news', 'notice', 'activity'].includes(row.category) ? row.category : 'news',
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(row.date || '')) ? row.date : null,
      published_at: row.published_at && !Number.isNaN(Date.parse(row.published_at)) ? new Date(row.published_at).toISOString() : null,
      image_url: typeof row.image_url === 'string' && row.image_url.length <= 2048 && isSafeHttpsImage(row.image_url) ? row.image_url : null,
      source_kind: ['facebook_page', 'manual'].includes(row.source_kind) ? row.source_kind : 'tdtu_website',
      intelligence: sanitizeIntelligence(row.intelligence)
    }));
}

function supabaseHeaders(serviceKey) {
  return {
    apikey: serviceKey,
    ...(String(serviceKey).startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${serviceKey}` }),
    Accept: 'application/json'
  };
}

async function readSupabaseRows(endpoint, serviceKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const response = await fetch(endpoint, { signal: controller.signal, headers: supabaseHeaders(serviceKey) });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Supabase read failed: HTTP ${response.status}: ${body.slice(0, 300)}`);
    }
    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > 2 * 1024 * 1024) throw new Error('Supabase news response exceeded the 2 MiB limit.');
    const body = await response.text();
    if (Buffer.byteLength(body, 'utf8') > 2 * 1024 * 1024) throw new Error('Supabase news response exceeded the 2 MiB limit.');
    const rows = JSON.parse(body);
    if (!Array.isArray(rows)) throw new Error('Supabase returned an invalid news payload.');
    return rows;
  } finally {
    clearTimeout(timer);
  }
}

function postTimestamp(post) {
  const published = Date.parse(post.published_at || '');
  if (Number.isFinite(published)) return published;
  const dated = Date.parse(`${post.date || ''}T00:00:00Z`);
  return Number.isFinite(dated) ? dated : 0;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return res.status(200).json({ ok: true, configured: false, posts: [], message: 'Nguồn tin tự động chưa được cấu hình.' });
  }

  try {
    const requested = Number.parseInt(req.query?.limit, 10);
    const limit = Number.isFinite(requested) ? Math.min(100, Math.max(1, requested)) : 60;
    const supabaseBase = new URL(supabaseUrl);
    if (supabaseBase.protocol !== 'https:' || supabaseBase.username || supabaseBase.password || supabaseBase.port) {
      throw new Error('SUPABASE_URL must be a valid HTTPS URL.');
    }

    const websiteEndpoint = new URL('/rest/v1/tdtu_news', supabaseBase.origin);
    websiteEndpoint.searchParams.set('select', 'id,title,description,url,source,source_url,source_kind,category,date,published_at,image_url');
    websiteEndpoint.searchParams.set('source_kind', 'neq.facebook_page');
    websiteEndpoint.searchParams.set('order', 'published_at.desc.nullslast,date.desc.nullslast');
    websiteEndpoint.searchParams.set('limit', String(limit));

    const facebookEndpoint = new URL('/rest/v1/tdtu_news', supabaseBase.origin);
    facebookEndpoint.searchParams.set('select', 'id,title,description,url,source,source_url,source_kind,category,date,published_at,image_url,intelligence:tdtu_activity_intelligence!inner(classification,activity_type,event_date,registration_deadline,location,organizer,suggested_criterion,confidence,summary,provider,review_status,registration_url)');
    facebookEndpoint.searchParams.set('source_kind', 'eq.facebook_page');
    facebookEndpoint.searchParams.set('category', 'eq.activity');
    facebookEndpoint.searchParams.set('intelligence.review_status', 'eq.relevant');
    facebookEndpoint.searchParams.set('order', 'published_at.desc.nullslast,date.desc.nullslast');
    facebookEndpoint.searchParams.set('limit', String(limit));

    // Query approved Facebook posts independently so unreviewed candidates can
    // never occupy the SQL page limit and crowd out official TDTU news.
    const [websiteRows, facebookRows] = await Promise.all([
      readSupabaseRows(websiteEndpoint, serviceKey),
      readSupabaseRows(facebookEndpoint, serviceKey)
    ]);
    const posts = sanitizeRows([...websiteRows, ...facebookRows])
      .filter(post => post.source_kind !== 'facebook_page' || post.intelligence?.review_status === 'relevant')
      .sort((a, b) => postTimestamp(b) - postTimestamp(a));
    const unique = [...new Map(posts.map(post => [post.url.replace(/\/$/, ''), post])).values()].slice(0, limit);
    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
    return res.status(200).json({ ok: true, configured: true, posts: unique, fetchedAt: new Date().toISOString() });
  } catch (error) {
    console.error('[api/news]', String(error.message || 'News API failed').slice(0, 400));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ ok: false, configured: true, posts: [], message: 'Không thể tải danh sách tin tự động lúc này.' });
  }
};
