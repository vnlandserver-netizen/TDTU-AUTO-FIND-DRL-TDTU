'use strict';

const assert = require('node:assert/strict');
const { normalizeSocialSource, derivePageIdentifier, isPotentialDrlActivity, toActivityRows } = require('../api/_lib/social');
const sourcesHandler = require('../api/social/sources');
const collectHandler = require('../api/cron/social-collect');
const { COOKIE_NAME, createSessionToken } = require('../api/_lib/admin-auth');

function recorder() {
  return { statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, setHeader(key, value) { this.headers[key] = value; }, json(value) { this.body = value; return this; } };
}

(async () => {
  const originalFetch = global.fetch;
  const names = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'TDTU_HUB_ADMIN_TOKEN', 'CRON_SECRET', 'META_GRAPH_ACCESS_TOKEN', 'META_GRAPH_API_VERSION', 'META_SOCIAL_MAX_SOURCES'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    const page = normalizeSocialSource({ name: 'Đoàn Thanh niên TDTU', url: 'https://www.facebook.com/doantdtu', collect_mode: 'meta_graph' });
    assert.equal(page.source_type, 'page');
    assert.equal(page.collect_mode, 'meta_graph');
    assert.equal(page.external_id, 'doantdtu');
    const automaticPage = normalizeSocialSource({ name: 'TDTU Youth', url: 'https://facebook.com/tdtu.youth', collect_mode: 'meta_graph' });
    assert.equal(automaticPage.collect_mode, 'meta_graph');
    assert.equal(automaticPage.external_id, 'tdtu.youth');
    const group = normalizeSocialSource({ name: 'Sinh viên TDTU', url: 'https://www.facebook.com/groups/sinhvientdtu', source_type: 'group', collect_mode: 'meta_graph' });
    assert.equal(group.collect_mode, 'manual', 'Facebook Groups must never be automatically scraped by this connector.');
    assert.equal(group.external_id, null);
    assert.equal(derivePageIdentifier('https://www.facebook.com/profile.php?id=123456789'), '123456789');
    const profilePage = normalizeSocialSource({ name: 'Legacy Page', url: 'https://www.facebook.com/profile.php?id=123456789', collect_mode: 'meta_graph' });
    assert.equal(profilePage.external_id, '123456789');
    assert.match(profilePage.url, /profile\.php\?id=123456789$/);
    assert.throws(() => normalizeSocialSource({ name: 'Fake', url: 'https://example.com/page' }), /Facebook/);
    assert.throws(() => normalizeSocialSource({ name: 'Bad group', url: 'https://facebook.com/page', source_type: 'group' }), /Group/);
    assert.throws(() => normalizeSocialSource({ name: 'Wrong type', url: 'https://facebook.com/groups/club', source_type: 'page', collect_mode: 'meta_graph' }), /Group/);

    const activityMessage = 'ĐĂNG KÝ THAM GIA chương trình Tình nguyện Mùa hè xanh TDTU để được ghi nhận hoạt động rèn luyện.';
    assert.equal(isPotentialDrlActivity(activityMessage), true);
    assert.equal(isPotentialDrlActivity('Chúc mừng sinh nhật CLB!'), false);
    const activityRows = toActivityRows({ id: 'source-1', name: 'TDTU Youth', url: 'https://www.facebook.com/tdtu.youth' }, [
      { message: activityMessage, permalink_url: 'https://www.facebook.com/tdtu.youth/posts/12345', created_time: '2026-12-31T02:00:00+0000', full_picture: 'https://scontent.xx.fbcdn.net/image.jpg' },
      { message: 'Thông báo chung về lịch làm việc của văn phòng.', permalink_url: 'https://www.facebook.com/tdtu.youth/posts/12346', created_time: '2026-12-31T02:00:00+0000' },
      { message: activityMessage, permalink_url: 'https://outside.example/post/1', created_time: '2026-12-31T02:00:00+0000' }
    ]);
    assert.equal(activityRows.length, 1);
    assert.equal(activityRows[0].category, 'activity');
    assert.equal(activityRows[0].source_kind, 'facebook_page');
    assert.equal(activityRows[0].source_url, 'https://www.facebook.com/tdtu.youth');
    assert.equal(activityRows[0].image_url, 'https://scontent.xx.fbcdn.net/image.jpg');
    assert.equal(activityRows[0].field_provenance.social.review_required, true);

    // Admin routes are protected and never expose the service key to the client.
    process.env.TDTU_HUB_ADMIN_TOKEN = 'adm'.repeat(16);
    process.env.SUPABASE_URL = 'https://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_key';
    const unauthorized = recorder();
    await sourcesHandler({ method: 'GET', headers: {} }, unauthorized);
    assert.equal(unauthorized.statusCode, 401);

    let adminRequest;
    global.fetch = async (url, options) => {
      adminRequest = { url: new URL(String(url)), options };
      return new Response(JSON.stringify([{ id: '123e4567-e89b-42d3-a456-426614174000', name: 'TDTU Youth', source_type: 'page' }]), { status: 200 });
    };
    const listed = recorder();
    await sourcesHandler({ method: 'GET', headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN } }, listed);
    assert.equal(listed.statusCode, 200);
    assert.equal(adminRequest.url.pathname, '/rest/v1/tdtu_social_sources');
    assert.equal(adminRequest.options.headers.apikey, 'sb_secret_test_key');
    assert.equal(adminRequest.options.headers.Authorization, undefined);

    const cookieListed = recorder();
    await sourcesHandler({ method: 'GET', headers: { cookie: `${COOKIE_NAME}=${encodeURIComponent(createSessionToken(process.env.TDTU_HUB_ADMIN_TOKEN))}` } }, cookieListed);
    assert.equal(cookieListed.statusCode, 200, 'Admin APIs must accept the signed HttpOnly session cookie.');

    let inserted;
    global.fetch = async (url, options) => {
      inserted = JSON.parse(options.body);
      return new Response(JSON.stringify([inserted]), { status: 201, headers: { 'Content-Type': 'application/json' } });
    };
    const created = recorder();
    await sourcesHandler({
      method: 'POST',
      headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN },
      body: { name: 'TDTU Official Page', url: 'https://www.facebook.com/tdtu.official', source_type: 'page', collect_mode: 'meta_graph' }
    }, created);
    assert.equal(created.statusCode, 201);
    assert.equal(inserted.collect_mode, 'meta_graph');
    assert.equal(inserted.external_id, 'tdtu.official');

    // Bulk import validates the full batch, deduplicates normalized URLs, and never overwrites existing rows.
    let bulkRequest;
    global.fetch = async (url, options) => {
      bulkRequest = { url: new URL(String(url)), options };
      const payload = JSON.parse(options.body);
      return new Response(JSON.stringify(payload), { status: 201, headers: { 'Content-Type': 'application/json' } });
    };
    const bulk = recorder();
    await sourcesHandler({
      method: 'POST',
      headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN },
      body: { sources: [
        { name: 'Đoàn TDTU', url: 'https://facebook.com/doantdtu', source_type: 'page', collect_mode: 'meta_graph' },
        { name: 'Nhóm sinh viên TDTU', url: 'https://www.facebook.com/groups/sinhvientdtu', source_type: 'group', collect_mode: 'meta_graph' },
        { name: 'Đoàn TDTU trùng', url: 'https://www.facebook.com/doantdtu/', source_type: 'page', collect_mode: 'manual' }
      ] }
    }, bulk);
    assert.equal(bulk.statusCode, 201);
    assert.equal(bulk.body.received, 3);
    assert.equal(bulk.body.unique, 2);
    assert.equal(bulk.body.inserted, 2);
    assert.equal(bulkRequest.url.searchParams.get('on_conflict'), 'url');
    assert.match(bulkRequest.options.headers.Prefer, /resolution=ignore-duplicates/);
    const bulkRows = JSON.parse(bulkRequest.options.body);
    assert.equal(bulkRows.length, 2);
    assert.equal(bulkRows[1].source_type, 'group');
    assert.equal(bulkRows[1].collect_mode, 'manual', 'Groups must remain manual even when the bulk setting requests Meta Graph.');

    let invalidBatchReachedDatabase = false;
    global.fetch = async () => { invalidBatchReachedDatabase = true; throw new Error('Invalid batches must not reach Supabase.'); };
    const invalidBulk = recorder();
    await sourcesHandler({
      method: 'POST',
      headers: { 'x-tdtu-admin-token': process.env.TDTU_HUB_ADMIN_TOKEN },
      body: { sources: [
        { name: 'Valid Page', url: 'https://facebook.com/validpage', source_type: 'page' },
        { name: 'Invalid', url: 'https://example.com/not-facebook', source_type: 'page' }
      ] }
    }, invalidBulk);
    assert.equal(invalidBulk.statusCode, 400);
    assert.equal(invalidBulk.body.errors.length, 1);
    assert.equal(invalidBatchReachedDatabase, false, 'Bulk validation must be all-or-nothing.');

    // Cron requires CRON_SECRET. Missing Meta config produces a safe, explicit skip.
    process.env.CRON_SECRET = 'crn'.repeat(16);
    delete process.env.META_GRAPH_ACCESS_TOKEN;
    delete process.env.META_GRAPH_API_VERSION;
    const notConfigured = recorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }, notConfigured);
    assert.equal(notConfigured.statusCode, 200);
    assert.equal(notConfigured.body.skipped, 'meta_not_configured');

    // End-to-end mocked Meta Page collection -> candidate filter -> Supabase upsert.
    process.env.META_GRAPH_ACCESS_TOKEN = 'meta-test-access-token';
    process.env.META_GRAPH_API_VERSION = 'v99.0';
    const fetchCalls = [];
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      fetchCalls.push({ target, options });
      if (target.hostname === 'graph.facebook.com') {
        assert.equal(target.searchParams.has('access_token'), false, 'Meta access token must never be placed in the URL.');
        assert.equal(options.headers.Authorization, 'Bearer meta-test-access-token');
        return new Response(JSON.stringify({ data: [
          { id: 'p1', message: activityMessage, permalink_url: 'https://www.facebook.com/tdtu.youth/posts/12345', created_time: '2026-12-31T02:00:00+0000' },
          { id: 'p2', message: 'Thông tin không liên quan.', permalink_url: 'https://www.facebook.com/tdtu.youth/posts/12346', created_time: '2026-12-31T02:01:00+0000' }
        ] }), { status: 200 });
      }
      if (target.pathname.endsWith('/tdtu_social_sources') && (!options.method || options.method === 'GET')) {
        return new Response(JSON.stringify([{ id: '123e4567-e89b-42d3-a456-426614174000', name: 'TDTU Youth', url: 'https://www.facebook.com/tdtu.youth', external_id: 'tdtu.youth', source_type: 'page', collect_mode: 'meta_graph', last_fetched_at: null }]), { status: 200 });
      }
      if (target.pathname.endsWith('/tdtu_news') && options.method === 'POST') {
        const rows = JSON.parse(options.body);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].source_kind, 'facebook_page');
        assert.equal(rows[0].category, 'activity');
        return new Response(JSON.stringify(rows), { status: 201 });
      }
      if (target.pathname.endsWith('/tdtu_social_sources') && options.method === 'PATCH') return new Response(null, { status: 204 });
      throw new Error(`Unexpected mock URL: ${target.href}`);
    };
    const collected = recorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }, collected);
    assert.equal(collected.statusCode, 200);
    assert.equal(collected.body.sourcesChecked, 1);
    assert.equal(collected.body.postsRead, 2);
    assert.equal(collected.body.activityCandidates, 1);
    assert.equal(collected.body.saved, 1);
    assert.equal(collected.body.skippedNonActivity, 1);
    assert.equal(collected.body.sourceResults.length, 1);
    assert.equal(collected.body.sourceResults[0].status, 'success');
    assert.equal(collected.body.sourceResults[0].postsRead, 2);
    assert.equal(collected.body.sourceResults[0].activityCandidates, 1);
    assert.equal(fetchCalls.filter(call => call.target.hostname === 'graph.facebook.com').length, 1);

    // Failed Meta fetches must not advance last_fetched_at, otherwise older posts can be skipped.
    let failureStatusPatch;
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      if (target.hostname === 'graph.facebook.com') {
        return new Response(JSON.stringify({ error: { message: 'Temporary permission or network error' } }), { status: 400 });
      }
      if (target.pathname.endsWith('/tdtu_social_sources') && (!options.method || options.method === 'GET')) {
        return new Response(JSON.stringify([{ id: '123e4567-e89b-42d3-a456-426614174000', name: 'TDTU Youth', url: 'https://www.facebook.com/tdtu.youth', external_id: 'tdtu.youth', source_type: 'page', collect_mode: 'meta_graph', last_fetched_at: '2026-12-30T00:00:00.000Z' }]), { status: 200 });
      }
      if (target.pathname.endsWith('/tdtu_social_sources') && options.method === 'PATCH') {
        failureStatusPatch = JSON.parse(options.body);
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected failure mock URL: ${target.href}`);
    };
    const failedFetch = recorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }, failedFetch);
    assert.equal(failedFetch.body.status, 'failed');
    assert.equal(failureStatusPatch.last_fetched_at, undefined, 'Failed fetch must preserve the previous successful cursor timestamp.');
    assert.ok(failureStatusPatch.last_error);

    console.log('TDTU HUB social collector tests: PASS (source validation, admin auth, Meta Page ingest, activity classification, dedupe upsert, retry cursor safety).');
  } finally {
    global.fetch = originalFetch;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
