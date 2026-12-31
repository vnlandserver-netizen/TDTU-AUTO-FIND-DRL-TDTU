'use strict';

const {
  verifyAdminToken,
  isAdminSessionRequest,
  isSameOriginRequest,
  createSessionToken,
  sessionCookie,
  clearSessionCookie,
  SESSION_SECONDS
} = require('../_lib/admin-auth');

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (_) { return {}; }
  }
  return {};
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Vary', 'Cookie');

  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }

  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, authenticated: isAdminSessionRequest(req), sessionSeconds: SESSION_SECONDS });
  }

  if (!isSameOriginRequest(req)) return res.status(403).json({ ok: false, error: 'Cross-origin admin request rejected.' });

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', clearSessionCookie());
    return res.status(200).json({ ok: true, authenticated: false });
  }

  const token = String(readBody(req).token || '');
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ ok: false, error: 'Admin token không hợp lệ hoặc chưa được cấu hình.' });
  }

  try {
    const session = createSessionToken();
    res.setHeader('Set-Cookie', sessionCookie(session));
    return res.status(200).json({ ok: true, authenticated: true, expiresIn: SESSION_SECONDS });
  } catch (error) {
    return res.status(503).json({ ok: false, error: error.message || 'Không thể tạo phiên quản trị.' });
  }
};
