'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const schema = read('supabase/schema.sql');
const migration = read('supabase/migrations/20261231_activity_reanalysis.sql');
const api = read('api/social/intelligence.js');
const newsApi = read('api/news.js');

for (const sql of [schema, migration]) {
  assert.match(sql, /create or replace function public\.tdtu_invalidate_activity_intelligence_on_news_update\(\)/i);
  assert.match(sql, /old\.source_kind = 'facebook_page'/i);
  assert.match(sql, /new\.description is distinct from old\.description/i);
  assert.match(sql, /delete from public\.tdtu_activity_intelligence where news_id = new\.id/i);
  assert.match(sql, /new\.url is distinct from old\.url/i);
  assert.match(sql, /after update of source_kind, title, description, category, source, source_url, url/i);
  assert.match(sql, /revoke all on function public\.tdtu_invalidate_activity_intelligence_on_news_update\(\) from public, anon, authenticated/i);
}

assert.match(api, /reviewed_at: status === 'pending' \? null : new Date\(\)\.toISOString\(\)/);
assert.match(api, /updated_at: new Date\(\)\.toISOString\(\)/);
assert.match(newsApi, /setTimeout\(\(\) => controller\.abort\(\), 7500\)/, 'Public API must leave time for response serialization below the 10s function limit.');

console.log('TDTU HUB data integrity tests: PASS (re-analysis invalidation, review timestamps, public API deadline).');
