#!/usr/bin/env node
// Minimal Supabase-compatible Auth + PostgREST vault backend for RYZ Authenticator.
// Used when no hosted backend is available. Stores only password hashes, hashed
// session tokens, and the client-side-encrypted vault blob on this machine.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { URL } from 'node:url';

const HOST = process.env.RYZ_SYNC_HOST || '127.0.0.1';
const PORT = Number(process.env.RYZ_SYNC_PORT || 8787);
const API_KEY =
  process.env.RYZ_SYNC_API_KEY ||
  'sb_publishable_HTcdfNiC5XebegjcrYMPcg_XTP-iCg2';
const DATA_DIR =
  process.env.RYZ_SYNC_DATA_DIR ||
  (process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'RYZ Auth Sync')
    : path.join(os.homedir(), '.local', 'share', 'ryz-auth-sync'));
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_PASSWORD_LENGTH = 512;
const ALLOWED_HOSTS = new Set(
  (process.env.RYZ_SYNC_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
);
const ACCESS_TTL_SECONDS = 3600;
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_SESSIONS_PER_USER = 10;

fs.mkdirSync(DATA_DIR, { recursive: true });

function emptyStore() {
  return { version: 1, users: [], sessions: [], vaults: [] };
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function pruneExpiredSessions() {
  const now = nowSeconds();
  const before = store.sessions.length;
  store.sessions = store.sessions.filter(
    (session) =>
      Number(session.expires_at) > now ||
      Number(session.refresh_expires_at) > now
  );
  return before !== store.sessions.length;
}

function loadStore() {
  let raw;
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return emptyStore();
    throw error;
  }
  try {
    const parsed = JSON.parse(raw);
    const now = nowSeconds();
    const sessions = (Array.isArray(parsed.sessions) ? parsed.sessions : []).map((session) =>
      Number(session.refresh_expires_at)
        ? session
        : { ...session, refresh_expires_at: now + REFRESH_TTL_SECONDS }
    );
    return {
      version: 1,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions,
      vaults: Array.isArray(parsed.vaults) ? parsed.vaults : [],
    };
  } catch (error) {
    // Never overwrite a corrupt store with an empty one. Preserve the file for recovery.
    const backup = `${DATA_FILE}.corrupt-${Date.now()}`;
    try {
      fs.renameSync(DATA_FILE, backup);
    } catch {}
    throw new Error(`Sync data file is corrupt (${error.message}). Preserved as ${backup}. Refusing to start.`);
  }
}

let store = loadStore();
pruneExpiredSessions();

function saveStore() {
  pruneExpiredSessions();
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function sendEmpty(res, status = 204) {
  res.writeHead(status, { 'Cache-Control': 'no-store' });
  res.end();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ---- Rate limiting (per-process, sliding window) ----
const rateBuckets = new Map();

function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const existing = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (existing.length >= max) {
    rateBuckets.set(key, existing);
    return true;
  }
  existing.push(now);
  rateBuckets.set(key, existing);
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, timestamps] of rateBuckets) {
      if (!timestamps.some((ts) => now - ts < windowMs)) rateBuckets.delete(bucketKey);
    }
  }
  return false;
}

// ---- Async scrypt password hashing ----
function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

async function createUser(email, password, username) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scryptAsync(password, Buffer.from(salt, 'hex'));
  const user = {
    id: crypto.randomUUID(),
    email: email.toLowerCase(),
    username,
    salt,
    password_hash: hash.toString('hex'),
    created_at: new Date().toISOString(),
  };
  store.users.push(user);
  return user;
}

