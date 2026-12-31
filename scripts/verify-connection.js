'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function loadDotEnv(file = path.resolve(__dirname, '..', '.env')) {
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    process.env[match[1]] = value;
  }
}

function required(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) throw new Error(`Thiếu biến môi trường ${name}. Hãy điền trong .env hoặc Vercel Environment Variables.`);
  return value;
}

function buildSupabaseUrl(pathname) {
  const base = new URL(required('SUPABASE_URL'));
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  return new URL(`/rest/v1/${pathname}`, base.origin);
}

async function requestJson(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, redirect: 'manual' });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) { /* report status without dumping response body */ }
    return { response, body };
  } finally { clearTimeout(timer); }
}

function authHeaders() {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  // New sb_secret_* keys are API keys, not JWTs. Do not send them as Bearer.
  const headers = { apikey: key, Accept: 'application/json' };
  if (!key.startsWith('sb_secret_')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function verifyTable(table, select) {
  const endpoint = buildSupabaseUrl(table);
  endpoint.searchParams.set('select', select);
  endpoint.searchParams.set('limit', '1');
  const { response } = await requestJson(endpoint, { headers: authHeaders() });
  if (!response.ok) throw new Error(`Bảng ${table}: HTTP ${response.status}. Kiểm tra đã chạy đúng supabase/schema.sql và quyền service_role.`);
  console.log(`PASS Supabase table: ${table}`);
}

async function rpc(name, payload, timeoutMs = 8000) {
  const endpoint = buildSupabaseUrl(`rpc/${name}`);
  const { response, body } = await requestJson(endpoint, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }, timeoutMs);
  if (!response.ok) throw new Error(`RPC ${name}: HTTP ${response.status}. Kiểm tra schema/migrations v1.6.0-v1.6.3 và quyền service_role.`);
  return body;
}

async function verifySupabase() {
  required('SUPABASE_URL');
  required('SUPABASE_SERVICE_ROLE_KEY');
  await verifyTable('tdtu_news', 'id,source_kind');
  await verifyTable('tdtu_social_sources', 'id,platform,source_type,collect_mode,active');
  await verifyTable('tdtu_activity_intelligence', 'id,news_id,classification,review_status,analyzed_at');
  await verifyTable('tdtu_news_crawler_state', 'id,listing_cursor_url,lock_token,lock_expires_at');
  await verifyTable('tdtu_news_retry_queue', 'url,status,next_attempt_at');
  await verifyTable('tdtu_news_crawl_runs', 'id,status,started_at');

  const score = await rpc('tdtu_news_field_score', {
    p_provenance: { title: { score: 73 } },
    p_field: 'title'
  });
  if (Number(score) !== 73) throw new Error('RPC provenance score trả kết quả không như mong đợi.');
  console.log('PASS Supabase RPC: tdtu_news_field_score');

  const token = randomUUID();
  const acquired = await rpc('tdtu_news_acquire_lock', { p_lock_token: token, p_lease_seconds: 30 });
  if (acquired === true || acquired === 1) {
    try {
      const released = await rpc('tdtu_news_release_lock', { p_lock_token: token });
      if (!(released === true || released === 1)) throw new Error('Đã lấy được crawler lock nhưng không giải phóng được.');
      console.log('PASS Supabase RPC: acquire/release distributed lock');
    } catch (error) {
      // Best-effort release if the first release attempt failed for a transient reason.
      try { await rpc('tdtu_news_release_lock', { p_lock_token: token }); } catch (_) { /* do not mask original error */ }
      throw error;
    }
  } else {
    console.log('WARN Crawler lock đang được worker khác giữ; bỏ qua kiểm tra lock để không gây gián đoạn.');
  }
}

async function verifyDeployment() {
  const siteValue = String(process.env.TDTU_HUB_URL || '').trim();
  if (!siteValue) {
    console.log('SKIP Vercel endpoints: chưa đặt TDTU_HUB_URL trong .env.');
    return;
  }
  const site = new URL(siteValue);
  if (site.protocol !== 'https:' || site.username || site.password) throw new Error('TDTU_HUB_URL phải là HTTPS hợp lệ.');
  const base = site.origin;

  const newsUrl = new URL('/api/news?limit=1', base);
  const news = await requestJson(newsUrl, { headers: { Accept: 'application/json' } }, 12000);
  if (!news.response.ok || !news.body?.ok || news.body.configured !== true) {
    throw new Error(`/api/news chưa sẵn sàng (HTTP ${news.response.status}). Kiểm tra deploy và biến môi trường Supabase trên Vercel.`);
  }
  console.log('PASS Vercel endpoint: /api/news');

  const secret = required('CRON_SECRET');
  if (secret.length < 32) throw new Error('CRON_SECRET phải có ít nhất 32 ký tự.');
  const statusUrl = new URL('/api/cron/status?limit=1', base);
  const status = await requestJson(statusUrl, {
    headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' }
  }, 12000);
  if (!status.response.ok || !status.body?.ok) {
    throw new Error(`/api/cron/status chưa sẵn sàng (HTTP ${status.response.status}). Kiểm tra CRON_SECRET trên Vercel.`);
  }
  console.log('PASS Vercel endpoint: protected /api/cron/status');

  const adminToken = String(process.env.TDTU_HUB_ADMIN_TOKEN || '').trim();
  if (adminToken) {
    const sessionUrl = new URL('/api/admin/session', base);
    const login = await requestJson(sessionUrl, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token: adminToken })
    }, 12000);
    if (!login.response.ok || !login.body?.ok || !login.body.authenticated) {
      throw new Error(`/api/admin/session không cấp được phiên (HTTP ${login.response.status}). Kiểm tra TDTU_HUB_ADMIN_TOKEN trên Vercel.`);
    }
    const setCookie = login.response.headers.get('set-cookie') || '';
    const cookie = setCookie.split(';')[0];
    if (!cookie.startsWith('tdtu_admin_session=')) throw new Error('Admin session endpoint không trả cookie phiên hợp lệ.');
    if (!/HttpOnly/i.test(setCookie) || !/Secure/i.test(setCookie) || !/SameSite=Strict/i.test(setCookie)) {
      throw new Error('Admin session cookie thiếu thuộc tính HttpOnly, Secure hoặc SameSite=Strict.');
    }
    console.log('PASS Vercel endpoint: /api/admin/session (HttpOnly session cookie)');

    const sourcesUrl = new URL('/api/social/sources', base);
    const sources = await requestJson(sourcesUrl, { headers: { Cookie: cookie, Accept: 'application/json' } }, 12000);
    if (!sources.response.ok || !sources.body?.ok || !Array.isArray(sources.body.sources)) {
      throw new Error(`/api/social/sources chưa sẵn sàng (HTTP ${sources.response.status}). Kiểm tra Supabase và phiên quản trị.`);
    }
    console.log(`PASS Vercel endpoint: session-protected /api/social/sources (${sources.body.sources.length} sources)`);
    const intelligenceUrl = new URL('/api/social/intelligence', base);
    const intelligence = await requestJson(intelligenceUrl, { headers: { Cookie: cookie, Accept: 'application/json' } }, 12000);
    if (!intelligence.response.ok || !intelligence.body?.ok || !Array.isArray(intelligence.body.analyses)) {
      throw new Error(`/api/social/intelligence chưa sẵn sàng (HTTP ${intelligence.response.status}). Kiểm tra các migration Activity Intelligence.`);
    }
    console.log(`PASS Vercel endpoint: session-protected /api/social/intelligence (${intelligence.body.analyses.length} analyses)`);
    const logout = await requestJson(sessionUrl, {
      method: 'DELETE',
      headers: { Cookie: cookie, Origin: base, Accept: 'application/json' }
    }, 12000);
    if (!logout.response.ok || !logout.body?.ok || !/Max-Age=0/i.test(logout.response.headers.get('set-cookie') || '')) {
      throw new Error('Admin session logout endpoint chưa hoạt động.');
    }
    console.log('PASS Vercel endpoint: admin session logout');
  } else {
    console.log('SKIP social source admin/intelligence: chưa đặt TDTU_HUB_ADMIN_TOKEN trong .env.');
  }

  if (process.argv.includes('--collect')) {
    console.log('Đang yêu cầu chạy lượt crawl thật theo yêu cầu --collect…');
    const collectUrl = new URL('/api/cron/collect', base);
    const collect = await requestJson(collectUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' }
    }, 75000);
    if (![200, 202].includes(collect.response.status) || !collect.body?.ok) {
      throw new Error(`Lượt crawl đầu tiên thất bại (HTTP ${collect.response.status}). Kiểm tra Vercel Function Logs.`);
    }
    console.log(`PASS Initial crawl: HTTP ${collect.response.status}${collect.body.skipped ? ' (đang có worker khác chạy)' : ''}`);
    console.log('Kết quả crawler:', JSON.stringify({
      discovered: collect.body.discovered,
      attemptedArticleCount: collect.body.attemptedArticleCount,
      successfulArticleCount: collect.body.successfulArticleCount,
      failedArticleCount: collect.body.failedArticleCount,
      budgetExhausted: collect.body.budgetExhausted
    }));
  } else {
    console.log('SKIP collect: không chạy crawl tự động trong bước verify. Dùng --collect khi bạn chủ động muốn chạy lượt đầu tiên.');
  }
  if (process.argv.includes('--collect-social')) {
    console.log('Đang yêu cầu chạy lượt thu thập Facebook Page theo yêu cầu --collect-social…');
    const socialUrl = new URL('/api/cron/social-collect', base);
    const social = await requestJson(socialUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' }
    }, 75000);
    if (![200, 202].includes(social.response.status) || !social.body?.ok) {
      throw new Error(`Lượt thu thập Facebook thất bại (HTTP ${social.response.status}). Kiểm tra Meta token, quyền Page và Vercel Function Logs.`);
    }
    console.log('Kết quả Facebook collector:', JSON.stringify({
      configured: social.body.configured, skipped: social.body.skipped, sourcesChecked: social.body.sourcesChecked,
      postsRead: social.body.postsRead, activityCandidates: social.body.activityCandidates, saved: social.body.saved, sourceFailures: social.body.sourceFailures
    }));
  } else {
    console.log('SKIP Facebook collection: dùng --collect-social khi bạn chủ động muốn kiểm tra Meta API.');
  }
  if (process.argv.includes('--analyze-activities')) {
    console.log('Đang yêu cầu phân tích hoạt động Facebook theo yêu cầu --analyze-activities…');
    const analyzeUrl = new URL('/api/cron/analyze-activities', base);
    const analysis = await requestJson(analyzeUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' }
    }, 75000);
    if (![200, 202].includes(analysis.response.status) || !analysis.body?.ok) {
      throw new Error(`Phân tích hoạt động thất bại (HTTP ${analysis.response.status}). Kiểm tra migration, Groq/Gemini config và Vercel Function Logs.`);
    }
    console.log('Kết quả Activity Intelligence:', JSON.stringify({
      provider: analysis.body.provider, candidatesRead: analysis.body.candidatesRead,
      analyzed: analysis.body.analyzed, modelFailures: analysis.body.modelFailures,
      durationMs: analysis.body.durationMs
    }));
  } else {
    console.log('SKIP activity analysis: dùng --analyze-activities khi bạn chủ động muốn chạy phân tích.');
  }
}


(async () => {
  loadDotEnv();
  console.log('TDTU HUB connection verification (không hiển thị secrets)');
  await verifySupabase();
  await verifyDeployment();
  console.log('\nKẾT QUẢ: các kết nối được kiểm tra đã sẵn sàng.');
})().catch(error => {
  console.error('\nKẾT QUẢ: CHƯA SẴN SÀNG');
  console.error(error.message || 'Lỗi kết nối không xác định.');
  process.exitCode = 1;
});
