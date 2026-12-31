'use strict';

const assert = require('node:assert/strict');
const {
  COOKIE_NAME,
  SESSION_SECONDS,
  verifyAdminToken,
  parseCookieHeader,
  createSessionToken,
  verifySessionToken,
  isAdminSessionRequest,
  isAdminRequest,
  isSameOriginRequest,
  sessionCookie,
  clearSessionCookie
} = require('../api/_lib/admin-auth');
const sessionHandler = require('../api/admin/session');
const collectNowHandler = require('../api/social/collect-now');

function recorder() {
  return {
    statusCode: 200,
    headers: Object.create(null),
    body: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

(async () => {
  const envNames = ['TDTU_HUB_ADMIN_TOKEN', 'CRON_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'META_GRAPH_ACCESS_TOKEN', 'META_GRAPH_API_VERSION', 'META_SOCIAL_MAX_SOURCES'];
  const previous = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  const originalFetch = global.fetch;
  try {
    const secret = 'admin-session-test-secret-12345678901234567890';
    process.env.TDTU_HUB_ADMIN_TOKEN = secret;
    assert.equal(SESSION_SECONDS, 8 * 60 * 60);
    assert.equal(verifyAdminToken(secret), true);
    assert.equal(verifyAdminToken('wrong-token-which-is-long-enough-12345'), false);
    assert.deepEqual({ ...parseCookieHeader('a=1; tdtu_admin_session=abc%2Edef; b=two') }, {
      a: '1', tdtu_admin_session: 'abc.def', b: 'two'
    });

    const now = Date.now();
    const token = createSessionToken(secret, now);
    assert.equal(verifySessionToken(token, secret, now + 1000), true);
    assert.equal(verifySessionToken(token, secret, now + SESSION_SECONDS * 1000 + 1000), false, 'Expired sessions must be rejected.');
    assert.equal(verifySessionToken(`${token}x`, secret, now + 1000), false, 'Tampered sessions must be rejected.');
    assert.equal(verifySessionToken(token, `${secret}-rotated`, now + 1000), false, 'Rotating the Vercel admin secret must invalidate old sessions.');

    const cookie = sessionCookie(token);
    assert.match(cookie, new RegExp(`^${COOKIE_NAME}=`));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\/api/);
    assert.match(clearSessionCookie(), /Max-Age=0/);

    const sessionRequest = {
      headers: {
        cookie: `${COOKIE_NAME}=${encodeURIComponent(token)}`,
        origin: 'https://tdtu-hub.example',
        host: 'tdtu-hub.example',
        'sec-fetch-site': 'same-origin'
      }
    };
    assert.equal(isAdminSessionRequest(sessionRequest, now + 1000), true);
    assert.equal(isAdminRequest(sessionRequest), true);
    assert.equal(isSameOriginRequest(sessionRequest), true);
    assert.equal(isSameOriginRequest({ headers: { origin: 'https://evil.example', host: 'tdtu-hub.example' } }), false);
    assert.equal(isSameOriginRequest({ headers: { 'sec-fetch-site': 'cross-site' } }), false);

    const login = recorder();
    await sessionHandler({
      method: 'POST',
      headers: { origin: 'https://tdtu-hub.example', host: 'tdtu-hub.example' },
      body: { token: secret }
    }, login);
    assert.equal(login.statusCode, 200);
    assert.equal(login.body.authenticated, true);
    const issuedCookie = login.headers['set-cookie'];
    assert.match(issuedCookie, /HttpOnly/);
    const issuedValue = decodeURIComponent(issuedCookie.match(/tdtu_admin_session=([^;]+)/)[1]);
    assert.equal(verifySessionToken(issuedValue, secret), true);

    const sessionCheck = recorder();
    await sessionHandler({ method: 'GET', headers: { cookie: issuedCookie.split(';')[0] } }, sessionCheck);
    assert.equal(sessionCheck.statusCode, 200);
    assert.equal(sessionCheck.body.authenticated, true);

    const badLogin = recorder();
    await sessionHandler({
      method: 'POST',
      headers: { origin: 'https://tdtu-hub.example', host: 'tdtu-hub.example' },
      body: { token: 'wrong-token-which-is-long-enough-12345' }
    }, badLogin);
    assert.equal(badLogin.statusCode, 401);

    const csrfLogin = recorder();
    await sessionHandler({
      method: 'POST',
      headers: { origin: 'https://evil.example', host: 'tdtu-hub.example' },
      body: { token: secret }
    }, csrfLogin);
    assert.equal(csrfLogin.statusCode, 403, 'Cross-origin login attempts must be rejected.');

    const logout = recorder();
    await sessionHandler({ method: 'DELETE', headers: { origin: 'https://tdtu-hub.example', host: 'tdtu-hub.example' } }, logout);
    assert.equal(logout.statusCode, 200);
    assert.match(logout.headers['set-cookie'], /Max-Age=0/);

    // The manual collector endpoint requires an authenticated HttpOnly session,
    // then delegates to the same server-side collector protected by CRON_SECRET.
    process.env.CRON_SECRET = 'cron-session-test-secret-12345678901234567890';
    process.env.SUPABASE_URL = 'https://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_value';
    process.env.META_GRAPH_ACCESS_TOKEN = 'meta-test-token';
    process.env.META_GRAPH_API_VERSION = 'v99.0';
    process.env.META_SOCIAL_MAX_SOURCES = '5';
    global.fetch = async (url, options = {}) => {
      const target = new URL(String(url));
      assert.equal(target.hostname, 'project.supabase.co');
      assert.equal(target.pathname, '/rest/v1/tdtu_social_sources');
      assert.equal(options.headers.apikey, 'sb_secret_test_value');
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const deniedCollect = recorder();
    await collectNowHandler({ method: 'POST', headers: { origin: 'https://tdtu-hub.example', host: 'tdtu-hub.example' } }, deniedCollect);
    assert.equal(deniedCollect.statusCode, 401);

    const csrfCollect = recorder();
    await collectNowHandler({
      method: 'POST',
      headers: {
        cookie: `${COOKIE_NAME}=${encodeURIComponent(createSessionToken(secret))}`,
        origin: 'https://evil.example',
        host: 'tdtu-hub.example'
      }
    }, csrfCollect);
    assert.equal(csrfCollect.statusCode, 403, 'Manual collection must reject cross-origin requests even with a valid admin cookie.');

    const collect = recorder();
    await collectNowHandler({
      method: 'POST',
      headers: {
        cookie: `${COOKIE_NAME}=${encodeURIComponent(createSessionToken(secret))}`,
        origin: 'https://tdtu-hub.example',
        host: 'tdtu-hub.example',
        'sec-fetch-site': 'same-origin'
      }
    }, collect);
    assert.equal(collect.statusCode, 200);
    assert.equal(collect.body.ok, true);
    assert.equal(collect.body.trigger, 'admin_manual');
    assert.equal(collect.body.sourcesChecked, 0);
    assert.deepEqual(collect.body.sourceResults, []);

    console.log('TDTU HUB admin session tests: PASS (HttpOnly cookie, HMAC expiry/tamper checks, same-origin guard, login/logout, protected manual Facebook collection).');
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
