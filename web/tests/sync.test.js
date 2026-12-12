import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../functions/_lib/api.js';
import { SyncEngine } from '../src/services/sync/SyncEngine.js';
import { ProgressRepository } from '../src/services/progress/ProgressRepository.js';
import { MemoryAdapter } from '../src/services/progress/LocalStorageAdapter.js';

/** Minimal Cloudflare D1 API on top of node:sqlite. */
function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  return {
    prepare(sql) {
      let args = [];
      const stmt = db.prepare(sql);
      const api = {
        bind: (...a) => ((args = a), api),
        first: async () => stmt.get(...args) ?? null,
        all: async () => ({ results: stmt.all(...args) }),
        run: async () => {
          const r = stmt.run(...args);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        },
      };
      return api;
    },
  };
}

class FakeStorage {
  constructor() {
    this.m = new Map();
  }
  getItem(k) {
    return this.m.has(k) ? this.m.get(k) : null;
  }
  setItem(k, v) {
    this.m.set(k, String(v));
  }
  removeItem(k) {
    this.m.delete(k);
  }
}

/** A "device": its own repository, storage and cookie jar, talking to the shared API. */
function device(env) {
  let cookie = '';
  const fetchFn = async (url, init = {}) => {
    const req = new Request(`http://localhost${url}`, { ...init, headers: { ...(init.headers || {}), cookie } });
    const res = await handle(env, req);
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res;
  };
  const repo = new ProgressRepository(new MemoryAdapter());
  const engine = new SyncEngine({ repo, fetchFn, storage: new FakeStorage(), win: null, debounceMs: 0 });
  return { repo, engine, raw: (path, init) => fetchFn(`/api${path}`, init) };
}

const post = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('sync API', () => {
  let env;
  beforeEach(() => {
    env = { DB: makeD1() };
  });

  it('registers, logs in, rejects bad passwords and duplicate usernames', async () => {
    const d = device(env);
    expect((await d.raw('/register', post({ username: 'asha', password: 'correct horse' }))).status).toBe(201);
    expect((await d.raw('/me')).status).toBe(200);
    expect((await device(env).raw('/register', post({ username: 'ASHA', password: 'whatever12' }))).status).toBe(409);
    expect((await device(env).raw('/login', post({ username: 'asha', password: 'wrong password' }))).status).toBe(401);
    expect((await device(env).raw('/login', post({ username: 'asha', password: 'correct horse' }))).status).toBe(200);
    expect((await device(env).raw('/register', post({ username: 'x', password: 'short' }))).status).toBe(400);
  });

  it('stores only a salted hash, never the password', async () => {
    await device(env).raw('/register', post({ username: 'ravi', password: 'my secret pw' }));
    const row = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind('ravi').first();
    expect(JSON.stringify(row)).not.toContain('my secret pw');
    expect(row.pass_hash).toHaveLength(44);
    expect(row.salt).toBeTruthy();
  });

  it('rate-limits repeated failed logins', async () => {
    await device(env).raw('/register', post({ username: 'mira', password: 'right password' }));
    const d = device(env);
    for (let i = 0; i < 10; i++) await d.raw('/login', post({ username: 'mira', password: 'wrong guess!' }));
    expect((await d.raw('/login', post({ username: 'mira', password: 'right password' }))).status).toBe(429);
  });

  it('keeps users apart and enforces versions', async () => {
    const a = device(env);
    const b = device(env);
    await a.raw('/register', post({ username: 'user-a', password: 'password-a' }));
    await b.raw('/register', post({ username: 'user-b', password: 'password-b' }));
    const put = (d, doc, baseVersion) => d.raw('/progress', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc, baseVersion }) });
    expect((await put(a, { secret: 'a' }, 0)).status).toBe(200);
    expect((await (await b.raw('/progress')).json()).doc).toBeNull();
    expect((await put(a, { secret: 'a2' }, 0)).status).toBe(409); // stale base version
    expect((await put(a, { secret: 'a2' }, 1)).status).toBe(200);
    expect((await device(env).raw('/progress')).status).toBe(401);
  });

  it('logout invalidates the session', async () => {
    const a = device(env);
    await a.raw('/register', post({ username: 'leaver', password: 'password!' }));
    await a.raw('/logout', { method: 'POST' });
    expect((await a.raw('/me')).status).toBe(401);
  });
});

