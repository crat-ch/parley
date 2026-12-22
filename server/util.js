import crypto from 'node:crypto';

export const randomId = (bytes = 12) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const NAME_RE = /^[a-z0-9][a-z0-9_.-]{0,47}$/;

export function cleanName(raw) {
  const name = String(raw || '').trim().toLowerCase();
  if (!NAME_RE.test(name)) {
    throw new HttpError(400, 'Name must be 1-48 chars: lowercase letters, digits, "-", "_" or ".", starting with a letter or digit');
  }
  return name;
}

export function cleanText(raw, max, field = 'text', { required = true } = {}) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (required && !s) throw new HttpError(400, `${field} is required`);
  if (s.length > max) throw new HttpError(400, `${field} is too long (max ${max})`);
  return s;
}

// Tiny fixed-window rate limiter kept in memory (single process).
export function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const t = Date.now();
    let e = hits.get(key);
    if (!e || e.reset < t) {
      e = { count: 0, reset: t + windowMs };
      hits.set(key, e);
    }
    e.count += 1;
    if (e.count > max) throw new HttpError(429, 'Too many requests, slow down');
  };
}

// Wraps async route handlers so thrown errors reach the error middleware.
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
