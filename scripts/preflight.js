'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const packageJson = JSON.parse(read('package.json'));
const manifest = JSON.parse(read('manifest.webmanifest'));
const sources = JSON.parse(read('news-sources.json'));
const vercel = JSON.parse(read('vercel.json'));

function loadDotEnv(file = path.join(root, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '').trim();
    process.env[match[1]] = value;
  }
}
loadDotEnv();
const requiredFiles = [
  'index.html', 'app.js', 'data.js', 'styles.css', 'api/news.js',
  'api/cron/collect.js', 'api/cron/social-collect.js', 'api/cron/analyze-activities.js', 'api/cron/status.js', 'api/social/sources.js', 'api/social/intelligence.js', 'api/admin/session.js', 'api/social/collect-now.js', 'api/_lib/admin-auth.js', 'api/_lib/news.js', 'api/_lib/social.js', 'api/_lib/activity-intelligence.js', 'api/_lib/activity-analysis-service.js', 'supabase/migrations/20261231_activity_intelligence.sql',
  'supabase/schema.sql', 'supabase/migrations/20261231_groq_ai_provider.sql', 'supabase/migrations/20261231_activity_reanalysis.sql', '.github/workflows/news-collector.yml', '.github/workflows/ci.yml',
  'scripts/verify-connection.js'
];
const failures = [];
const warnings = [];

