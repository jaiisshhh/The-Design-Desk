// StudyTimer — measures *active* study time for one item.
// Counts only while: the tab is visible, the learner was active within the
// inactivity window, the learner has not paused, and this tab holds the timer
// lease (so two open tabs never double count). Accumulated time is flushed to
// the repository every few seconds and on pagehide, so refreshes lose ≤ 5 s.

const LEASE_KEY = 'sda.timer.lease';
const LEASE_TTL = 8000;
const FLUSH_EVERY = 5;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll', 'touchstart'];

export class StudyTimer {
  constructor({
    itemId,
    onFlush, // (itemId, seconds) => void
    inactivityMs = 180_000,
    autoStart = true,
    tabId = Math.random().toString(36).slice(2),
    storage = globalThis.localStorage,
    doc = globalThis.document,
    win = globalThis.window,
    now = () => Date.now(),
    tickMs = 1000,
  }) {
    Object.assign(this, { itemId, onFlush, inactivityMs, tabId, storage, doc, win, now, tickMs });
    this.userPaused = !autoStart;
    this.lastActivity = now();
    this.lastTick = now();
    this.pending = 0;
    this.sessionSeconds = 0;
    this.reason = 'paused';
    this.listeners = new Set();
    this.disposers = [];
  }

  // ---- lifecycle ----------------------------------------------------------
  start() {
    const onActivity = () => {
      this.lastActivity = this.now();
    };
    for (const e of ACTIVITY_EVENTS) {
      this.win?.addEventListener(e, onActivity, { passive: true, capture: true });
      this.disposers.push(() => this.win?.removeEventListener(e, onActivity, { capture: true }));
    }
    const onVisibility = () => {
      if (this.doc?.visibilityState === 'visible') this.lastActivity = this.now();
      this.tick();
    };
    this.doc?.addEventListener('visibilitychange', onVisibility);
    this.disposers.push(() => this.doc?.removeEventListener('visibilitychange', onVisibility));
    const onHide = () => this.flush(true);
    this.win?.addEventListener('pagehide', onHide);
    this.disposers.push(() => this.win?.removeEventListener('pagehide', onHide));
    this.lastTick = this.now();
    this.interval = setInterval(() => this.tick(), this.tickMs);
    this.tick();
    return this;
  }

  stop() {
    this.tick();
    this.flush(true);
    clearInterval(this.interval);
    this.disposers.forEach((d) => d());
    this.disposers = [];
    this.releaseLease();
    this.listeners.clear();
  }

  pause() {
    this.tick();
    this.userPaused = true;
    this.flush(true);
    this.emit();
  }
  resume() {
    this.userPaused = false;
    this.lastActivity = this.now();
    this.lastTick = this.now();
    this.tick();
  }
  toggle() {
    if (this.userPaused) this.resume();
    else this.pause();
  }

  // ---- core -----------------------------------------------------------------
  computeReason() {
    if (this.userPaused) return 'paused';
    if (this.doc && this.doc.visibilityState === 'hidden') return 'hidden';
    if (this.now() - this.lastActivity > this.inactivityMs) return 'idle';
    if (!this.acquireLease()) return 'other-tab';
    return 'active';
  }

  tick() {
    const t = this.now();
    const elapsed = (t - this.lastTick) / 1000;
    this.lastTick = t;
    const wasActive = this.reason === 'active';
    this.reason = this.computeReason();
    // Only count the interval if we were active during it, and never more than
    // a few seconds at once (protects against sleep/suspend gaps).
    if (wasActive && this.reason === 'active' && elapsed > 0) {
      const add = Math.min(elapsed, (this.tickMs / 1000) * 3);
      this.pending += add;
      this.sessionSeconds += add;
    }
    if (this.reason !== 'active' && this.reason !== 'other-tab') this.releaseLease();
    if (this.pending >= FLUSH_EVERY) this.flush();
    this.emit();
  }

  flush(force = false) {
    const whole = force ? Math.round(this.pending) : Math.floor(this.pending);
    if (whole > 0) {
      this.onFlush?.(this.itemId, whole);
      this.pending = Math.max(0, this.pending - whole);
    }
  }

  // ---- lease (cross-tab) ----------------------------------------------------
  readLease() {
    try {
      return JSON.parse(this.storage?.getItem(LEASE_KEY) || 'null');
    } catch {
      return null;
    }
  }
  acquireLease() {
    if (!this.storage) return true;
    const lease = this.readLease();
    const t = this.now();
    if (lease && lease.tabId !== this.tabId && lease.expires > t) {
      // Another visible, active tab owns the timer.
      return false;
    }
    try {
      this.storage.setItem(LEASE_KEY, JSON.stringify({ tabId: this.tabId, itemId: this.itemId, expires: t + LEASE_TTL }));
    } catch { /* ignore */ }
    return true;
  }
  releaseLease() {
    const lease = this.readLease();
    if (lease && lease.tabId === this.tabId) {
      try {
        this.storage.removeItem(LEASE_KEY);
      } catch { /* ignore */ }
    }
  }

  // ---- observation ------------------------------------------------------------
  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.getState());
    return () => this.listeners.delete(fn);
  }
  emit() {
    const s = this.getState();
    for (const fn of this.listeners) fn(s);
  }
  getState() {
    return { reason: this.reason, running: this.reason === 'active', userPaused: this.userPaused, sessionSeconds: Math.floor(this.sessionSeconds), pendingSeconds: this.pending };
  }
}
