import path from 'node:path';

const env = process.env;

function list(v) {
  return (v || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export const config = {
  production: env.NODE_ENV === 'production',
  port: Number(env.PORT || 8080),
  host: env.HOST || '0.0.0.0',
  publicUrl: (env.PUBLIC_URL || 'http://localhost:8080').replace(/\/$/, ''),
  dataDir: path.resolve(env.DATA_DIR || './data'),
  // Comma-separated list of proxy IPs/subnets Express should trust for X-Forwarded-*.
  trustProxy: env.TRUST_PROXY || 'loopback',
  maxUploadBytes: Number(env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
  sessionDays: Number(env.SESSION_DAYS || 7),
  enrollmentHours: Number(env.ENROLLMENT_HOURS || 72),
  oidc: {
    issuer: env.OIDC_ISSUER || '',
    clientId: env.OIDC_CLIENT_ID || '',
    clientSecret: env.OIDC_CLIENT_SECRET || '',
    scopes: env.OIDC_SCOPES || 'openid email profile groups',
    // If set, only users that carry at least one of these groups may sign in.
    allowedGroups: list(env.OIDC_ALLOWED_GROUPS),
    // Users in these groups can see and manage every room.
    adminGroups: list(env.OIDC_ADMIN_GROUPS),
    groupsClaim: env.OIDC_GROUPS_CLAIM || 'groups',
  },
  // Local password-less login for development only. Refused in production.
  devLogin: env.DEV_LOGIN === '1' && env.NODE_ENV !== 'production',
};

export const oidcConfigured = Boolean(config.oidc.issuer && config.oidc.clientId);
