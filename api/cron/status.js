'use strict';

const { timingSafeEqual } = require('node:crypto');
const { getCrawlerMonitoring } = require('../_lib/news');

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const match = String(req.headers.authorization || '').match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return false;
  const supplied = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(secret, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!authorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized.' });
  try {
    const requested = Number.parseInt(req.query?.limit, 10);
    const limit = Number.isFinite(requested) ? Math.max(1, Math.min(50, requested)) : 20;
    const data = await getCrawlerMonitoring(limit);
    return res.status(200).json({ ok: true, ...data, generatedAt: new Date().toISOString() });
  } catch (error) {
    console.error('[cron/status]', error);
    return res.status(503).json({ ok: false, error: 'Crawler monitoring is temporarily unavailable.' });
  }
};
