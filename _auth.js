const crypto = require('crypto');
const SECRET = process.env.ICASH_SECRET || 'icash-dev-secret';
const COOKIE_NAME = 'icash_token';

function signToken(payload, ttlSeconds = 24 * 60 * 60) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = { ...payload, exp };
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expect = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  if (sig !== expect) return null;
  let body;
  try {
    body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
  if (!body || typeof body.exp !== 'number') return null;
  if (body.exp < Math.floor(Date.now() / 1000)) return null;
  return body;
}

function parseCookies(req) {
  const cookie = req.headers.cookie || '';
  const map = {};
  cookie.split(';').forEach(kv => {
    const idx = kv.indexOf('=');
    if (idx > -1) {
      const k = kv.slice(0, idx).trim();
      const v = kv.slice(idx + 1).trim();
      map[k] = decodeURIComponent(v);
    }
  });
  return map;
}

function setAuthCookie(res, token) {
  const maxAge = 24 * 60 * 60; // 1 天
  const cookie = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax'
  ].join('; ');
  res.setHeader('Set-Cookie', cookie);
}

function clearAuthCookie(res) {
  const cookie = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax'
  ].join('; ');
  res.setHeader('Set-Cookie', cookie);
}

function readAuth(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  const user = verifyToken(token);
  return user || null;
}

function requireUser(req, res, next) {
  const user = readAuth(req);
  if (!user) return res.status(401).json({ ok: false, error: 'unauthorized' });
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  const user = readAuth(req);
  if (!user || user.role !== 'admin') return res.status(401).json({ ok: false, error: 'admin_required' });
  req.user = user;
  next();
}

module.exports = {
  signToken,
  verifyToken,
  setAuthCookie,
  clearAuthCookie,
  readAuth,
  requireUser,
  requireAdmin,
};