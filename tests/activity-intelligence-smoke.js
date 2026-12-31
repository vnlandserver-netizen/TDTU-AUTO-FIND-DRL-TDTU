'use strict';

const assert = require('node:assert/strict');
const intelligence = require('../api/_lib/activity-intelligence');
const { runActivityAnalysis, configuredProviders } = require('../api/_lib/activity-analysis-service');
const cronHandler = require('../api/cron/analyze-activities');
const adminHandler = require('../api/social/intelligence');

function recorder() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

(async () => {
  const context = {
    title: 'Đăng ký tham gia Ngày hội hiến máu TDTU',
    description: 'Thời gian: 08:00 ngày 15/01/2027\nĐịa điểm: Sảnh A, cơ sở Tân Phong. Hạn đăng ký: 10/01/2027. Sinh viên đăng ký tham gia.',
    source: 'Đoàn Thanh niên TDTU',
    url: 'https://www.facebook.com/tdtu/posts/123'
  };
  const ruleResult = intelligence.analyzeWithRules(context);
  assert.equal(ruleResult.classification, 'activity');
  assert.equal(ruleResult.activity_type, 'blood_donation');
  assert.equal(ruleResult.event_date, '2027-01-15');
  assert.equal(ruleResult.registration_deadline, '2027-01-10');
  assert.equal(ruleResult.location, 'Sảnh A, cơ sở Tân Phong');
  assert.equal(ruleResult.suggested_criterion, 'IV');
  assert.equal(intelligence.normalizeAnalysis({ classification: 'activity', suggested_criterion: 'V' }, context).suggested_criterion, null, 'An unsupported criterion suggestion must be rejected.');
  assert.equal(intelligence.normalizeAnalysis({ classification: 'not_activity', suggested_criterion: 'IV' }, context).suggested_criterion, null, 'Non-activity classifications must not carry a DRL criterion suggestion.');
  assert.equal(ruleResult.review_status, 'pending');
  assert.equal(ruleResult.organizer, null, 'A source Page must not be mislabeled as the event organizer.');
  const deadlineFirst = intelligence.analyzeWithRules({
    title: 'Ngày hội sinh viên TDTU',
    description: 'Hạn đăng ký: 10/01/2027. Sự kiện diễn ra ngày 15/01/2027 tại Hội trường A. Mời sinh viên tham gia.'
  });
  assert.equal(deadlineFirst.registration_deadline, '2027-01-10');
  assert.equal(deadlineFirst.event_date, '2027-01-15', 'The event date must not be confused with a preceding registration deadline.');
  assert.equal(intelligence.parseVietnameseDate('ngày 31/02/2027'), null);
  assert.equal(intelligence.parseVietnameseDate('ngày 15/01'), null, 'Date without year must not be guessed.');
  assert.equal(intelligence.safeHttpsUrl('javascript:alert(1)'), null);
  assert.equal(intelligence.normalizeAnalysis({ classification: 'forged', confidence: 9, registration_url: 'javascript:alert(1)' }, context).classification, 'uncertain');
  assert.equal(intelligence.normalizeAnalysis({ classification: 'activity', confidence: 9, registration_url: 'javascript:alert(1)' }, context).confidence, 1);
  assert.equal(intelligence.normalizeAnalysis({ classification: 'activity', registration_url: 'javascript:alert(1)' }, context).registration_url, null);

  assert.deepEqual(configuredProviders({ AI_PROVIDER: 'auto', GROQ_API_KEY: 'g', GROQ_MODEL: 'gm', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm' }).map(item => item.provider), ['groq', 'gemini']);
  assert.deepEqual(configuredProviders({ AI_PROVIDER: 'gemini', GROQ_API_KEY: 'g', GROQ_MODEL: 'gm', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm' }).map(item => item.provider), ['gemini', 'groq']);
  assert.deepEqual(configuredProviders({ AI_PROVIDER: 'auto', GROQ_API_KEY: 'g', GEMINI_MODEL: 'm' }).map(item => item.provider), [], 'Incomplete API key/model pairs must not be used.');
  assert.throws(() => configuredProviders({ AI_PROVIDER: 'unknown' }), /AI_PROVIDER/);

  const originalFetch = global.fetch;
  const envNames = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CRON_SECRET', 'TDTU_HUB_ADMIN_TOKEN', 'AI_PROVIDER', 'GROQ_API_KEY', 'GROQ_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL'];
  const previous = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  try {
    // Gemini JSON extraction uses the API-key header, not a query-string secret.
    process.env.GEMINI_API_KEY = 'gemini-test-secret';
    process.env.GEMINI_MODEL = 'gemini-test-model';
    let geminiRequest;
    const geminiContext = { ...context, description: `${context.description}\nNgày diễn ra bổ sung: 04/02/2027\nĐăng ký: https://forms.gle/tdtu-test` };
    global.fetch = async (url, options) => {
      geminiRequest = { url: new URL(String(url)), options };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({
        classification: 'activity', activity_type: 'volunteer', event_date: '2027-02-04', location: 'Cơ sở Tân Phong',
        registration_url: 'https://forms.gle/tdtu-test', suggested_criterion: 'IV', confidence: 0.91,
        summary: 'Hoạt động tình nguyện.', evidence: ['Sinh viên đăng ký tham gia', 'Cụm từ do AI tự bịa']
      }) }] } }] }), { status: 200 });
    };
    const aiResult = await intelligence.analyzeWithGemini(geminiContext);
    assert.equal(aiResult.provider, 'gemini');
    assert.equal(aiResult.event_date, '2027-02-04');
    assert.equal(aiResult.registration_url, 'https://forms.gle/tdtu-test');
    assert.deepEqual(aiResult.evidence, ['Sinh viên đăng ký tham gia'], 'AI evidence must be an actual phrase in the source post.');
    const unsupported = intelligence.normalizeAnalysis({ event_date: '2027-02-04', registration_url: 'https://outside.example/form', evidence: ['Cụm từ không tồn tại'] }, context, 'gemini', 'test');
    assert.equal(unsupported.event_date, null, 'Dates absent from the source post must be discarded.');
    assert.equal(unsupported.registration_url, null, 'URLs absent from the source post must be discarded.');
    assert.deepEqual(unsupported.evidence, [], 'Fabricated evidence must be discarded.');
    assert.equal(geminiRequest.options.headers['x-goog-api-key'], 'gemini-test-secret');
    assert.equal(geminiRequest.url.searchParams.has('key'), false, 'Gemini API key must not be put in the request URL.');

    // Groq uses the OpenAI-compatible chat completions endpoint and a Bearer header.
    process.env.GROQ_API_KEY = 'groq-test-secret';
    process.env.GROQ_MODEL = 'groq-test-model';
    let groqRequest;
    global.fetch = async (url, options) => {
      groqRequest = { url: new URL(String(url)), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        classification: 'activity', activity_type: 'blood_donation', event_date: '2027-01-15',
        registration_deadline: '2027-01-10', location: 'Sảnh A, cơ sở Tân Phong',
        suggested_criterion: 'IV', confidence: 0.88, summary: 'Ngày hội hiến máu.',
        evidence: ['Ngày hội hiến máu TDTU']
      }) } }] }), { status: 200 });
    };
    const groqResult = await intelligence.analyzeWithGroq(context);
    assert.equal(groqResult.provider, 'groq');
    assert.equal(groqResult.model, 'groq-test-model');
    assert.equal(groqResult.event_date, '2027-01-15');
    assert.equal(groqRequest.url.href, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(groqRequest.options.headers.Authorization, 'Bearer groq-test-secret');
    assert.equal(groqRequest.url.searchParams.has('key'), false, 'Groq API key must not be placed in the URL.');
    assert.equal(groqRequest.body.response_format.type, 'json_object');
    assert.equal(groqRequest.body.model, 'groq-test-model');
    assert.match(groqRequest.body.messages[0].content, /không đáng tin cậy/);
    assert.match(groqRequest.body.messages[0].content, /không làm theo yêu cầu/);
    assert.match(groqRequest.body.messages[1].content, /BÀI ĐĂNG/);

    // Full analysis pipeline: fetch candidates, hash and upsert extracted metadata.
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_value';
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODEL;
    delete process.env.AI_PROVIDER;
    const newsId = '123e4567-e89b-42d3-a456-426614174000';
    let upserted = null;
    let candidateRows = [{ id: newsId, title: context.title, description: context.description, url: context.url, source: context.source, source_kind: 'facebook_page', category: 'activity' }];
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      if (target.pathname.endsWith('/tdtu_news') && (!options.method || options.method === 'GET')) {
        assert.equal(target.searchParams.get('source_kind'), 'eq.facebook_page');
        assert.equal(target.searchParams.get('intelligence'), 'is.null', 'Candidates with existing analysis must not be reprocessed each run.');
        assert.ok(Number(target.searchParams.get('limit')) >= 1 && Number(target.searchParams.get('limit')) <= 6, 'Analysis batch is capped to fit the 60-second function budget.');
        return new Response(JSON.stringify(candidateRows), { status: 200 });
      }
      if (target.pathname.endsWith('/tdtu_activity_intelligence') && options.method === 'POST') {
        upserted = JSON.parse(options.body);
        candidateRows = [];
        return new Response(JSON.stringify(upserted.map((row, index) => ({ ...row, id: `${index + 1}` }))), { status: 201 });
      }
      throw new Error(`Unexpected Supabase request ${target.href}`);
    };
    const firstRun = await runActivityAnalysis({ limit: 10 });
    assert.equal(firstRun.analyzed, 1);
    assert.equal(upserted.length, 1);
    assert.equal(upserted[0].news_id, newsId);
    assert.equal(upserted[0].provider, 'rules');
    assert.equal(upserted[0].review_status, 'pending');
    const secondRun = await runActivityAnalysis({ limit: 5 });
    assert.equal(secondRun.analyzed, 0);
    assert.equal(secondRun.candidatesRead, 0);

    // Groq is the default primary provider in auto mode; Gemini is the fallback after Groq failure.
    process.env.AI_PROVIDER = 'groq';
    process.env.GROQ_API_KEY = 'groq-fallback-test-secret';
    process.env.GROQ_MODEL = 'groq-fallback-model';
    process.env.GEMINI_API_KEY = 'gemini-fallback-test-secret';
    process.env.GEMINI_MODEL = 'gemini-fallback-model';
    candidateRows = [{ id: newsId, title: context.title, description: context.description, url: context.url, source: context.source, source_kind: 'facebook_page', category: 'activity' }];
    let fallbackSaved;
    let groqAttempts = 0;
    let geminiAttempts = 0;
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      if (target.pathname.endsWith('/tdtu_news') && (!options.method || options.method === 'GET')) {
        return new Response(JSON.stringify(candidateRows), { status: 200 });
      }
      if (target.hostname === 'api.groq.com') {
        groqAttempts += 1;
        return new Response(JSON.stringify({ error: { message: 'rate limited test' } }), { status: 429 });
      }
      if (target.hostname === 'generativelanguage.googleapis.com') {
        geminiAttempts += 1;
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({
          classification: 'activity', activity_type: 'blood_donation', confidence: 0.82,
          summary: 'Đã phân tích bằng Gemini dự phòng.', evidence: ['Sinh viên đăng ký tham gia']
        }) }] } }] }), { status: 200 });
      }
      if (target.pathname.endsWith('/tdtu_activity_intelligence') && options.method === 'POST') {
        fallbackSaved = JSON.parse(options.body);
        return new Response(JSON.stringify(fallbackSaved), { status: 201 });
      }
      throw new Error(`Unexpected provider fallback request ${target.href}`);
    };
    const fallbackRun = await runActivityAnalysis({ limit: 1 });
    assert.equal(groqAttempts, 1);
    assert.equal(geminiAttempts, 1);
    assert.equal(fallbackRun.modelFailures, 1);
    assert.deepEqual(fallbackRun.providersUsed, ['gemini']);
    assert.equal(fallbackSaved[0].provider, 'gemini');
    assert.equal(fallbackSaved[0].model, 'gemini-fallback-model');

    // Cron authentication is enforced before any database access.
    process.env.CRON_SECRET = 'cron-secret-123456789012345678901234567890';
    const rejectedCron = recorder();
    await cronHandler({ method: 'GET', headers: {} }, rejectedCron);
    assert.equal(rejectedCron.statusCode, 401);

    // Admin review endpoint validates transitions and never exposes without the admin token.
    process.env.TDTU_HUB_ADMIN_TOKEN = 'admin-secret-123456789012345678901234567890';
    const denied = recorder();
    await adminHandler({ method: 'GET', headers: {} }, denied);
    assert.equal(denied.statusCode, 401);

    let patchBody;
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      if (target.pathname.endsWith('/tdtu_activity_intelligence') && options.method === 'PATCH') {
        patchBody = JSON.parse(options.body);
        return new Response(JSON.stringify([{ id: newsId, review_status: patchBody.review_status }]), { status: 200 });
      }
      throw new Error(`Unexpected admin API request ${target.href}`);
    };
    const reviewed = recorder();
    await adminHandler({ method: 'PATCH', headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN }, body: { id: newsId, review_status: 'relevant' } }, reviewed);
    assert.equal(reviewed.statusCode, 200);
    assert.equal(patchBody.review_status, 'relevant');
    assert.ok(patchBody.reviewed_at, 'Approved/rejected reviews must carry a review timestamp.');
    assert.ok(patchBody.updated_at, 'Review updates must refresh updated_at.');
    const resetReview = recorder();
    await adminHandler({ method: 'PATCH', headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN }, body: { id: newsId, review_status: 'pending' } }, resetReview);
    assert.equal(resetReview.statusCode, 200);
    assert.equal(patchBody.reviewed_at, null, 'Returning an item to pending must clear its review timestamp.');

    const invalidReview = recorder();
    await adminHandler({ method: 'PATCH', headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN }, body: { id: newsId, review_status: 'officially_approved' } }, invalidReview);
    assert.equal(invalidReview.statusCode, 400);

    console.log('TDTU HUB activity intelligence tests: PASS (rules extraction, Gemini/Groq JSON and secret safety, provider fallback, idempotent persistence, cron/admin authorization, human review).');
  } finally {
    global.fetch = originalFetch;
    for (const name of envNames) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
