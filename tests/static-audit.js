'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const index = read('index.html');
const app = read('app.js');
const data = read('data.js');
const packageJson = JSON.parse(read('package.json'));
const manifest = JSON.parse(read('manifest.webmanifest'));
const vercel = JSON.parse(read('vercel.json'));
const sources = JSON.parse(read('news-sources.json'));
const dynamicIds = new Set([
  'dialogSubmit', 'dialogDanger', 'dialogCancel', 'detailSaveEvent',
  'importFileInput', 'settingsClear', 'settingsExport', 'settingsFeedback',
  'settingsImport', 'settingsTrash', 'settingsSocialSources', 'socialLoadSources',
  'socialSourcesList', 'socialBulkImport', 'settingsActivityIntel', 'activityIntelRefresh', 'activityIntelAnalyze', 'activityIntelList', 'socialAdminPanel', 'socialAdminControls', 'socialCollectNow', 'socialCollectStatus', 'activityAdminPanel', 'activityAdminControls', 'field-socialBulkInput', 'field-socialBulkMode', 'field-socialSourceType', 'field-socialCollectMode', 'field-socialExternalId',
  'field-socialSourceName', 'field-socialSourceUrl'
]);

function assertFile(file) {
  assert.ok(fs.existsSync(path.join(root, file)), `Missing referenced project file: ${file}`);
}