async function verifyPassword(user, password) {
  const candidate = await scryptAsync(password, Buffer.from(user.salt, 'hex'));
  const expected = Buffer.from(user.password_hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function issueSession(user) {
  const now = nowSeconds();
  const accessToken = crypto.randomBytes(32).toString('base64url');
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  // Cap sessions per user so the store cannot grow without bound.
  const userSessions = store.sessions
    .filter((s) => s.user_id === user.id)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  while (userSessions.length >= MAX_SESSIONS_PER_USER) {
    const oldest = userSessions.shift();
    store.sessions = store.sessions.filter((s) => s !== oldest);
  }
  store.sessions.push({
    user_id: user.id,
    access_hash: hashToken(accessToken),
    refresh_hash: hashToken(refreshToken),
    expires_at: now + ACCESS_TTL_SECONDS,
    refresh_expires_at: now + REFRESH_TTL_SECONDS,
    created_at: new Date().toISOString(),
  });
  saveStore();
  return { accessToken, refreshToken };
}

function authResponse(user, session) {
  return {
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
    token_type: 'bearer',
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token_expires_in: REFRESH_TTL_SECONDS,
    user: {
      id: user.id,
      email: user.email,
      user_metadata: { username: user.username },
    },
  };
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

function authenticate(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const session = store.sessions.find((item) => item.access_hash === hashToken(token));
  if (!session) return null;
  if (Number(session.expires_at) <= nowSeconds()) return null;
  const user = store.users.find((item) => item.id === session.user_id);
  return user ? { user, session } : null;
}

function requireApiKey(req, res) {
  if ((req.headers.apikey || '') !== API_KEY) {
    sendJson(res, 401, { error_description: 'Invalid API key' });
    return false;
  }
  return true;
}

function validEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function validUsername(username) {
  return typeof username === 'string' && /^[a-zA-Z0-9_.-]{3,32}$/.test(username.trim());
}

function parseEqFilter(params, name) {
  const raw = params.get(name) || '';
  return raw.startsWith('eq.') ? raw.slice(3) : null;
}

function publicVault(row) {
  return {
    encrypted_blob: row.encrypted_blob,
    version: row.version,
    updated_at: row.updated_at,
  };
}

function sanitizeStoredVault(row) {
  return {
    user_id: row.user_id,
    encrypted_blob: row.encrypted_blob,
    version: row.version,
    updated_at: row.updated_at,
  };
}

function clientIp(req) {
  return req.socket?.remoteAddress || 'unknown';
}

async function handleAuth(req, res, url) {
  if (!requireApiKey(req, res)) return;

  if (req.method === 'GET' && url.pathname === '/auth/v1/health') {
    sendJson(res, 200, { name: 'ryz-local-sync', version: '1.0.0' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/auth/v1/settings') {
    sendJson(res, 200, { external: { email: true } });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/auth/v1/signup') {
    if (rateLimited(`signup:${clientIp(req)}`, 10, 60_000)) {
      sendJson(res, 429, { error_description: 'Too many requests. Please wait and try again.' });
      return;
    }
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const username = String(body.data?.username || '').trim();
    if (
      !validEmail(email) ||
      password.length < 8 ||
      password.length > MAX_PASSWORD_LENGTH ||
      !validUsername(username)
    ) {
      sendJson(res, 400, {
        error_description: `Invalid email, username, or password (password must be 8-${MAX_PASSWORD_LENGTH} characters).`,
      });
      return;
    }
    if (store.users.some((user) => user.email === email)) {
      sendJson(res, 422, { error_description: 'User already registered' });
      return;
    }
    const user = await createUser(email, password, username);
    const session = issueSession(user);
    sendJson(res, 200, authResponse(user, session));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/auth/v1/token') {
    const grantType = url.searchParams.get('grant_type');
    const body = await readJson(req);

    if (grantType === 'password') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (password.length > MAX_PASSWORD_LENGTH) {
        sendJson(res, 400, { error_description: 'Invalid login credentials' });
        return;
      }
      if (
        rateLimited(`login-ip:${clientIp(req)}`, 30, 60_000) ||
        rateLimited(`login:${clientIp(req)}:${email}`, 8, 60_000)
      ) {
        sendJson(res, 429, { error_description: 'Too many attempts. Please wait and try again.' });
        return;
      }
      const user = store.users.find((item) => item.email === email);
      if (!user || !(await verifyPassword(user, password))) {
        sendJson(res, 400, { error_description: 'Invalid login credentials' });
        return;
      }
      const session = issueSession(user);
      sendJson(res, 200, authResponse(user, session));
      return;
    }

    if (grantType === 'refresh_token') {
      if (rateLimited(`refresh:${clientIp(req)}`, 60, 60_000)) {
        sendJson(res, 429, { error_description: 'Too many requests. Please wait and try again.' });
        return;
      }
      const refreshToken = String(body.refresh_token || '');
      const sessionIndex = store.sessions.findIndex(
        (item) => item.refresh_hash === hashToken(refreshToken)
      );
      if (sessionIndex < 0) {
        sendJson(res, 400, { error_description: 'Invalid Refresh Token' });
        return;
      }
      const oldSession = store.sessions[sessionIndex];
      if (!Number(oldSession.refresh_expires_at) || Number(oldSession.refresh_expires_at) <= nowSeconds()) {
        store.sessions.splice(sessionIndex, 1);
        saveStore();
        sendJson(res, 400, { error_description: 'Invalid Refresh Token' });
        return;
      }
      const user = store.users.find((item) => item.id === oldSession.user_id);
      if (!user) {
        store.sessions.splice(sessionIndex, 1);
        saveStore();
        sendJson(res, 400, { error_description: 'Invalid Refresh Token' });
        return;
      }
      store.sessions.splice(sessionIndex, 1);
      const session = issueSession(user);
      sendJson(res, 200, authResponse(user, session));
      return;
    }

    sendJson(res, 400, { error_description: 'Unsupported grant type' });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/auth/v1/logout') {
    const auth = authenticate(req);
    if (!auth) {
      sendEmpty(res, 204);
      return;
    }
    // Revoke every session for this user, not just the current access token.
    store.sessions = store.sessions.filter((item) => item.user_id !== auth.user.id);
    saveStore();
    sendEmpty(res, 204);
    return;
  }

  if (
    (req.method === 'PUT' || req.method === 'PATCH') &&
    url.pathname === '/auth/v1/user'
  ) {
    const auth = authenticate(req);
    if (!auth) {
      sendJson(res, 401, { error_description: 'JWT expired or invalid' });
      return;
    }
    const body = await readJson(req);
    const password = String(body.password || '');
    if (password.length < 8 || password.length > MAX_PASSWORD_LENGTH) {
      sendJson(res, 400, {
        error_description: `Password must be 8-${MAX_PASSWORD_LENGTH} characters.`,
      });
      return;
    }
    if (rateLimited(`change-password:${auth.user.id}`, 10, 60_000)) {
      sendJson(res, 429, { error_description: 'Too many attempts. Please wait and try again.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await scryptAsync(password, Buffer.from(salt, 'hex'));
    const index = store.users.findIndex((user) => user.id === auth.user.id);
    if (index < 0) {
      sendJson(res, 404, { error_description: 'User not found' });
      return;
    }
    store.users[index] = {
      ...store.users[index],
      salt,
      password_hash: hash.toString('hex'),
    };
    saveStore();
    sendJson(res, 200, {
      id: store.users[index].id,
      email: store.users[index].email,
      user_metadata: { username: store.users[index].username },
    });
    return;
  }

  if (req.method === 'DELETE' && url.pathname === '/auth/v1/user') {
    const auth = authenticate(req);
    if (!auth) {
      sendJson(res, 401, { error_description: 'JWT expired or invalid' });
      return;
    }
    store.users = store.users.filter((user) => user.id !== auth.user.id);
    store.sessions = store.sessions.filter((session) => session.user_id !== auth.user.id);
    store.vaults = store.vaults.filter((vault) => vault.user_id !== auth.user.id);
    saveStore();
    sendEmpty(res, 204);
    return;
  }

  sendJson(res, 404, { error_description: 'Not found' });
}

async function handleRest(req, res, url) {
  if (!requireApiKey(req, res)) return;
  if (url.pathname !== '/rest/v1/vaults') {
    sendJson(res, 404, { message: 'Not found' });
    return;
  }

  const auth = authenticate(req);
  if (!auth) {
    sendJson(res, 401, { message: 'JWT expired or invalid' });
    return;
  }

  if (req.method === 'GET') {
    const requestedUserId = parseEqFilter(url.searchParams, 'user_id');
    if (requestedUserId && requestedUserId !== auth.user.id) {
      sendJson(res, 200, []);
      return;
    }
    const row = store.vaults.find((item) => item.user_id === auth.user.id);
    sendJson(res, 200, row ? [publicVault(row)] : []);
    return;
  }

  if (req.method === 'POST') {
    const body = await readJson(req);
    if (body.user_id && body.user_id !== auth.user.id) {
      sendJson(res, 403, { message: 'new row violates row-level security policy' });
      return;
    }
    if (typeof body.encrypted_blob !== 'string' || body.encrypted_blob.length === 0) {
      sendJson(res, 400, { message: 'encrypted_blob is required' });
      return;
    }
    if (store.vaults.some((item) => item.user_id === auth.user.id)) {
      sendJson(res, 409, { message: 'duplicate key value violates unique constraint' });
      return;
    }
    const row = sanitizeStoredVault({
      user_id: auth.user.id,
      encrypted_blob: body.encrypted_blob,
      version: 1,
      updated_at: new Date().toISOString(),
    });
    store.vaults.push(row);
    saveStore();
    sendJson(res, 201, [publicVault(row)]);
    return;
  }

  if (req.method === 'PATCH') {
    const requestedUserId = parseEqFilter(url.searchParams, 'user_id');
    const versionRaw = parseEqFilter(url.searchParams, 'version') || '';
    const requestedVersion = /^\d+$/.test(versionRaw) ? Number(versionRaw) : null;
    if (requestedUserId !== auth.user.id) {
      sendJson(res, 200, []);
      return;
    }
    const body = await readJson(req);
    if (typeof body.encrypted_blob !== 'string' || body.encrypted_blob.length === 0) {
      sendJson(res, 400, { message: 'encrypted_blob is required' });
      return;
    }
    const row = store.vaults.find((item) => item.user_id === auth.user.id);
    if (!row || requestedVersion === null || row.version !== requestedVersion) {
      sendJson(res, 200, []);
      return;
    }
    row.encrypted_blob = body.encrypted_blob;
    // The server owns the version counter; a client cannot lower or reset it.
    row.version = requestedVersion + 1;
    row.updated_at = new Date().toISOString();
    saveStore();
    sendJson(res, 200, [publicVault(row)]);
    return;
  }

  if (req.method === 'DELETE') {
    const requestedUserId = parseEqFilter(url.searchParams, 'user_id');
    if (requestedUserId !== auth.user.id) {
      sendEmpty(res, 204);
      return;
    }
    store.vaults = store.vaults.filter((item) => item.user_id !== auth.user.id);
    saveStore();
    sendEmpty(res, 204);
    return;
  }

  sendJson(res, 405, { message: 'Method not allowed' });
}

function isAllowedHost(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  const hostname = raw.startsWith('[') ? raw.slice(0, raw.indexOf(']') + 1) : raw.split(':')[0];
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    ALLOWED_HOSTS.has(raw) ||
    ALLOWED_HOSTS.has(hostname)
  );
}

const server = http.createServer(async (req, res) => {
  try {
    // Reject non-loopback Host headers (DNS rebinding) and any browser cross-origin request.
    if (!isAllowedHost(req.headers.host) || req.headers.origin) {
      sendJson(res, 403, { error_description: 'Forbidden' });
      return;
    }

    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

    if (req.method === 'OPTIONS') {
      // No CORS: this API is consumed only by the Rust client, never a browser page.
      sendEmpty(res, 204);
      return;
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      if (!requireApiKey(req, res)) return;
      sendJson(res, 200, { service: 'ryz-local-sync', status: 'ok' });
      return;
    }

    if (url.pathname.startsWith('/auth/v1/')) {
      await handleAuth(req, res, url);
      return;
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      await handleRest(req, res, url);
      return;
    }

    sendJson(res, 404, { message: 'Not found' });
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500) {
      console.error('Sync server request failed:', error?.message || error);
    }
    if (!res.headersSent) {
      sendJson(res, status, { error_description: error?.message || 'Internal server error' });
    } else {
      res.end();
    }
  }
});

try {
  server.listen(PORT, HOST, () => {
    console.log(`RYZ local sync server listening on http://${HOST}:${PORT}`);
    console.log(`Data file: ${DATA_FILE}`);
  });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(2), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
