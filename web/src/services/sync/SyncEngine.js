// Cross-device sync for the progress document.
//
// Local-first: the ProgressRepository keeps saving to the browser as before; this engine
// mirrors the whole document to the server.
//  - pull: if the server has a newer version and this device has no unsynced changes,
//          take the server copy as-is (so deletions such as removed bookmarks propagate);
//          if both changed, merge with repo.importProgress(…, { mode: 'merge' }).
//  - push: debounced after local changes; PUT with the version it was based on. A 409
//          means another device wrote first → merge the server copy, then retry.

const META_KEY = 'sda.sync.v1';
const canon = (doc) => (doc ? JSON.stringify({ ...doc, updatedAt: 0 }) : null);

export class SyncEngine {
  constructor({ repo, fetchFn = (...a) => globalThis.fetch(...a), storage = globalThis.localStorage, apiBase = '', win = globalThis.window, debounceMs = 8000, maxWaitMs = 30000 }) {
    Object.assign(this, { repo, fetchFn, storage, apiBase, win, debounceMs, maxWaitMs });
    this.meta = this.loadMeta();
    this.state = { status: this.meta.username ? 'idle' : 'signed-out', username: this.meta.username || null, lastSyncedAt: this.meta.lastSyncedAt || null, error: null };
    this.listeners = new Set();
    this.applying = false;
    this.timer = null;
    this.firstDirtyAt = null;
    this.running = null;
  }