describe('sync engine (two devices)', () => {
  let env;
  beforeEach(() => {
    env = { DB: makeD1() };
  });

  it('merges existing local progress into the account on first sign-in, then syncs both ways', async () => {
    const laptop = device(env);
    const phone = device(env);
    laptop.repo.markLessonComplete('dns');
    phone.repo.markLessonComplete('cdn');
    expect(await laptop.engine.register('student', 'password123')).toBe(true);
    expect(await phone.engine.login('student', 'password123')).toBe(true);
    // phone merged laptop's work and pushed its own
    expect(phone.repo.getLessonProgress('dns').status).toBe('completed');
    await laptop.engine.sync();
    expect(laptop.repo.getLessonProgress('cdn').status).toBe('completed');
  });

  it('reports local changes as pending until they are pushed', async () => {
    const laptop = device(env);
    expect(await laptop.engine.register('pending-user', 'password123')).toBe(true);
    laptop.engine.debounceMs = 60_000; // keep the scheduled push from firing during the test
    laptop.engine.start();
    expect(laptop.engine.state.status).toBe('idle');
    laptop.repo.markLessonComplete('dns');
    expect(laptop.engine.state.status).toBe('pending');
    await laptop.engine.sync();
    expect(laptop.engine.state.status).toBe('idle');
    laptop.engine.stop?.();
    clearTimeout(laptop.engine.timer);
  });

  it('propagates deletions when the other device has no unsynced changes', async () => {
    const a = device(env);
    const b = device(env);
    a.repo.saveBookmark('sharding');
    await a.engine.register('deleter', 'password123');
    await b.engine.login('deleter', 'password123');
    expect(b.repo.getBookmarks().map((x) => x.id)).toContain('sharding');
    b.repo.removeBookmark('sharding');
    await b.engine.sync();
    await a.engine.sync();
    expect(a.repo.getBookmarks()).toEqual([]);
  });

  it('resolves concurrent edits on two devices without losing either', async () => {
    const a = device(env);
    const b = device(env);
    await a.engine.register('both', 'password123');
    await b.engine.login('both', 'password123');
    a.repo.markLessonComplete('cap-theorem');
    b.repo.saveNotes('sharding', 'hot keys!');
    await a.engine.sync();
    await b.engine.sync(); // gets a conflict-free newer version and merges its own note
    await a.engine.sync();
    for (const d of [a, b]) {
      expect(d.repo.getLessonProgress('cap-theorem').status).toBe('completed');
      expect(d.repo.getNotes('sharding')).toBe('hot keys!');
    }
  });

  it('reports bad credentials and stays signed out', async () => {
    const d = device(env);
    expect(await d.engine.login('nobody', 'password123')).toBe(false);
    expect(d.engine.getState().status).toBe('signed-out');
    expect(d.engine.getState().error).toMatch(/Invalid/);
  });

  it('goes offline gracefully and keeps local progress', async () => {
    const d = device(env);
    await d.engine.register('traveller', 'password123');
    d.engine.fetchFn = async () => {
      throw new TypeError('network down');
    };
    d.repo.markLessonComplete('udp');
    await d.engine.sync();
    expect(d.engine.getState().status).toBe('offline');
    expect(d.repo.getLessonProgress('udp').status).toBe('completed');
  });
});

describe('cross-site check', async () => {
  const { isCrossSite } = await import('../functions/api/[[path]].js');
  const req = (h) => new Request('http://internal/api/login', { method: 'POST', headers: { host: 'site.pages.dev', ...h } });
  it('allows same-site requests even if the internal scheme differs', () => {
    expect(isCrossSite(req({ origin: 'https://site.pages.dev' }))).toBe(false);
    expect(isCrossSite(req({ 'sec-fetch-site': 'same-origin', origin: 'https://site.pages.dev' }))).toBe(false);
    expect(isCrossSite(req({}))).toBe(false);
  });
  it('refuses other sites', () => {
    expect(isCrossSite(req({ origin: 'https://evil.example' }))).toBe(true);
    expect(isCrossSite(req({ 'sec-fetch-site': 'cross-site' }))).toBe(true);
  });
});
