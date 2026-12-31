'use strict';

const { timingSafeEqual } = require('node:crypto');
const { runActivityAnalysis } = require('../_lib/activity-analysis-service');

function cronAuthorized(req) {
  const secret = String(process.env.CRON_SECRET || '');
  const match = String(req.headers.authorization || '').match(/^Bearer\s+([^\s]+)$/i);
  if (secret.length < 32 || !match) return false;
  const a = Buffer.from(secret, 'utf8');
  const b = Buffer.from(match[1], 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!cronAuthorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized.' });
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(200).json({ ok: true, configured: false, skipped: 'supabase_not_configured' });
  }
  try {
    const result = await runActivityAnalysis({ limit: 6 });
    return res.status(200).json(result);
  } catch (error) {
    console.error('[cron/analyze-activities]', String(error.message || 'Activity analysis failed').slice(0, 350));
    return res.status(503).json({ ok: false, error: 'Activity analysis failed. Check the Vercel function logs.' });
  }
};
