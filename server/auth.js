// Web login via OpenID Connect (authorization code + PKCE) and server-side sessions.
import express from 'express';
import * as oidc from 'openid-client';
import { db, now } from './db.js';
import { config, oidcConfigured } from './config.js';
import { ah, HttpError, randomId, sha256, safeEqual, rateLimiter } from './util.js';

export const authRouter = express.Router();

const COOKIE = config.publicUrl.startsWith('https://') ? '__Host-parley_session' : 'parley_session';
const FLOW_COOKIE = config.publicUrl.startsWith('https://') ? '__Host-parley_flow' : 'parley_flow';
const secure = config.publicUrl.startsWith('https://');
const loginLimit = rateLimiter({ windowMs: 10 * 60 * 1000, max: 60 });

let oidcConfigPromise = null;
function getOidcConfig() {
  if (!oidcConfigPromise) {
    oidcConfigPromise = oidc
      .discovery(new URL(config.oidc.issuer), config.oidc.clientId, config.oidc.clientSecret || undefined)
      .catch((e) => {
        oidcConfigPromise = null;
        throw e;
      });
  }
  return oidcConfigPromise;
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(res, name, value, { maxAge, sameSite = 'Lax' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', `SameSite=${sameSite}`];
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge / 1000)}`);
  res.append('Set-Cookie', parts.join('; '));
}

function userGroups(claims) {
  const g = claims?.[config.oidc.groupsClaim];
  return Array.isArray(g) ? g.map(String) : typeof g === 'string' ? [g] : [];
}

function upsertUser({ sub, email, name, groups }) {
  const isAdmin = config.oidc.adminGroups.some((g) => groups.includes(g)) ? 1 : 0;
  const existing = db.prepare('SELECT * FROM users WHERE sub = ?').get(sub);
  if (existing) {
    db.prepare('UPDATE users SET email = ?, name = ?, last_login_at = ? WHERE id = ?').run(email, name, now(), existing.id);
    return { ...existing, email, name, is_admin: isAdmin };
  }
  const user = { id: 'u_' + randomId(9), sub, email, name, created_at: now(), last_login_at: now() };
  db.prepare('INSERT INTO users (id, sub, email, name, created_at, last_login_at) VALUES (@id, @sub, @email, @name, @created_at, @last_login_at)').run(user);
  return { ...user, is_admin: isAdmin };
}

function startSession(res, user) {
  const sid = randomId(32);
  const csrf = randomId(24);
  db.prepare('INSERT INTO sessions (id_hash, user_id, csrf, is_admin, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    sha256(sid),
    user.id,
    csrf,
    user.is_admin ? 1 : 0,
    now(),
    now() + config.sessionDays * 86400000,
  );
  setCookie(res, COOKIE, sid, { maxAge: config.sessionDays * 86400000 });
}

/** Attaches req.user / req.session when a valid session cookie is present. */
export function loadSession(req, _res, next) {
  const sid = parseCookies(req)[COOKIE];
  if (sid) {
    const row = db
      .prepare('SELECT s.csrf, s.is_admin, s.expires_at, s.id_hash, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?')
      .get(sha256(sid));
    if (row && row.expires_at > now()) {
      req.session = { idHash: row.id_hash, csrf: row.csrf };
      req.user = { id: row.id, email: row.email, name: row.name, isAdmin: Boolean(row.is_admin) };
    }
  }
  next();
}

/** Requires a session and, for state-changing requests, a matching CSRF header and same-origin request. */
export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Not signed in'));
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    if (origin && origin !== config.publicUrl) return next(new HttpError(403, 'Cross-origin request refused'));
    if (!safeEqual(req.get('x-csrf-token') || '', req.session.csrf)) return next(new HttpError(403, 'CSRF check failed'));
  }
  next();
}

authRouter.get('/auth/config', (_req, res) => {
  res.json({ oidc: oidcConfigured, devLogin: config.devLogin });
});

authRouter.get(
  '/auth/login',
  ah(async (req, res) => {
    loginLimit('login:' + req.ip);
    if (!oidcConfigured) throw new HttpError(503, 'OIDC is not configured on this server yet');
    const cfg = await getOidcConfig();
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(cfg, {
      redirect_uri: `${config.publicUrl}/auth/callback`,
      scope: config.oidc.scopes,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
    });
    setCookie(res, FLOW_COOKIE, JSON.stringify({ verifier, state, nonce }), { maxAge: 10 * 60 * 1000 });
    res.redirect(url.href);
  }),
);

authRouter.get(
  '/auth/callback',
  ah(async (req, res) => {
    loginLimit('login:' + req.ip);
    const flowRaw = parseCookies(req)[FLOW_COOKIE];
    setCookie(res, FLOW_COOKIE, '', { maxAge: 0 });
    if (!flowRaw) throw new HttpError(400, 'Login flow expired, please try again');
    const flow = JSON.parse(flowRaw);
    const cfg = await getOidcConfig();
    const current = new URL(req.originalUrl, config.publicUrl);
    const tokens = await oidc.authorizationCodeGrant(cfg, current, {
      pkceCodeVerifier: flow.verifier,
      expectedState: flow.state,
      expectedNonce: flow.nonce,
    });
    let claims = tokens.claims() || {};
    try {
      const info = await oidc.fetchUserInfo(cfg, tokens.access_token, claims.sub);
      claims = { ...info, ...claims, [config.oidc.groupsClaim]: info[config.oidc.groupsClaim] ?? claims[config.oidc.groupsClaim] };
    } catch {
      /* userinfo is optional */
    }
    const groups = userGroups(claims);
    if (config.oidc.allowedGroups.length && !config.oidc.allowedGroups.some((g) => groups.includes(g)) && !config.oidc.adminGroups.some((g) => groups.includes(g))) {
      throw new HttpError(403, 'Your account is not in a group that may use Parley');
    }
    const user = upsertUser({
      sub: String(claims.sub),
      email: claims.email ? String(claims.email) : null,
      name: String(claims.name || claims.preferred_username || claims.email || claims.sub),
      groups,
    });
    startSession(res, user);
    res.redirect('/');
  }),
);

authRouter.post('/auth/logout', (req, res) => {
  if (req.session) {
    if (!safeEqual(req.get('x-csrf-token') || '', req.session.csrf)) throw new HttpError(403, 'CSRF check failed');
    db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(req.session.idHash);
  }
  setCookie(res, COOKIE, '', { maxAge: 0 });
  res.json({ ok: true });
});

if (config.devLogin) {
  authRouter.post('/auth/dev-login', express.json(), (req, res) => {
    const name = String(req.body?.name || 'dev').slice(0, 40);
    const user = upsertUser({ sub: 'dev:' + name, email: `${name}@localhost`, name, groups: ['admin'] });
    startSession(res, { ...user, is_admin: 0 });
    res.json({ ok: true });
  });
}
