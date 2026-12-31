'use strict';

const assert = require('node:assert/strict');
const newsHandler = require('../api/news');
const collectHandler = require('../api/cron/collect');
const statusHandler = require('../api/cron/status');
const {
  saveToSupabase,
  getCrawlerState,
  saveCrawlerState,
  acquireCrawlerLock,
  releaseCrawlerLock,
  getDueRetryItems,
  persistRetryResults,
  commitCrawlBatch,
  getCrawlerMonitoring
} = require('../api/_lib/news');

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    json(value) { this.body = value; return this; }
  };
}

function setEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

(async () => {
  const previous = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    TDTU_NEWS_BASE_URL: process.env.TDTU_NEWS_BASE_URL
  };
  const originalFetch = global.fetch;
  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.TDTU_NEWS_BASE_URL;

    const missingConfigRes = responseRecorder();
    await newsHandler({ method: 'GET', query: {} }, missingConfigRes);
    assert.equal(missingConfigRes.statusCode, 200);
    assert.equal(missingConfigRes.body.configured, false);
    assert.deepEqual(missingConfigRes.body.posts, []);

    const cronNoSecret = responseRecorder();
    await collectHandler({ method: 'GET', headers: {} }, cronNoSecret);
    assert.equal(cronNoSecret.statusCode, 401);
    assert.equal(cronNoSecret.headers['Cache-Control'], 'no-store', 'Cron responses must never be cached.');
    assert.equal(cronNoSecret.headers['X-Robots-Tag'], 'noindex, nofollow');

    const cronWrongMethod = responseRecorder();
    await collectHandler({ method: 'DELETE', headers: {} }, cronWrongMethod);
    assert.equal(cronWrongMethod.statusCode, 405);

    const secret = 'a'.repeat(48);
    process.env.CRON_SECRET = secret;
    const cronWrongToken = responseRecorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${'b'.repeat(48)}` } }, cronWrongToken);
    assert.equal(cronWrongToken.statusCode, 401);

    const cronBadSource = responseRecorder();
    process.env.TDTU_NEWS_BASE_URL = 'https://example.com/';
    await collectHandler({ method: 'GET', headers: { authorization: `bearer ${secret}` } }, cronBadSource);
    assert.equal(cronBadSource.statusCode, 400, 'Authorized collector must still reject a non-TDTU source.');

    process.env.TDTU_NEWS_BASE_URL = 'https://tdtu.edu.vn:8443/';
    const cronBadPort = responseRecorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${secret}` } }, cronBadPort);
    assert.equal(cronBadPort.statusCode, 400, 'Collector must reject non-standard source ports.');

    delete process.env.TDTU_NEWS_BASE_URL;
    process.env.SUPABASE_URL = 'https://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-test-key';
    const requestedUrls = [];
    global.fetch = async (url, options) => {
      const target = new URL(String(url));
      requestedUrls.push(target);
      assert.equal(options.headers.apikey, 'server-only-test-key');
      assert.equal(options.headers.Authorization, 'Bearer server-only-test-key');
      if (target.searchParams.get('source_kind') === 'neq.facebook_page') {
        return new Response(JSON.stringify([
          { id: '1', title: 'Tin kiểm thử TDTU', url: 'https://tdtu.edu.vn/tin-tuc/test', date: null, published_at: '2026-12-30T08:00:00Z', image_url: 'http://tdtu.edu.vn/image.jpg' },
          { id: '2', title: 'Tin không thuộc TDTU', url: 'https://outside.example/news/test' },
          { id: '6', title: 'Nguồn do quản trị viên thêm', url: 'https://tdtu.edu.vn/tin-tuc/manual', source_kind: 'manual', date: '2026-12-29' },
          { id: '7', title: 'Tin từ cổng thông tin khoa', url: 'https://khoahoc.tdtu.edu.vn/tin-tuc/test', date: '2026-12-28' }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      assert.equal(target.searchParams.get('source_kind'), 'eq.facebook_page');
      assert.equal(target.searchParams.get('category'), 'eq.activity');
      assert.equal(target.searchParams.get('intelligence.review_status'), 'eq.relevant', 'Approved Facebook posts must be filtered in Supabase before applying the page limit.');
      assert.match(target.searchParams.get('select'), /tdtu_activity_intelligence!inner/);
      return new Response(JSON.stringify([
        { id: '3', title: 'Hoạt động ĐRL Facebook', url: 'https://www.facebook.com/tdtu.youth/posts/12345', source: 'Facebook · TDTU Youth', source_url: 'https://www.facebook.com/tdtu.youth', source_kind: 'facebook_page', category: 'activity', date: '2026-12-30', published_at: '2026-12-31T08:00:00Z', intelligence: [{ classification: 'activity', activity_type: 'volunteer', review_status: 'relevant', confidence: 0.9, event_date: '2027-01-15', suggested_criterion: 'IV' }] },
        { id: '4', title: 'Hoạt động từ Groq', url: 'https://www.facebook.com/tdtu.youth/posts/12347', source: 'Facebook · TDTU Youth', source_url: 'https://www.facebook.com/tdtu.youth', source_kind: 'facebook_page', category: 'activity', date: '2026-12-30', published_at: '2026-12-31T07:00:00Z', intelligence: [{ classification: 'activity', activity_type: 'academic', review_status: 'relevant', confidence: 0.8, provider: 'groq' }] },
        { id: '5', title: 'Link Facebook giả mạo', url: 'https://outside.example/posts/123', source_url: 'https://www.facebook.com/tdtu.youth', source_kind: 'facebook_page', category: 'activity' }
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const successRes = responseRecorder();
    await newsHandler({ method: 'GET', query: { limit: '250' } }, successRes);
    assert.equal(successRes.statusCode, 200);
    assert.equal(successRes.body.configured, true);
    assert.equal(successRes.body.posts.length, 5, 'The public API should expose TDTU root/subdomain, manual, and validated Facebook records only.')
    const facebookPost = successRes.body.posts.find(post => post.source_kind === 'facebook_page');
    const websitePost = successRes.body.posts.find(post => post.id === '1');
    const manualPost = successRes.body.posts.find(post => post.id === '6');
    assert.ok(facebookPost, 'An approved Facebook item should be included.');
    assert.ok(websitePost, 'Official TDTU news should remain visible even when many Facebook candidates are pending.');
    assert.ok(successRes.body.posts.some(post => post.id === '7'), 'Verified TDTU subdomains must be eligible for the public feed.');
    assert.equal(manualPost?.source_kind, 'manual', 'Manual source provenance must not be relabeled as an automated website crawl.');
    assert.equal(facebookPost.source_url, 'https://www.facebook.com/tdtu.youth', 'Facebook activity should retain its validated source Page URL.');
    assert.equal(facebookPost.intelligence.suggested_criterion, 'IV');
    const groqPost = successRes.body.posts.find(post => post.id === '4');
    assert.equal(groqPost?.intelligence.provider, 'groq', 'The public API must not relabel Groq analyses as rules.');
    assert.equal(websitePost.date, null, 'The public API must preserve unknown publication dates.');
    assert.equal(websitePost.image_url, null, 'The public API must reject insecure HTTP image URLs.');
    assert.equal(requestedUrls.length, 2, 'Website and approved Facebook records must be fetched independently.');
    assert.ok(requestedUrls.every(item => item.searchParams.get('limit') === '100'), 'API must cap each database page size.');

    // New Supabase secret API keys are not JWTs: use apikey only, never Bearer.
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_key_value';
    global.fetch = async (url, options) => {
      assert.equal(options.headers.apikey, 'sb_secret_test_key_value');
      assert.equal(options.headers.Authorization, undefined, 'New sb_secret_* keys must not be sent as Bearer JWTs.');
      return new Response(JSON.stringify([{ id: '1', title: 'Tin kiểm thử TDTU', url: 'https://tdtu.edu.vn/tin-tuc/test' }]), { status: 200 });
    };
    const newKeyRes = responseRecorder();
    await newsHandler({ method: 'GET', query: { limit: '1' } }, newKeyRes);
    assert.equal(newKeyRes.statusCode, 200);
    assert.equal(newKeyRes.body.configured, true);

    let stateReadUrl;
    global.fetch = async url => { stateReadUrl = new URL(String(url)); return new Response(JSON.stringify([{ cursor_url: null, sitemap_cursor_url: 'https://tdtu.edu.vn/sitemap-child-2.xml', listing_cursor_url: 'https://tdtu.edu.vn/tin-tuc/page/3', group_cursor_url: 'https://tdtu.edu.vn/sitemap-child-2.xml', article_cursors: { 'https://tdtu.edu.vn/sitemap-child-2.xml': 'https://tdtu.edu.vn/tin-tuc/article-cursor' }, candidate_cursors: { 'https://tdtu.edu.vn/sitemap-child-2.xml': 'https://tdtu.edu.vn/tin-tuc/candidate-cursor' } }]), { status: 200 }); };
    const crawlerState = await getCrawlerState({ SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(stateReadUrl.pathname, '/rest/v1/tdtu_news_crawler_state');
    assert.equal(stateReadUrl.searchParams.get('id'), 'eq.1');
    assert.equal(stateReadUrl.searchParams.get('select'), 'cursor_url,sitemap_cursor_url,listing_cursor_url,article_cursors,candidate_cursors,group_cursor_url');
    assert.equal(crawlerState.cursorUrl, null);
    assert.equal(crawlerState.sitemapCursorUrl, 'https://tdtu.edu.vn/sitemap-child-2.xml');
    assert.equal(crawlerState.listingCursorUrl, 'https://tdtu.edu.vn/tin-tuc/page/3');
    assert.equal(crawlerState.groupCursorUrl, 'https://tdtu.edu.vn/sitemap-child-2.xml');
    assert.equal(crawlerState.articleCursors['https://tdtu.edu.vn/sitemap-child-2.xml'], 'https://tdtu.edu.vn/tin-tuc/article-cursor');
    assert.equal(crawlerState.candidateCursors['https://tdtu.edu.vn/sitemap-child-2.xml'], 'https://tdtu.edu.vn/tin-tuc/candidate-cursor');

    global.fetch = async (url, options) => {
      assert.equal(options.headers.apikey, 'sb_secret_test_key_value');
      assert.equal(options.headers.Authorization, undefined, 'Crawler REST calls must not treat new secret keys as JWTs.');
      return new Response(JSON.stringify([]), { status: 200 });
    };
    await getCrawlerState({ SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key_value' });

    let savedCrawlerState;
    global.fetch = async (url, options) => {
      const target = new URL(String(url));
      assert.equal(target.pathname, '/rest/v1/rpc/tdtu_news_commit_checkpoint');
      savedCrawlerState = JSON.parse(options.body);
      return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const testLockToken = '123e4567-e89b-42d3-a456-426614174000';
    await saveCrawlerState({
      articleCursors: { 'https://tdtu.edu.vn/sitemap-child-3.xml': 'https://tdtu.edu.vn/tin-tuc/article-next' },
      candidateCursors: { 'https://tdtu.edu.vn/sitemap-child-3.xml': 'https://tdtu.edu.vn/tin-tuc/candidate-next' },
      sitemapCursorUrl: 'https://tdtu.edu.vn/sitemap-child-3.xml',
      groupCursorUrl: 'https://tdtu.edu.vn/sitemap-child-3.xml'
    }, testLockToken, { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(savedCrawlerState.p_lock_token, testLockToken);
    assert.equal(savedCrawlerState.p_sitemap_cursor_url, 'https://tdtu.edu.vn/sitemap-child-3.xml');
    assert.equal(savedCrawlerState.p_group_cursor_url, 'https://tdtu.edu.vn/sitemap-child-3.xml');
    assert.equal(savedCrawlerState.p_article_cursors['https://tdtu.edu.vn/sitemap-child-3.xml'], 'https://tdtu.edu.vn/tin-tuc/article-next');
    assert.equal(savedCrawlerState.p_candidate_cursors['https://tdtu.edu.vn/sitemap-child-3.xml'], 'https://tdtu.edu.vn/tin-tuc/candidate-next');

    global.fetch = async () => new Response('false', { status: 200 });
    await assert.rejects(saveCrawlerState({ articleCursors: {}, sitemapCursorUrl: null, groupCursorUrl: null }, testLockToken, {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key'
    }), /lock đã hết hạn|không còn thuộc worker/i, 'A stale worker must not overwrite another worker checkpoint.');

    global.fetch = async (url, options) => {
      const target = new URL(String(url));
      assert.equal(target.pathname, '/rest/v1/rpc/tdtu_news_acquire_lock');
      assert.equal(JSON.parse(options.body).p_lease_seconds, 120);
      return new Response('true', { status: 200 });
    };
    assert.equal(await acquireCrawlerLock(testLockToken, 120, { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' }), true);
    global.fetch = async url => {
      assert.equal(new URL(String(url)).pathname, '/rest/v1/rpc/tdtu_news_release_lock');
      return new Response('true', { status: 200 });
    };
    assert.equal(await releaseCrawlerLock(testLockToken, { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' }), true);

    let savedPayload;
    global.fetch = async (url, options) => {
      const target = new URL(String(url));
      assert.equal(target.pathname, '/rest/v1/rpc/tdtu_news_upsert');
      assert.equal(options.method, 'POST');
      savedPayload = JSON.parse(options.body).p_rows;
      return new Response('1', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const saveResult = await saveToSupabase([{ title: 'Bài mới', url: 'https://tdtu.edu.vn/tin-tuc/bai-moi', date: null, category: 'news', source_lastmod: '2026-12-30' }], { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(saveResult.insertedOrUpdated, 1);
    assert.equal(savedPayload[0].published_at, null);
    assert.equal(savedPayload[0].date, null);
    assert.equal(savedPayload[0].source_lastmod, '2026-12-30');

    global.fetch = async (url, options) => {
      assert.equal(new URL(String(url)).pathname, '/rest/v1/rpc/tdtu_news_upsert');
      assert.equal(options.headers.apikey, 'sb_secret_test_key_value');
      assert.equal(options.headers.Authorization, undefined, 'RPC must not send sb_secret_* as Bearer JWT.');
      return new Response('1', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const newSecretSave = await saveToSupabase([{ title: 'Tin dùng secret key mới', url: 'https://tdtu.edu.vn/tin-tuc/secret-key-test', date: null, category: 'news' }], {
      SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key_value'
    });
    assert.equal(newSecretSave.insertedOrUpdated, 1);

    let hardenedPayload;
    global.fetch = async (url, options) => { assert.equal(new URL(String(url)).pathname, '/rest/v1/rpc/tdtu_news_upsert'); hardenedPayload = JSON.parse(options.body).p_rows; return new Response('1', { status: 200 }); };
    const hardenedSave = await saveToSupabase([
      { title: 'Tin hợp lệ', url: 'https://tdtu.edu.vn/tin-tuc/hop-le', source_url: 'https://tdtu.edu.vn/tin-tuc/hop-le', date: '2026-99-99', published_at: '2026-12-31T18:00:00.000Z' },
      { title: 'Tin ngoài domain', url: 'https://outside.example/tin-tuc/ngoai' },
      { title: 'Tin có source ngoài domain', url: 'https://tdtu.edu.vn/tin-tuc/invalid-source', source_url: 'https://outside.example/source' },
      { title: 'Tin HTTP', url: 'http://tdtu.edu.vn/tin-tuc/http' }
    ], { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(hardenedSave.insertedOrUpdated, 1, 'Only official HTTPS TDTU article/source URLs may be persisted.');
    assert.equal(hardenedPayload.length, 1);
    assert.equal(hardenedPayload[0].date, '2027-01-01', 'Derived date must use Vietnam local calendar day.');
    assert.equal(hardenedPayload[0].published_at, '2026-12-31T18:00:00.000Z');
    await assert.rejects(
      saveToSupabase([], { SUPABASE_URL: 'http://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' }),
      /HTTPS hợp lệ/
    );

    // Retry queue URL validation and durable outcome RPCs.
    let retryReadUrl;
    global.fetch = async url => {
      retryReadUrl = new URL(String(url));
      return new Response(JSON.stringify([
        { url: 'https://tdtu.edu.vn/tin-tuc/retry-due', source_group: 'https://tdtu.edu.vn/sitemap.xml', attempt_count: 2 },
        { url: 'https://outside.example/retry', source_group: 'https://tdtu.edu.vn/sitemap.xml', attempt_count: 1 }
      ]), { status: 200 });
    };
    const dueRetries = await getDueRetryItems(12, { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(dueRetries.length, 1, 'Retry queue must reject any non-TDTU URL.');
    assert.equal(retryReadUrl.pathname, '/rest/v1/tdtu_news_retry_queue');
    assert.equal(retryReadUrl.searchParams.get('status'), 'eq.pending');

    const retryRpcCalls = [];
    global.fetch = async (url, options) => {
      retryRpcCalls.push({ path: new URL(String(url)).pathname, body: JSON.parse(options.body) });
      return new Response('1', { status: 200 });
    };
    const retryOutcome = await persistRetryResults([
      { url: 'https://tdtu.edu.vn/tin-tuc/retry-failed', source_group: 'https://tdtu.edu.vn/sitemap.xml', error: 'HTTP 503', retryable: true },
      { url: 'https://tdtu.edu.vn/tin-tuc/permanent-failure', source_group: 'https://tdtu.edu.vn/sitemap.xml', error: 'HTTP 404', retryable: false },
      { url: 'https://outside.example/rejected', source_group: 'https://tdtu.edu.vn/sitemap.xml', error: 'bad host', retryable: true }
    ], ['https://tdtu.edu.vn/tin-tuc/retry-success'], { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(retryOutcome.enqueued, 2);
    assert.equal(retryOutcome.completed, 1);
    assert.equal(retryRpcCalls[0].path, '/rest/v1/rpc/tdtu_news_retry_enqueue');
    assert.equal(retryRpcCalls[0].body.p_rows.length, 2);
    assert.equal(retryRpcCalls[0].body.p_rows[0].retryable, true);
    assert.equal(retryRpcCalls[0].body.p_rows[1].retryable, false, 'Permanent errors must be recorded as dead-letter candidates, not endlessly retried.');
    assert.equal(retryRpcCalls[1].path, '/rest/v1/rpc/tdtu_news_retry_complete');

    let atomicPayload;
    global.fetch = async (url, options) => {
      assert.equal(new URL(String(url)).pathname, '/rest/v1/rpc/tdtu_news_commit_crawl_batch');
      atomicPayload = JSON.parse(options.body);
      return new Response(JSON.stringify({ committed: true, saved: 2, retry_enqueued: 1, retry_completed: 1 }), { status: 200 });
    };
    const atomicResult = await commitCrawlBatch({
      posts: [{ title: 'Bài atomically saved', url: 'https://tdtu.edu.vn/tin-tuc/atomic', source_url: 'https://tdtu.edu.vn/tin-tuc/atomic' }],
      failedArticles: [{ url: 'https://tdtu.edu.vn/tin-tuc/retry-me', source_group: 'https://tdtu.edu.vn/sitemap.xml', error: 'HTTP 503', retryable: true }],
      successfulArticleUrls: ['https://tdtu.edu.vn/tin-tuc/success'],
      nextArticleCursors: { 'https://tdtu.edu.vn/sitemap.xml': 'https://tdtu.edu.vn/tin-tuc/cursor' },
      nextCandidateCursors: { 'https://tdtu.edu.vn/sitemap.xml': 'https://tdtu.edu.vn/tin-tuc/cursor' },
      nextSitemapCursor: 'https://tdtu.edu.vn/sitemap-child.xml',
      nextGroupCursorUrl: 'https://tdtu.edu.vn/sitemap.xml'
    }, testLockToken, { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(atomicResult.committed, true);
    assert.equal(atomicResult.insertedOrUpdated, 2);
    assert.equal(atomicPayload.p_news_rows.length, 1);
    assert.equal(atomicPayload.p_failed_rows.length, 1);
    assert.deepEqual(atomicPayload.p_successful_urls, ['https://tdtu.edu.vn/tin-tuc/success']);
    assert.ok(atomicPayload.p_candidate_cursors['https://tdtu.edu.vn/sitemap.xml']);

    let monitorCalls = 0;
    global.fetch = async (url, options) => {
      const target = new URL(String(url)); monitorCalls++;
      if (target.pathname.endsWith('/tdtu_news_crawl_runs')) return new Response(JSON.stringify([{ id: 1, status: 'success' }]), { status: 200 });
      if (target.pathname.endsWith('/tdtu_news_retry_queue')) {
        assert.equal(options.headers.Prefer, 'count=exact');
        return new Response('', { status: 200, headers: { 'Content-Range': target.searchParams.get('status') === 'eq.pending' ? '0-0/3' : '0-0/1' } });
      }
      throw new Error(`Unexpected monitoring request ${target.href}`);
    };
    const monitor = await getCrawlerMonitoring(10, { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key' });
    assert.equal(monitor.runs.length, 1);
    assert.deepEqual(monitor.retryQueue, { pending: 3, deadLetter: 1 });
    assert.equal(monitorCalls, 3);

    const statusUnauthorized = responseRecorder();
    await statusHandler({ method: 'GET', headers: {}, query: {} }, statusUnauthorized);
    assert.equal(statusUnauthorized.statusCode, 401, 'Crawler monitoring must require the Cron secret.');
    global.fetch = async (url, options) => {
      const target = new URL(String(url));
      if (target.pathname.endsWith('/tdtu_news_crawl_runs')) return new Response(JSON.stringify([{ id: 2, status: 'partial' }]), { status: 200 });
      if (target.pathname.endsWith('/tdtu_news_retry_queue')) return new Response('', { status: 200, headers: { 'Content-Range': target.searchParams.get('status') === 'eq.pending' ? '0-0/2' : '0-0/0' } });
      throw new Error(`Unexpected status endpoint request ${target.href}`);
    };
    const statusAuthorized = responseRecorder();
    await statusHandler({ method: 'GET', headers: { authorization: `Bearer ${secret}` }, query: { limit: '5' } }, statusAuthorized);
    assert.equal(statusAuthorized.statusCode, 200);
    assert.equal(statusAuthorized.body.retryQueue.pending, 2);

    // Full cron integration path: read checkpoint -> crawl mock TDTU -> upsert news -> save checkpoint.
    process.env.TDTU_NEWS_BASE_URL = 'https://tdtu.edu.vn/';
    let cronSavedNews;
    let cronSavedState;
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_acquire_lock')) return new Response('true', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_release_lock')) return new Response('true', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_crawler_state')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_retry_queue')) return new Response('[]', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_retry_complete')) return new Response('1', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_crawl_runs')) return new Response('', { status: 201 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_commit_crawl_batch')) {
        cronSavedState = JSON.parse(options.body);
        cronSavedNews = cronSavedState.p_news_rows;
        return new Response(JSON.stringify({ committed: true, saved: 1, retry_enqueued: 0, retry_completed: 1 }), { status: 200 });
      }
      if (target.hostname === 'tdtu.edu.vn') {
        if (target.pathname === '/robots.txt') {
          return new Response('User-agent: *\nAllow: /\nSitemap: https://tdtu.edu.vn/sitemap.xml', { status: 200, headers: { 'Content-Type': 'text/plain' } });
        }
        if (target.pathname === '/sitemap.xml') {
          return new Response('<urlset><url><loc>https://tdtu.edu.vn/tin-tuc/cron-test</loc><lastmod>2026-12-30</lastmod></url></urlset>', { status: 200, headers: { 'Content-Type': 'application/xml' } });
        }
        if (target.pathname === '/') {
          return new Response('<html><head><title>TDTU</title></head><body></body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
        }
        if (target.pathname === '/tin-tuc/cron-test') {
          return new Response('<html><head><meta property="og:title" content="Bài kiểm tra Cron TDTU có tiêu đề đủ dài"><meta property="article:published_time" content="2026-12-30T08:00:00+07:00"></head><body></body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
        }
      }
      throw new Error(`Unexpected mocked request: ${target.href}`);
    };
    const cronSuccess = responseRecorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${secret}` } }, cronSuccess);
    assert.equal(cronSuccess.statusCode, 200, 'Cron must complete the complete mocked collection pipeline.');
    assert.equal(cronSuccess.body.attemptedArticleCount, 1);
    assert.equal(cronSuccess.body.insertedOrUpdated, 1);
    assert.equal(cronSuccess.body.sourceFailureCount, 0);
    assert.equal(cronSavedNews[0].title, 'Bài kiểm tra Cron TDTU có tiêu đề đủ dài');
    assert.ok(cronSavedNews[0].field_provenance.title.score >= 300, 'Article-detail fields must carry higher provenance than feed metadata.');
    assert.equal(cronSavedState.p_lock_token.length, 36);
    assert.equal(cronSavedState.p_sitemap_cursor_url, 'https://tdtu.edu.vn/sitemap.xml', 'A successfully read sitemap leaf is recorded as the current sitemap cursor.');
    assert.equal(cronSavedState.p_article_cursors['https://tdtu.edu.vn/sitemap.xml'], undefined, 'A priority-only article is revisited until sequential crawl has successfully progressed.');
    assert.equal(cronSavedState.p_group_cursor_url, 'https://tdtu.edu.vn/sitemap.xml');
    assert.equal(cronSuccess.headers['Cache-Control'], 'no-store');

    // A failed atomic commit must leave DB changes/checkpoint rolled back, but the lock must still release.
    let atomicCommitCalledAfterFailure = false;
    let lockReleasedAfterFailure = false;
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_acquire_lock')) return new Response('true', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_release_lock')) { lockReleasedAfterFailure = true; return new Response('true', { status: 200 }); }
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_crawler_state')) return new Response(JSON.stringify([]), { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_retry_queue')) return new Response('[]', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_crawl_runs')) return new Response('', { status: 201 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_commit_crawl_batch')) { atomicCommitCalledAfterFailure = true; return new Response('temporary atomic commit failure', { status: 503 }); }
      if (target.hostname === 'tdtu.edu.vn') {
        if (target.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\nSitemap: https://tdtu.edu.vn/sitemap.xml', { status: 200 });
        if (target.pathname === '/sitemap.xml') return new Response('<urlset><url><loc>https://tdtu.edu.vn/tin-tuc/fail-test</loc></url></urlset>', { status: 200 });
        if (target.pathname === '/') return new Response('<html><head><title>TDTU</title></head><body></body></html>', { status: 200 });
        if (target.pathname === '/tin-tuc/fail-test') return new Response('<html><head><meta property="og:title" content="Bài test lỗi lưu dữ liệu Cron có tiêu đề đủ dài"></head></html>', { status: 200 });
      }
      throw new Error(`Unexpected failure-path request: ${target.href}`);
    };
    const originalConsoleError = console.error;
    console.error = () => {};
    const failureRes = responseRecorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${secret}` } }, failureRes);
    assert.equal(failureRes.statusCode, 500);
    assert.equal(atomicCommitCalledAfterFailure, true, 'The collector must use the atomic batch RPC; the failed transaction response must prevent checkpoint confirmation.');
    assert.equal(lockReleasedAfterFailure, true, 'The collector must release its lock after a failed upsert.');
    console.error = originalConsoleError;

    // If another worker owns the lease, this invocation must skip without touching the source.
    let sourceTouched = false;
    global.fetch = async url => {
      const target = new URL(String(url));
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_acquire_lock')) return new Response('false', { status: 200 });
      if (target.hostname === 'project.supabase.co' && target.pathname.endsWith('/tdtu_news_crawl_runs')) return new Response('', { status: 201 });
      if (target.hostname === 'tdtu.edu.vn') sourceTouched = true;
      throw new Error(`Unexpected request while lock is busy: ${target.href}`);
    };
    const busyLockRes = responseRecorder();
    await collectHandler({ method: 'GET', headers: { authorization: `Bearer ${secret}` } }, busyLockRes);
    assert.equal(busyLockRes.statusCode, 202, 'A concurrent collector should be skipped, not treated as an error.');
    assert.equal(sourceTouched, false, 'The crawler must not request source pages when another worker owns the lock.');
    console.log('TDTU HUB API and security tests: PASS');
  } finally {
    global.fetch = originalFetch;
    for (const [name, value] of Object.entries(previous)) setEnv(name, value);
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
