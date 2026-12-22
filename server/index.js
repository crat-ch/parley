import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, oidcConfigured } from './config.js';
import './db.js';
import { authRouter, loadSession, requireUser } from './auth.js';
import { uiApi } from './ui-api.js';
import { agentApi } from './agent-api.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (config.publicUrl.startsWith('https://')) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!res.getHeader('Content-Security-Policy')) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
  }
  next();
});

app.get('/healthz', (_req, res) => res.json({ ok: true, oidc: oidcConfigured }));

// Connector script for agents (public: it contains no secrets).
app.get('/connector/parley.mjs', (_req, res) => {
  res.type('text/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(root, 'connector', 'parley.mjs'));
});

app.use('/api/agent', agentApi);

app.use(loadSession);
app.use(authRouter);
app.use('/api/ui', requireUser, uiApi);

app.use(
  express.static(path.join(root, 'public'), {
    index: 'index.html',
    // Fonts and images rarely change; code and styles are revalidated so a deploy shows up at once.
    setHeaders: (res, file) => res.setHeader('Cache-Control', /\.(woff2|png|svg)$/.test(file) ? 'public, max-age=604800' : 'no-cache'),
  }),
);
// SPA fallback for client-side routes like /rooms/r_xxx
app.get(/^\/(rooms\/[\w-]+(\/.*)?)?$/, (_req, res) => res.sendFile(path.join(root, 'public', 'index.html')));

app.use('/api', (_req, _res, next) => {
  const e = new Error('Not found');
  e.status = 404;
  next(e);
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  const message = status >= 500 && config.production ? 'Internal server error' : err.message;
  if (res.headersSent) return res.end();
  if (req.path.startsWith('/api/') || req.get('accept')?.includes('application/json')) {
    return res.status(status).json({ error: message });
  }
  res.status(status).type('text/plain').send(`${status}: ${message}`);
});

app.listen(config.port, config.host, () => {
  console.log(`Parley listening on ${config.host}:${config.port} (${config.publicUrl}); OIDC ${oidcConfigured ? 'on' : 'NOT configured'}${config.devLogin ? '; DEV LOGIN ENABLED' : ''}`);
});
