import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'tingting_session';

function timingSafeEqualString(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function deriveSigningKey(config) {
  return crypto
    .createHmac('sha256', config.sessionSecret || 'tingting-session-signing-v1')
    .update(String(config.adminPassword || ''), 'utf8')
    .digest();
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(request, url) {
  const proto = String(request.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (proto === 'https') return true;
  return url ? url.protocol === 'https:' : false;
}

export function createSessionToken(config) {
  const ttl = Math.max(60, Number(config.sessionTtlSeconds) || 604800);
  const payload = {
    v: 1,
    exp: Math.floor(Date.now() / 1000) + ttl,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', deriveSigningKey(config))
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function verifySessionToken(token, config) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', deriveSigningKey(config))
    .update(payloadB64, 'utf8')
    .digest('base64url');

  if (!timingSafeEqualString(sigB64, expectedSig)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number') return false;
    return payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

export function buildSessionCookie(token, request, url, config) {
  const ttl = Math.max(60, Number(config.sessionTtlSeconds) || 604800);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${ttl}`,
  ];
  if (isHttpsRequest(request, url)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(request, url) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (isHttpsRequest(request, url)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function extractWebhookApiKey(request, url) {
  const headerKey = request.headers.get('x-api-key');
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }

  const authHeader = request.headers.get('authorization');
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }

  const queryKey = url.searchParams.get('api_key');
  if (typeof queryKey === 'string' && queryKey.trim()) {
    return queryKey.trim();
  }

  return '';
}

export function verifyWebhookAuth(request, url, config) {
  if (!config.apiKey) {
    if (config.allowUnauthenticated) {
      return { ok: true };
    }
    return {
      ok: false,
      status: 503,
      error: 'Server API_KEY is not configured. Set API_KEY in environment.',
    };
  }

  const provided = extractWebhookApiKey(request, url);
  if (!provided) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized: missing webhook API key (use X-Api-Key, Authorization: Bearer, or ?api_key=).',
    };
  }

  if (!timingSafeEqualString(provided, config.apiKey)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized: invalid webhook API key.',
    };
  }

  return { ok: true };
}

export function verifyAdminPassword(password, config) {
  if (!config.adminPassword) {
    if (config.allowUnauthenticated) return { ok: true };
    return {
      ok: false,
      status: 503,
      error: 'Server ADMIN_PASSWORD is not configured. Set ADMIN_PASSWORD in environment.',
    };
  }
  if (typeof password !== 'string' || !password.trim()) {
    return { ok: false, status: 401, error: 'Vui lòng nhập mật khẩu quản trị.' };
  }
  if (!timingSafeEqualString(password.trim(), config.adminPassword)) {
    return { ok: false, status: 401, error: 'Mật khẩu quản trị không đúng.' };
  }
  return { ok: true };
}

export function verifyAdminAuth(request, config) {
  if (!config.adminPassword) {
    if (config.allowUnauthenticated) {
      return { ok: true };
    }
    return {
      ok: false,
      status: 503,
      error: 'Server ADMIN_PASSWORD is not configured. Set ADMIN_PASSWORD in environment.',
    };
  }

  // 1. Signed HttpOnly session cookie (WebUI)
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const sessionToken = cookies[SESSION_COOKIE_NAME];
  if (sessionToken && verifySessionToken(sessionToken, config)) {
    return { ok: true, mode: 'cookie' };
  }

  // 2. X-Admin-Password header (optional CLI/script automation)
  const headerPass = request.headers.get('x-admin-password');
  if (typeof headerPass === 'string' && headerPass.trim()) {
    if (timingSafeEqualString(headerPass.trim(), config.adminPassword)) {
      return { ok: true, mode: 'header' };
    }
    return { ok: false, status: 401, error: 'Unauthorized: invalid admin password.' };
  }

  // 3. Authorization: Bearer <ADMIN_PASSWORD>
  const authHeader = request.headers.get('authorization');
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1].trim()) {
      if (timingSafeEqualString(match[1].trim(), config.adminPassword)) {
        return { ok: true, mode: 'bearer' };
      }
      return { ok: false, status: 401, error: 'Unauthorized: invalid admin credentials.' };
    }
  }

  return {
    ok: false,
    status: 401,
    error: 'Unauthorized: please sign in at /web with ADMIN_PASSWORD.',
  };
}
