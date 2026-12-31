'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const schema = read('supabase/schema.sql');
const news = read('api/_lib/news.js');
const cron = read('api/cron/collect.js');

function functionBlock(name) {
  const start = schema.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `Missing SQL function ${name}.`);
  const next = schema.indexOf('create or replace function public.', start + 1);
  return schema.slice(start, next < 0 ? schema.length : next);
}

const batchFunction = functionBlock('tdtu_news_commit_crawl_batch');
for (const arg of [
  'p_lock_token uuid', 'p_news_rows jsonb', 'p_failed_rows jsonb',
  'p_successful_urls text[]', 'p_article_cursors jsonb', 'p_candidate_cursors jsonb',
  'p_sitemap_cursor_url text', 'p_listing_cursor_url text', 'p_group_cursor_url text'
]) assert.ok(batchFunction.includes(arg), `Atomic SQL function is missing argument ${arg}.`);
for (const key of [
  'p_lock_token', 'p_news_rows', 'p_failed_rows', 'p_successful_urls',
  'p_article_cursors', 'p_candidate_cursors', 'p_sitemap_cursor_url', 'p_listing_cursor_url', 'p_group_cursor_url'
]) assert.match(news, new RegExp(`${key}:`), `JavaScript atomic payload is missing ${key}.`);

const retryFunction = functionBlock('tdtu_news_retry_enqueue');
for (const field of ['url text', 'source_group text', 'error text', 'retryable boolean', 'max_attempts integer']) {
  assert.ok(retryFunction.includes(field), `Retry queue SQL parser is missing ${field}.`);
}
assert.match(retryFunction, /status = case[\s\S]*'dead'/, 'Retry SQL must move permanent or exhausted errors to dead-letter state.');
assert.match(retryFunction, /power\(2,/, 'Retry SQL must apply exponential backoff.');

const stateReader = news.match(/select', '([^']+)'\);[\s\S]{0,300}?tdtu_news_crawler_state/);
assert.ok(schema.includes('candidate_cursors jsonb'), 'Crawler state schema must include candidate cursors.');
assert.ok(schema.includes('listing_cursor_url text'), 'Crawler state schema must include the rotating listing cursor.');
assert.match(batchFunction, /listing_cursor_url = nullif\(p_listing_cursor_url, ''\)/, 'Atomic commit must persist the listing cursor.');
assert.ok(schema.includes('lock_expires_at timestamptz'), 'Crawler state schema must include a distributed lease.');
assert.ok(schema.includes('field_provenance jsonb'), 'News table must store field provenance.');
assert.ok(schema.includes('content_hash text') && schema.includes('md5(jsonb_build_object('), 'Merged news must carry a content fingerprint derived from persisted values.');
assert.ok(schema.includes('source_failure_count integer not null default 0'), 'Run history must store source-level failures.');
assert.match(schema, /provider in \('gemini', 'groq', 'rules'\)/, 'Fresh-install schema must allow Groq analysis records.');
const groqMigration = read('supabase/migrations/20261231_groq_ai_provider.sql');
assert.match(groqMigration, /drop constraint if exists tdtu_activity_intelligence_provider_check/i);
assert.match(groqMigration, /provider in \('gemini', 'groq', 'rules'\)/, 'Existing installations must be migrated to accept Groq provider records.');
const reanalysisMigration = read('supabase/migrations/20261231_activity_reanalysis.sql');
assert.match(reanalysisMigration, /tdtu_invalidate_activity_intelligence_on_news_update/i, 'Edited Facebook posts must invalidate stale AI review.');
assert.match(schema, /tdtu_news_invalidate_activity_intelligence/i, 'Fresh installs must include the AI review invalidation trigger.');
assert.match(cron, /commitCrawlBatch\(batch, lockToken\)/, 'Cron must use the atomic SQL batch instead of separate writes.');
assert.match(cron, /acquireCrawlerLock\(lockToken/, 'Cron must acquire the distributed lock before crawling.');
assert.match(cron, /releaseCrawlerLock\(lockToken\)/, 'Cron must release the lock in finally.');

console.log('TDTU HUB SQL/API contract smoke: PASS (atomic commit, retry queue, cursors, provenance, monitoring).');
