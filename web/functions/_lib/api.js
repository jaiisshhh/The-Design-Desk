// Sync API logic, independent of Cloudflare's request plumbing so it can be unit-tested.
// Storage: a D1 database (`env.DB`). Crypto: Web Crypto (`crypto.subtle`), available in
// Workers and in Node 20+.

const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100_000; // the maximum Cloudflare Workers supports
const MAX_DOC_BYTES = 1_500_000;
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_FAILURES = 10;
export const COOKIE = 'sda_session';

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const randomB64 = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));

async function pbkdf2(password, saltB64, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return b64(bits);
}
async function sha256(text) {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

function sessionCookie(token, maxAgeSec, secure) {
  return `${COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}
function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  const m = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}
const isSecure = (request) => new URL(request.url).protocol === 'https:';

function validateCredentials(body) {
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return { error: 'Username must be 3–32 characters: letters, digits, . _ -' };
  if (password.length < 8 || password.length > 200) return { error: 'Password must be at least 8 characters.' };
  return { username, password };
}

async function createSession(env, request, userId, now) {
  const token = randomB64(32).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), userId, now, now + SESSION_DAYS * 86_400_000)
    .run();
  return sessionCookie(token, SESSION_DAYS * 86_400, isSecure(request));
}

export async function currentUser(env, request, now = Date.now()) {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  return env.DB.prepare('SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
    .bind(await sha256(token), now)
    .first();
}

async function rateLimited(env, key, now) {
  const row = await env.DB.prepare('SELECT count, window_start FROM login_attempts WHERE key = ?').bind(key).first();
  return Boolean(row && now - row.window_start < LOGIN_WINDOW_MS && row.count >= LOGIN_MAX_FAILURES);
}
async function recordFailure(env, key, now) {
  const row = await env.DB.prepare('SELECT count, window_start FROM login_attempts WHERE key = ?').bind(key).first();
  if (!row || now - row.window_start >= LOGIN_WINDOW_MS)
    await env.DB.prepare('INSERT OR REPLACE INTO login_attempts (key, count, window_start) VALUES (?, 1, ?)').bind(key, now).run();
  else await env.DB.prepare('UPDATE login_attempts SET count = count + 1 WHERE key = ?').bind(key).run();
}

// ---- handlers -----------------------------------------------------------------

export async function register(env, request, now = Date.now()) {
  if (env.ALLOW_SIGNUP === 'false') return json({ error: 'Sign-ups are closed.' }, 403);
  const v = validateCredentials(await request.json().catch(() => null));
  if (v.error) return json({ error: v.error }, 400);
  const exists = await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(v.username).first();
  if (exists) return json({ error: 'That username is taken.' }, 409);
  const salt = randomB64(16);
  const hash = await pbkdf2(v.password, salt, PBKDF2_ITERATIONS);
  const res = await env.DB.prepare('INSERT INTO users (username, pass_hash, salt, iterations, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(v.username, hash, salt, PBKDF2_ITERATIONS, now, now)
    .run();
  const userId = res.meta.last_row_id;
  return json({ username: v.username }, 201, { 'set-cookie': await createSession(env, request, userId, now) });
}

export async function login(env, request, now = Date.now()) {
  const v = validateCredentials(await request.json().catch(() => null));
  if (v.error) return json({ error: 'Invalid username or password.' }, 401);
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const key = `${ip}|${v.username.toLowerCase()}`;
  if (await rateLimited(env, key, now)) return json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429, { 'retry-after': '900' });
  const user = await env.DB.prepare('SELECT id, username, pass_hash, salt, iterations FROM users WHERE username = ?').bind(v.username).first();
  // Hash even when the user does not exist so timing does not reveal valid usernames.
  const hash = await pbkdf2(v.password, user?.salt || 'AAAAAAAAAAAAAAAAAAAAAA==', user?.iterations || PBKDF2_ITERATIONS);
  if (!user || !safeEqual(hash, user.pass_hash)) {
    await recordFailure(env, key, now);
    return json({ error: 'Invalid username or password.' }, 401);
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run();
  await env.DB.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(now, user.id).run();
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(user.id, now).run();
  return json({ username: user.username }, 200, { 'set-cookie': await createSession(env, request, user.id, now) });
}

export async function logout(env, request) {
  const token = readCookie(request, COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0, isSecure(request)) });
}

export async function me(env, request) {
  const user = await currentUser(env, request);
  return user ? json({ username: user.username }) : json({ error: 'Not signed in.' }, 401);
}

export async function getProgress(env, request) {
  const user = await currentUser(env, request);
  if (!user) return json({ error: 'Not signed in.' }, 401);
  const row = await env.DB.prepare('SELECT doc, version, updated_at FROM progress WHERE user_id = ?').bind(user.id).first();
  if (!row) return json({ doc: null, version: 0, updatedAt: null });
  return json({ doc: JSON.parse(row.doc), version: row.version, updatedAt: row.updated_at });
}

/** PUT { doc, baseVersion }. Succeeds only if baseVersion matches the stored version (optimistic concurrency). */
export async function putProgress(env, request, now = Date.now()) {
  const user = await currentUser(env, request);
  if (!user) return json({ error: 'Not signed in.' }, 401);
  const text = await request.text();
  if (text.length > MAX_DOC_BYTES) return json({ error: 'Progress document too large.' }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Invalid JSON.' }, 400);
  }
  const { doc, baseVersion } = body || {};
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Number.isInteger(baseVersion)) return json({ error: 'Expected { doc, baseVersion }.' }, 400);
  const docText = JSON.stringify(doc);
  const res =
    baseVersion === 0
      ? await env.DB.prepare('INSERT INTO progress (user_id, doc, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING').bind(user.id, docText, now).run()
      : await env.DB.prepare('UPDATE progress SET doc = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?').bind(docText, now, user.id, baseVersion).run();
  if (!res.meta.changes) {
    const row = await env.DB.prepare('SELECT doc, version, updated_at FROM progress WHERE user_id = ?').bind(user.id).first();
    return json({ error: 'Version conflict.', doc: row ? JSON.parse(row.doc) : null, version: row?.version || 0, updatedAt: row?.updated_at || null }, 409);
  }
  return json({ version: baseVersion + 1, updatedAt: now });
}

/** Router used by functions/api/[[path]].js */
export async function handle(env, request) {
  const { pathname } = new URL(request.url);
  const route = `${request.method} ${pathname.replace(/\/+$/, '')}`;
  try {
    switch (route) {
      case 'POST /api/register':
        return await register(env, request);
      case 'POST /api/login':
        return await login(env, request);
      case 'POST /api/logout':
        return await logout(env, request);
      case 'GET /api/me':
        return await me(env, request);
      case 'GET /api/progress':
        return await getProgress(env, request);
      case 'PUT /api/progress':
        return await putProgress(env, request);
      default:
        return json({ error: 'Not found.' }, 404);
    }
  } catch (e) {
    console.error(e);
    return json({ error: 'Server error.' }, 500);
  }
}