if (Number(process.versions.node.split('.')[0]) < 20) failures.push('Node.js 20 trở lên là bắt buộc.');
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(root, file))) failures.push(`Thiếu tệp: ${file}`);
}
if (packageJson.version !== '1.6.6') failures.push('Phiên bản package.json không phải 1.6.6.');
if (!String(manifest.name || '').includes('TDTU HUB') || !Array.isArray(manifest.icons) || !manifest.icons.length) {
  failures.push('PWA manifest không hợp lệ hoặc thiếu icon.');
} else {
  for (const icon of manifest.icons) {
    if (!icon?.src || !fs.existsSync(path.join(root, icon.src.replace(/^\//, '')))) {
      failures.push(`PWA manifest tham chiếu icon không tồn tại: ${icon?.src || '(trống)'}.`);
    }
  }
}
if (!/^https:\/\/tdtu\.edu\.vn\/?$/i.test(sources.baseUrl || '')) {
  failures.push('Nguồn mặc định không phải HTTPS tdtu.edu.vn.');
}
if (!vercel.crons?.some(item => item.path === '/api/cron/collect')) failures.push('Thiếu Vercel Cron /api/cron/collect.');
if (!vercel.crons?.some(item => item.path === '/api/cron/social-collect')) failures.push('Thiếu Vercel Cron /api/cron/social-collect.');
if (!vercel.crons?.some(item => item.path === '/api/cron/analyze-activities')) failures.push('Thiếu Vercel Cron /api/cron/analyze-activities.');
if (!read('.gitignore').split(/\r?\n/).includes('.env*')) failures.push('.gitignore phải loại trừ các tệp .env*.');
if (/SUPABASE_SERVICE_ROLE_KEY|CRON_SECRET/.test(read('app.js') + read('data.js') + read('index.html'))) {
  failures.push('Phát hiện tên biến bí mật trong frontend công khai.');
}

const env = process.env;
const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CRON_SECRET']
  .filter(name => !String(env[name] || '').trim());
if (missing.length) warnings.push(`Chưa kết nối secrets: ${missing.join(', ')}.`);
if (env.SUPABASE_URL) {
  try {
    const url = new URL(env.SUPABASE_URL);
    if (url.protocol !== 'https:' || url.username || url.password) failures.push('SUPABASE_URL phải là HTTPS và không chứa user/password.');
  } catch (_) { failures.push('SUPABASE_URL không phải URL hợp lệ.'); }
}
if (env.CRON_SECRET && env.CRON_SECRET.length < 32) failures.push('CRON_SECRET phải có ít nhất 32 ký tự.');
if (env.TDTU_HUB_ADMIN_TOKEN && env.TDTU_HUB_ADMIN_TOKEN.length < 32) failures.push('TDTU_HUB_ADMIN_TOKEN phải có ít nhất 32 ký tự.');
if (env.META_GRAPH_API_VERSION && !/^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION)) failures.push('META_GRAPH_API_VERSION phải có dạng vXX.X, ví dụ phiên bản còn được Meta hỗ trợ.');
if (!env.TDTU_HUB_ADMIN_TOKEN) warnings.push('Chưa có TDTU_HUB_ADMIN_TOKEN: đăng nhập quản trị sẽ không hoạt động.');
if (!env.META_GRAPH_ACCESS_TOKEN || !env.META_GRAPH_API_VERSION) warnings.push('Chưa cấu hình Meta Graph API: Fanpage được lưu nhưng chưa tự thu thập. Group luôn ở chế độ thủ công.');
const aiProvider = String(env.AI_PROVIDER || 'auto').trim().toLowerCase();
if (!['auto', 'groq', 'gemini'].includes(aiProvider)) failures.push('AI_PROVIDER chỉ nhận auto, groq hoặc gemini.');
const groqReady = Boolean(env.GROQ_API_KEY && env.GROQ_MODEL);
const geminiReady = Boolean(env.GEMINI_API_KEY && env.GEMINI_MODEL);
if (!groqReady && !geminiReady) warnings.push('Chưa cấu hình Groq hoặc Gemini đầy đủ: hệ thống sẽ dùng bộ quy tắc dự phòng.');
if ((env.GROQ_API_KEY && !env.GROQ_MODEL) || (!env.GROQ_API_KEY && env.GROQ_MODEL)) warnings.push('Cấu hình Groq chưa đủ cặp GROQ_API_KEY và GROQ_MODEL.');
if ((env.GEMINI_API_KEY && !env.GEMINI_MODEL) || (!env.GEMINI_API_KEY && env.GEMINI_MODEL)) warnings.push('Cấu hình Gemini chưa đủ cặp GEMINI_API_KEY và GEMINI_MODEL.');
if (env.TDTU_NEWS_BASE_URL) {
  try {
    const url = new URL(env.TDTU_NEWS_BASE_URL);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (url.protocol !== 'https:' || !(host === 'tdtu.edu.vn' || host.endsWith('.tdtu.edu.vn')) || url.username || url.password || url.port) {
      failures.push('TDTU_NEWS_BASE_URL phải là HTTPS trên domain tdtu.edu.vn.');
    }
  } catch (_) { failures.push('TDTU_NEWS_BASE_URL không phải URL hợp lệ.'); }
}
if (env.TDTU_HUB_URL) {
  try {
    const url = new URL(env.TDTU_HUB_URL);
    if (url.protocol !== 'https:' || url.username || url.password) failures.push('TDTU_HUB_URL phải là HTTPS.');
  } catch (_) { failures.push('TDTU_HUB_URL không phải URL hợp lệ.'); }
}

if (failures.length) {
  console.error('\nTDTU HUB preflight: FAILED');
  failures.forEach(item => console.error(`- ${item}`));
  process.exitCode = 1;
} else {
  console.log(`TDTU HUB preflight: PASS (v${packageJson.version}, Node ${process.versions.node}).`);
  console.log('Mã nguồn, cấu hình Vercel, PWA, schema và quy tắc bảo vệ secrets đã qua kiểm tra cục bộ.');
  if (warnings.length) {
    console.log('\nCần kết nối trước khi chạy production:');
    warnings.forEach(item => console.log(`- ${item}`));
    console.log('- Chạy npm run verify:connection sau khi đã điền .env và deploy (nếu cần kiểm tra Vercel).');
  } else {
    console.log('\nĐã tìm thấy các biến môi trường bắt buộc. Chạy npm run verify:connection để kiểm tra dịch vụ thật.');
  }
}
