'use strict';

const { isAdminSessionRequest, isSameOriginRequest } = require('../_lib/admin-auth');
const runSocialCollector = require('../cron/social-collect');

function internalResponse() {
  return {
    statusCode: 200,
    headers: Object.create(null),
    body: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ ok: false, error: 'Cross-origin admin request rejected.' });
  if (!isAdminSessionRequest(req)) return res.status(401).json({ ok: false, error: 'Admin session hết hạn hoặc chưa đăng nhập.' });

  const cronSecret = String(process.env.CRON_SECRET || '');
  if (cronSecret.length < 32) return res.status(503).json({ ok: false, error: 'Chưa cấu hình CRON_SECRET hợp lệ trên Vercel.' });

  const internal = internalResponse();
  try {
    await runSocialCollector({
      method: 'POST',
      headers: { authorization: `Bearer ${cronSecret}` }
    }, internal);
    return res.status(internal.statusCode).json({
      ...(internal.body && typeof internal.body === 'object' ? internal.body : { ok: false, error: 'Collector không trả kết quả hợp lệ.' }),
      trigger: 'admin_manual'
    });
  } catch (error) {
    console.error('[api/social/collect-now]', String(error?.message || error).slice(0, 300));
    return res.status(500).json({ ok: false, error: 'Không thể chạy Facebook collector. Kiểm tra Vercel Function Logs.' });
  }
};