const idMatches = [...index.matchAll(/\bid\s*=\s*['"]([^'"]+)['"]/gi)].map(match => match[1]);
const idCounts = new Map();
for (const id of idMatches) idCounts.set(id, (idCounts.get(id) || 0) + 1);
assert.deepEqual([...idCounts].filter(([, count]) => count > 1), [], 'HTML must not contain duplicate IDs.');
const htmlIds = new Set(idMatches);
const jsIds = new Set([...app.matchAll(/\$\(['"]#([A-Za-z0-9_-]+)['"]\)/g)].map(match => match[1]));
for (const id of jsIds) {
  assert.ok(htmlIds.has(id) || dynamicIds.has(id), `app.js references missing or undeclared dynamic ID #${id}`);
}

for (const match of index.matchAll(/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
  const url = match[1];
  if (/^(?:https?:)?\/\//i.test(url) || url.startsWith('data:') || url.startsWith('#')) continue;
  assertFile(url.replace(/^\//, '').split(/[?#]/)[0]);
}
for (const icon of manifest.icons || []) assertFile(icon.src.replace(/^\//, ''));
for (const asset of ['/assets/favicon.svg', '/assets/icon-192.png', '/assets/icon-512.png']) assertFile(asset.slice(1));

assert.equal(data.match(/version:\s*'([^']+)'/)?.[1], `v${packageJson.version}`, 'Frontend and package versions must match.');
assert.equal(packageJson.version, '1.6.4');
assert.ok(fs.existsSync(path.join(root, 'scripts/preflight.js')), 'Local preflight script must be included.');
assert.ok(fs.existsSync(path.join(root, 'scripts/verify-connection.js')), 'Remote connection verifier must be included.');
assert.ok(fs.existsSync(path.join(root, 'CONNECTION_HANDOFF.md')), 'A step-by-step connection handoff must be included.');
assert.equal(packageJson.scripts.preflight, 'node scripts/preflight.js');
assert.equal(packageJson.scripts['verify:connection'], 'node scripts/verify-connection.js');
assert.equal(sources.discovery.maxCandidateUrls, 2000);
assert.equal(sources.discovery.frontPagePriorityCount, 5);
assert.ok(vercel.crons?.some(job => job.path === '/api/cron/collect'), 'News cron route must be scheduled.');
assert.ok(vercel.crons?.some(job => job.path === '/api/cron/social-collect'), 'Social cron route must be scheduled.');
assert.ok(vercel.crons?.some(job => job.path === '/api/cron/analyze-activities'), 'Activity intelligence cron route must be scheduled.');
assertFile('api/admin/session.js');
assertFile('api/_lib/admin-auth.js');
assertFile('api/social/collect-now.js');
assertFile('api/social/sources.js');
assertFile('api/cron/social-collect.js');
assertFile('api/_lib/social.js');
assertFile('api/_lib/activity-intelligence.js');
assertFile('api/_lib/activity-analysis-service.js');
assertFile('api/social/intelligence.js');
assertFile('api/cron/analyze-activities.js');
assertFile('supabase/migrations/20261231_activity_intelligence.sql');
assertFile('supabase/migrations/20261231_groq_ai_provider.sql');
assertFile('supabase/migrations/20261231_activity_reanalysis.sql');
assertFile('.github/workflows/ci.yml');
const workflow = read('.github/workflows/news-collector.yml');
const ciWorkflow = read('.github/workflows/ci.yml');
assert.match(ciWorkflow, /pull_request:/, 'Pull requests must run the CI test suite.');
assert.match(ciWorkflow, /npm test/, 'CI must run the test suite on pushes and pull requests.');
assert.match(ciWorkflow, /npm run preflight/, 'CI must run the deployment preflight.');
assert.match(workflow, /cron:\s*'15,45 \* \* \* \*'/, 'Optional GitHub Actions scheduler must support a 30-minute collection cadence.');
assert.match(workflow, /secrets\.CRON_SECRET/, 'GitHub Actions must send the Cron secret only through repository secrets.');
assert.match(workflow, /secrets\.TDTU_HUB_URL/, 'GitHub Actions must use a configured deployment URL.');
assert.match(workflow, /api\/cron\/analyze-activities/, 'GitHub Actions must trigger activity intelligence after social collection.');
const allHeaders = (vercel.headers || []).flatMap(item => item.headers || []);
for (const name of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options']) {
  assert.ok(allHeaders.some(header => header.key.toLowerCase() === name.toLowerCase()), `Missing security header ${name}.`);
}
assert.match(read('supabase/schema.sql'), /enable row level security/i);
assert.match(read('supabase/schema.sql'), /tdtu_news_crawler_state/i);
assert.match(read('supabase/schema.sql'), /sitemap_cursor_url/i, 'The database must store a separate sitemap-index checkpoint.');
assert.match(read('supabase/schema.sql'), /article_cursors jsonb/i, 'The database must store an independent article cursor for each source sitemap.');
assert.match(read('supabase/schema.sql'), /tdtu_news_acquire_lock/i, 'Database must expose an atomic distributed crawler lock.');
assert.match(read('supabase/schema.sql'), /tdtu_news_commit_checkpoint/i, 'Database must commit checkpoints only for the active lock holder.');
assert.match(read('supabase/schema.sql'), /candidate_cursors jsonb/i, 'Candidate windows must have a persistent per-source cursor.');
assert.match(read('supabase/schema.sql'), /tdtu_news_retry_queue/i, 'Failed articles must be isolated in a retry/dead-letter queue.');
assert.match(read('supabase/schema.sql'), /tdtu_news_crawl_runs/i, 'Crawler run history must be stored for monitoring.');
assert.match(read('supabase/schema.sql'), /source_failure_count integer not null default 0/i, 'Source-level errors must be visible in crawler monitoring.');
assert.match(read('api/_lib/news.js'), /source_failure_count:/, 'Crawler run history must store source fetch failures.');
assert.match(read('supabase/schema.sql'), /field_provenance jsonb/i, 'News fields must retain metadata provenance.');
assert.match(read('supabase/schema.sql'), /content_hash text/i, 'Merged news records must store a content fingerprint.');
assert.match(read('supabase/schema.sql'), /md5\(jsonb_build_object\(/i, 'Content fingerprints must be computed from final merged database fields.');
assert.match(read('supabase/schema.sql'), /tdtu_news_upsert/i, 'News upsert must preserve existing metadata when new values are empty.');
assert.match(read('supabase/schema.sql'), /security definer[\s\S]*set search_path = ''/i, 'Security-definer RPCs must pin an empty search_path and schema-qualify application tables.');
assert.match(read('api/cron/collect.js'), /acquireCrawlerLock|releaseCrawlerLock/, 'Cron must acquire and release a distributed lock.');
assert.match(read('api/cron/collect.js'), /getCrawlerState|commitCrawlBatch/, 'Cron must load and atomically commit crawler checkpoints.');
assert.match(read('api/cron/collect.js'), /commitCrawlBatch/, 'News, retry outcomes and crawler checkpoints must commit in one transaction.');
assertFile('api/cron/status.js');
assert.match(read('api/cron/status.js'), /getCrawlerMonitoring/, 'Crawler status endpoint must expose protected run history and queue counts.');
const csp = allHeaders.find(header => header.key.toLowerCase() === 'content-security-policy')?.value || '';
assert.match(csp, /https:\/\/fonts\.googleapis\.com/, 'CSP must permit the stylesheet host used for the app font.');
assert.match(csp, /https:\/\/fonts\.gstatic\.com/, 'CSP must permit the font-file host used for the app font.');
assert.match(read('app.js'), /map\(post => sanitizeRemotePost\(post\)\)/, 'Remote published dates must be derived in the Vietnam timezone, not sliced as UTC text.');
assert.doesNotMatch(read('app.js'), /fetch\(['"]\/api\/news\?limit=80['"], \{ cache: 'no-store'/, 'Do not bypass the CDN cache for the public news endpoint.');
assert.match(read('sw.js'), /url\.pathname\.startsWith\('\/api\/'\)/, 'Service worker must bypass API routes.');
assert.match(read('sw.js'), /tdtu-hub-static-v16/, 'Service worker cache must be versioned when its strategy changes.');
assert.match(app, /socialBulkImport/, 'Social source management must expose bulk onboarding.');
assert.match(app, /facebook\.com\/search\/groups/, 'Social discovery must link to Facebook Group search.');
assert.match(app, /openActivityIntelligenceDialog/, 'Settings must expose the activity intelligence review queue.');
assert.match(read('api/news.js'), /review_status === 'relevant'/, 'Unreviewed Facebook candidates must not be published to the public feed.');
assert.match(read('api/news.js'), /source_kind.*neq\.facebook_page/, 'Official/website news must be queried separately from Facebook candidates.');
assert.match(read('api/news.js'), /intelligence\.review_status/, 'Approved Facebook records must be filtered in Supabase before pagination.');
assert.match(read('supabase/schema.sql'), /create table if not exists public\.tdtu_activity_intelligence/i, 'Structured activity intelligence table must be defined.');
assert.match(read('api/social/sources.js'), /resolution=ignore-duplicates/, 'Bulk source import must not overwrite an existing source.');
assertFile('tests/sw-smoke.js');
assertFile('tests/admin-session-smoke.js');
assert.match(read('api/_lib/admin-auth.js'), /HttpOnly/);
assert.match(read('api/_lib/admin-auth.js'), /SameSite=Strict/);
assert.match(read('api/social/collect-now.js'), /isAdminSessionRequest/);
assert.match(read('app.js'), /api\/admin\/session/);
assert.match(read('app.js'), /api\/social\/collect-now/);
assert.match(read('scripts/verify-connection.js'), /api\/admin\/session/, 'Connection verifier must exercise the new admin session flow.');
assert.doesNotMatch(read('app.js'), /X-TDTU-ADMIN-TOKEN|socialAdminToken/, 'New frontend admin actions must use the HttpOnly session, not resend the raw token.');
assert.ok(vercel.functions?.['api/admin/session.js'], 'Admin session endpoint needs an explicit function budget.');
assert.ok(vercel.functions?.['api/social/collect-now.js'], 'Manual social collection endpoint needs an explicit function budget.');
assert.doesNotMatch(app + data + index, /SUPABASE_SERVICE_ROLE_KEY|CRON_SECRET|GROQ_API_KEY|GEMINI_API_KEY/, 'Server secrets must never appear in public frontend files.');
assert.match(read('api/cron/social-collect.js'), /sourceResults/, 'Manual collection must return per-source diagnostics.');
assert.match(read('api/_lib/activity-intelligence.js'), /api\.groq\.com\/openai\/v1\/chat\/completions/, 'Groq provider must use the official OpenAI-compatible endpoint.');
assert.match(read('api/_lib/activity-intelligence.js'), /Authorization: `Bearer \${apiKey}`/, 'Groq API keys must be sent in the Authorization header, not URL.');
assert.match(read('.env.example'), /^GROQ_API_KEY=$/m, 'Groq key belongs in server-side environment variables.');

for (const file of ['app.js', 'data.js', 'api/news.js', 'api/cron/collect.js', 'api/cron/social-collect.js', 'api/cron/status.js', 'api/cron/analyze-activities.js', 'api/social/sources.js', 'api/social/intelligence.js', 'api/admin/session.js', 'api/social/collect-now.js', 'api/_lib/admin-auth.js', 'api/_lib/news.js', 'api/_lib/social.js', 'api/_lib/activity-intelligence.js', 'api/_lib/activity-analysis-service.js', 'sw.js', 'scripts/preflight.js', 'scripts/verify-connection.js']) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
}

console.log(`TDTU HUB static project audit: PASS (${idMatches.length} unique HTML IDs, ${jsIds.size} JS ID references).`);
