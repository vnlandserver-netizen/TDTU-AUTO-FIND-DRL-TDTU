'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');

const COOKIE_NAME = 'tdtu_admin_session';
const SESSION_SECONDS = 8 * 60 * 60;
const CLOCK_SKEW_SECONDS = 60;

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left || ''), 'utf8');
  const b = Buffer.from(String(right || ''), 'utf8');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function verifyAdminToken(supplied, expected = process.env.TDTU_HUB_ADMIN_TOKEN) {
  const secret = String(expected || '');
  const candidate = String(supplied || '');
  return secret.length >= 32 && candidate.length >= 32 && constantTimeEqual(candidate, secret);
}

function parseCookieHeader(header = '') {
  const cookies = Object.create(null);
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const rawValue = part.slice(index + 1).trim();
    if (!name || Object.prototype.hasOwnProperty.call(cookies, name)) continue;
    try { cookies[name] = decodeURIComponent(rawValue); }
    catch (_) { cookies[name] = rawValue; }
  }
  return cookies;
}

function signPayload(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function createSessionToken(secret = process.env.TDTU_HUB_ADMIN_TOKEN, nowMs = Date.now()) {
  const key = String(secret || '');
  if (key.length < 32) throw new Error('TDTU_HUB_ADMIN_TOKEN phải có tối thiểu 32 ký tự.');
  const issuedAt = Math.floor(nowMs / 1000);
  const payload = Buffer.from(JSON.stringify({ v: 1, iat: issuedAt, exp: issuedAt + SESSION_SECONDS })).toString('base64url');
  return `${payload}.${signPayload(payload, key)}`;
}

function verifySessionToken(token, secret = process.env.TDTU_HUB_ADMIN_TOKEN, nowMs = Date.now()) {
  const key = String(secret || '');
  const value = String(token || '');
  if (key.length < 32 || value.length > 1024) return false;
  const parts = value.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const expectedSignature = signPayload(parts[0], key);
  if (!constantTimeEqual(parts[1], expectedSignature)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const now = Math.floor(nowMs / 1000);
    if (payload?.v !== 1 || !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) return false;
    if (payload.iat > now + CLOCK_SKEW_SECONDS || payload.exp <= now) return false;
    if (payload.exp - payload.iat !== SESSION_SECONDS) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function getSessionToken(req) {
  const cookies = parseCookieHeader(req?.headers?.cookie || '');
  return cookies[COOKIE_NAME] || '';
}

function isAdminSessionRequest(req, nowMs = Date.now()) {
  return verifySessionToken(getSessionToken(req), process.env.TDTU_HUB_ADMIN_TOKEN, nowMs);
}

// Kept for compatibility with existing automation and older admin clients.
function isAdminRequest(req) {
  if (isAdminSessionRequest(req)) return true;
  return verifyAdminToken(req?.headers?.['x-tdtu-admin-token']);
}

function isSameOriginRequest(req) {
  const fetchSite = String(req?.headers?.['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') return false;
  const origin = String(req?.headers?.origin || '').trim();
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const forwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
    const requestHost = forwardedHost || String(req?.headers?.host || '').split(',')[0].trim();
    const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (!requestHost || parsed.host.toLowerCase() !== requestHost.toLowerCase()) return false;
    if (forwardedProto && parsed.protocol !== `${forwardedProto}:`) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function sessionCookie(token, maxAge = SESSION_SECONDS) {
  const safeAge = Math.max(0, Math.min(SESSION_SECONDS, Math.floor(Number(maxAge) || 0)));
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${safeAge}`;
}

function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

module.exports = {
  COOKIE_NAME,
  SESSION_SECONDS,
  verifyAdminToken,
  parseCookieHeader,
  createSessionToken,
  verifySessionToken,
  getSessionToken,
  isAdminSessionRequest,
  isAdminRequest,
  isSameOriginRequest,
  sessionCookie,
  clearSessionCookie
};
