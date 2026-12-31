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
  'socialSourcesList', 'socialBulkImport', 'field-socialBulkInput', 'field-socialBulkMode', 'field-socialSourceType', 'field-socialCollectMode', 'field-socialExternalId',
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
assert.equal(packageJson.version, '1.5.0');
assert.ok(fs.existsSync(path.join(root, 'scripts/preflight.js')), 'Local preflight script must be included.');
assert.ok(fs.existsSync(path.join(root, 'scripts/verify-connection.js')), 'Remote connection verifier must be included.');
assert.ok(fs.existsSync(path.join(root, 'CONNECTION_HANDOFF.md')), 'A step-by-step connection handoff must be included.');
assert.equal(packageJson.scripts.preflight, 'node scripts/preflight.js');
assert.equal(packageJson.scripts['verify:connection'], 'node scripts/verify-connection.js');
assert.equal(sources.discovery.maxCandidateUrls, 2000);
assert.equal(sources.discovery.frontPagePriorityCount, 5);
assert.ok(vercel.crons?.some(job => job.path === '/api/cron/collect'), 'News cron route must be scheduled.');
assert.ok(vercel.crons?.some(job => job.path === '/api/cron/social-collect'), 'Social cron route must be scheduled.');
assertFile('api/social/sources.js');
assertFile('api/cron/social-collect.js');
assertFile('api/_lib/social.js');
const workflow = read('.github/workflows/news-collector.yml');
assert.match(workflow, /cron:\s*'15,45 \* \* \* \*'/, 'Optional GitHub Actions scheduler must support a 30-minute collection cadence.');
assert.match(workflow, /secrets\.CRON_SECRET/, 'GitHub Actions must send the Cron secret only through repository secrets.');
assert.match(workflow, /secrets\.TDTU_HUB_URL/, 'GitHub Actions must use a configured deployment URL.');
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
assert.match(read('sw.js'), /tdtu-hub-static-v11/, 'Service worker cache must be versioned when its strategy changes.');
assert.match(app, /socialBulkImport/, 'Social source management must expose bulk onboarding.');
assert.match(app, /facebook\.com\/search\/groups/, 'Social discovery must link to Facebook Group search.');
assert.match(read('api/social/sources.js'), /resolution=ignore-duplicates/, 'Bulk source import must not overwrite an existing source.');
assertFile('tests/sw-smoke.js');
assert.doesNotMatch(app + data + index, /SUPABASE_SERVICE_ROLE_KEY|CRON_SECRET/, 'Server secrets must never appear in public frontend files.');

for (const file of ['app.js', 'data.js', 'api/news.js', 'api/cron/collect.js', 'api/cron/social-collect.js', 'api/cron/status.js', 'api/social/sources.js', 'api/_lib/news.js', 'api/_lib/social.js', 'sw.js', 'scripts/preflight.js', 'scripts/verify-connection.js']) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
}

console.log(`TDTU HUB static project audit: PASS (${idMatches.length} unique HTML IDs, ${jsIds.size} JS ID references).`);
