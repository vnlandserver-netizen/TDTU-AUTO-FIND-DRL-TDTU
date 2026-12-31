'use strict';

const { createHash } = require('node:crypto');
const { analyzeWithRules, analyzeWithGemini, analyzeWithGroq, ACTIVITY_VERSION, cleanText } = require('./activity-intelligence');

function supabaseBase() {
  const url = new URL(process.env.SUPABASE_URL || '');
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  return url.origin;
}

function supabaseHeaders(extra = {}) {
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  return {
    apikey: key,
    ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
    ...extra
  };
}

async function supabaseRequest(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(`${supabaseBase()}/rest/v1/${path}`, {
      ...options,
      signal: controller.signal,
      headers: supabaseHeaders({ Accept: 'application/json', ...(options.headers || {}) })
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}: ${text.slice(0, 260)}`);
    return text ? JSON.parse(text) : null;
  } finally { clearTimeout(timer); }
}


function configuredProviders(env = process.env) {
  const available = {
    groq: Boolean(String(env.GROQ_API_KEY || '').trim() && String(env.GROQ_MODEL || '').trim()),
    gemini: Boolean(String(env.GEMINI_API_KEY || '').trim() && String(env.GEMINI_MODEL || '').trim())
  };
  const preferred = String(env.AI_PROVIDER || 'auto').trim().toLowerCase();
  if (!['auto', 'groq', 'gemini'].includes(preferred)) throw new Error('AI_PROVIDER chỉ nhận auto, groq hoặc gemini.');
  const preference = preferred === 'auto' ? ['groq', 'gemini'] : [preferred, preferred === 'groq' ? 'gemini' : 'groq'];
  return preference.filter(provider => available[provider]).map(provider => ({
    provider,
    run: provider === 'groq' ? analyzeWithGroq : analyzeWithGemini
  }));
}

function contentHash(row) {
  return createHash('sha256').update(`${row.title || ''}\n${row.description || ''}`).digest('hex');
}

async function mapLimit(items, concurrency, callback) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await callback(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function runActivityAnalysis(options = {}) {
  const startedAt = Date.now();
  const requested = Number(options.limit);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(6, Math.floor(requested))) : 6;
  const providerPlan = configuredProviders();
  const candidateEndpoint = new URL(`${supabaseBase()}/rest/v1/tdtu_news`);
  candidateEndpoint.searchParams.set('select', 'id,title,description,url,source,source_url,published_at,date,source_kind,category,intelligence:tdtu_activity_intelligence!left(news_id)');
  candidateEndpoint.searchParams.set('source_kind', 'eq.facebook_page');
  candidateEndpoint.searchParams.set('category', 'eq.activity');
  candidateEndpoint.searchParams.set('intelligence', 'is.null');
  candidateEndpoint.searchParams.set('order', 'published_at.desc.nullslast,updated_at.desc');
  candidateEndpoint.searchParams.set('limit', String(limit));
  const candidates = await supabaseRequest(`${candidateEndpoint.pathname.split('/rest/v1/')[1]}${candidateEndpoint.search}`, { method: 'GET' });
  if (!Array.isArray(candidates)) throw new Error('Supabase returned an invalid activity candidate list.');
  if (!candidates.length) return {
    ok: true, configured: true, provider: providerPlan[0]?.provider || 'rules',
    configuredProviders: providerPlan.map(item => item.provider),
    candidatesRead: 0, analyzed: 0, modelFailures: 0, ruleFallbacks: 0, failures: 0,
    durationMs: Date.now() - startedAt, message: 'Chưa có bài Facebook mới chờ phân tích.'
  };

  const pending = candidates.slice(0, limit);
  let modelFailures = 0;
  let ruleFallbacks = 0;
  const providersUsed = new Set();
  const rows = await mapLimit(pending, 3, async row => {
    const context = { title: row.title, description: row.description, source: row.source, url: row.url };
    let analysis = null;
    const failedProviders = [];
    for (const provider of providerPlan) {
      try {
        analysis = await provider.run(context);
        providersUsed.add(provider.provider);
        break;
      } catch (error) {
        modelFailures += 1;
        failedProviders.push(provider.provider);
        console.warn(`[activity-analysis] ${provider.provider} unavailable; trying the next provider:`, cleanText(error.message, 180));
      }
    }
    if (!analysis) {
      ruleFallbacks += 1;
      analysis = analyzeWithRules(context);
      if (failedProviders.length) {
        analysis.summary = `${analysis.summary} AI (${failedProviders.join(', ')}) chưa phản hồi; kết quả dùng bộ quy tắc và cần xem xét.`;
      }
    }
    return {
      news_id: row.id,
      content_hash: contentHash(row),
      classification: analysis.classification,
      activity_type: analysis.activity_type,
      event_date: analysis.event_date,
      registration_deadline: analysis.registration_deadline,
      location: analysis.location,
      organizer: analysis.organizer,
      eligibility: analysis.eligibility,
      registration_url: analysis.registration_url,
      suggested_criterion: analysis.suggested_criterion,
      confidence: analysis.confidence,
      summary: analysis.summary,
      evidence: analysis.evidence,
      provider: analysis.provider,
      model: analysis.model,
      analysis_version: ACTIVITY_VERSION,
      review_status: 'pending',
      analyzed_at: new Date().toISOString()
    };
  });

  const endpoint = new URL(`${supabaseBase()}/rest/v1/tdtu_activity_intelligence`);
  endpoint.searchParams.set('on_conflict', 'news_id');
  const saved = await supabaseRequest(`${endpoint.pathname.split('/rest/v1/')[1]}${endpoint.search}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify(rows)
  });
  const providers = [...providersUsed];
  return {
    ok: true, configured: true,
    provider: providers.length === 1 ? providers[0] : providers.length > 1 ? 'mixed' : 'rules',
    configuredProviders: providerPlan.map(item => item.provider),
    providersUsed: providers,
    candidatesRead: candidates.length,
    analyzed: Array.isArray(saved) ? saved.length : rows.length,
    modelFailures, ruleFallbacks, failures: 0,
    durationMs: Date.now() - startedAt,
    message: 'Đã phân tích bài đăng. Tất cả kết quả vẫn cần người quản trị kiểm tra.'
  };
}

module.exports = { runActivityAnalysis, contentHash, mapLimit, supabaseRequest, configuredProviders };