  // ---- persistence of sync metadata --------------------------------------------
  loadMeta() {
    try {
      return JSON.parse(this.storage?.getItem(META_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }
  saveMeta() {
    try {
      this.storage?.setItem(META_KEY, JSON.stringify(this.meta));
    } catch { /* ignore */ }
  }

  // ---- observable state ------------------------------------------------------------
  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }
  getState() {
    return this.state;
  }
  set(patch) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  // ---- lifecycle --------------------------------------------------------------------
  start() {
    if (this.started) return this;
    this.started = true;
    this.unsub = this.repo.subscribe(() => {
      if (!this.applying && this.state.username) this.schedulePush();
    });
    const onFocus = () => this.state.username && this.sync();
    const onVisible = () => this.win?.document?.visibilityState === 'visible' && onFocus();
    const onHide = () => this.state.username && this.dirty() && this.push({ keepalive: true }).catch(() => {});
    this.win?.addEventListener('focus', onFocus);
    this.win?.addEventListener('online', onFocus);
    this.win?.document?.addEventListener('visibilitychange', onVisible);
    this.win?.addEventListener('pagehide', onHide);
    this.cleanup = () => {
      this.win?.removeEventListener('focus', onFocus);
      this.win?.removeEventListener('online', onFocus);
      this.win?.document?.removeEventListener('visibilitychange', onVisible);
      this.win?.removeEventListener('pagehide', onHide);
    };
    if (this.state.username) this.checkSession().then((ok) => ok && this.sync());
    return this;
  }
  stop() {
    this.unsub?.();
    this.cleanup?.();
    clearTimeout(this.timer);
    this.started = false;
  }

  // ---- HTTP ------------------------------------------------------------------------
  async api(method, path, body, extra = {}) {
    const res = await this.fetchFn(`${this.apiBase}/api${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      ...extra,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
  signedOut() {
    this.meta = {};
    this.saveMeta();
    this.set({ status: 'signed-out', username: null, error: null });
  }

  async checkSession() {
    try {
      const { status, data } = await this.api('GET', '/me');
      if (status === 401) {
        this.signedOut();
        return false;
      }
      if (status === 200) this.set({ username: data.username });
      return status === 200;
    } catch {
      this.set({ status: 'offline' });
      return false;
    }
  }

  // ---- account ---------------------------------------------------------------------
  async authenticate(kind, username, password) {
    this.set({ error: null });
    let res;
    try {
      res = await this.api('POST', kind === 'register' ? '/register' : '/login', { username, password });
    } catch {
      this.set({ error: 'Cannot reach the sync server. Check your connection.' });
      return false;
    }
    if (res.status !== 200 && res.status !== 201) {
      this.set({ error: res.data.error || 'Something went wrong.' });
      return false;
    }
    // New sign-in on this device: the local progress is merged into the account on first sync.
    this.meta = { username: res.data.username, version: 0, snapshot: null, lastSyncedAt: null };
    this.saveMeta();
    this.set({ username: res.data.username, status: 'idle' });
    await this.sync();
    return true;
  }
  register(u, p) {
    return this.authenticate('register', u, p);
  }
  login(u, p) {
    return this.authenticate('login', u, p);
  }
  async logout() {
    try {
      if (this.dirty()) await this.push();
      await this.api('POST', '/logout');
    } catch { /* still sign out locally */ }
    this.signedOut();
  }

  // ---- sync ---------------------------------------------------------------------------
  dirty() {
    return canon(this.repo.getSnapshot()) !== this.meta.snapshot;
  }
  applyRemote(doc, mode) {
    this.applying = true;
    try {
      this.repo.importProgress(doc, { mode });
    } finally {
      this.applying = false;
    }
  }
  schedulePush() {
    const now = Date.now();
    if (!this.firstDirtyAt) this.firstDirtyAt = now;
    clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(this.debounceMs, this.firstDirtyAt + this.maxWaitMs - now));
    this.timer = setTimeout(() => this.sync(), wait);
    // Show that local changes are waiting, instead of a stale "Synced just now".
    if (this.state.status === 'idle') this.set({ status: 'pending' });
  }

  /** Pull then push. Concurrent calls share one run. */
  sync() {
    if (!this.state.username) return Promise.resolve();
    if (this.running) return this.running;
    this.running = (async () => {
      this.set({ status: 'syncing' });
      try {
        await this.pull();
        await this.push();
        this.firstDirtyAt = null;
        this.meta.lastSyncedAt = Date.now();
        this.saveMeta();
        this.set({ status: 'idle', lastSyncedAt: this.meta.lastSyncedAt, error: null });
      } catch (e) {
        if (e?.code === 401) this.signedOut();
        else this.set({ status: e?.code === 'offline' ? 'offline' : 'error', error: e?.code === 'offline' ? null : e?.message || 'Sync failed.' });
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  async request(method, path, body, extra) {
    let res;
    try {
      res = await this.api(method, path, body, extra);
    } catch {
      throw Object.assign(new Error('offline'), { code: 'offline' });
    }
    if (res.status === 401) throw Object.assign(new Error('Signed out'), { code: 401 });
    return res;
  }

  async pull() {
    const { status, data } = await this.request('GET', '/progress');
    if (status !== 200) throw new Error(data.error || `Pull failed (${status})`);
    if (!data.doc || data.version <= (this.meta.version || 0)) return;
    this.integrate(data.doc, data.version);
  }

  /** Bring a newer server copy into the local document. */
  integrate(remoteDoc, remoteVersion) {
    const localUnsynced = this.meta.snapshot !== null && this.dirty();
    const firstSync = this.meta.snapshot === null;
    if (firstSync || localUnsynced) {
      // Both sides may hold changes: merge (keeps the most advanced status, max study time, newest notes…).
      this.applyRemote(remoteDoc, 'merge');
      this.meta.snapshot = canon(remoteDoc); // local now differs from the server → will be pushed
    } else {
      // Nothing new here: take the server copy exactly, so deletions propagate too.
      this.applyRemote(remoteDoc, 'replace');
      this.meta.snapshot = canon(this.repo.getSnapshot());
    }
    this.meta.version = remoteVersion;
    this.saveMeta();
  }

  async push({ keepalive = false } = {}, attempt = 0) {
    if (!this.dirty()) return;
    const doc = this.repo.getSnapshot();
    const { status, data } = await this.request('PUT', '/progress', { doc, baseVersion: this.meta.version || 0 }, keepalive ? { keepalive: true } : {});
    if (status === 200) {
      this.meta.version = data.version;
      this.meta.snapshot = canon(doc);
      this.saveMeta();
      return;
    }
    if (status === 409 && attempt < 3) {
      // Another device wrote first: merge its copy, then try again on top of its version.
      this.applyRemote(data.doc || {}, 'merge');
      this.meta.version = data.version;
      this.meta.snapshot = canon(data.doc);
      this.saveMeta();
      return this.push({ keepalive }, attempt + 1);
    }
    throw new Error(data.error || `Push failed (${status})`);
  }
}
