// Storage adapter backed by window.localStorage. The repository only depends on
// { load, save, subscribe, clear }, so an ApiAdapter can replace this in Phase 3.
import { createEmptyProgress, normalizeProgress } from './schema.js';

export const PROGRESS_KEY = 'sda.progress.v1';

export class LocalStorageAdapter {
  constructor({ storage = globalThis.localStorage, key = PROGRESS_KEY, aliases = {}, win = globalThis.window } = {}) {
    this.storage = storage;
    this.key = key;
    this.aliases = aliases;
    this.win = win;
    this.lastWritten = null;
    this.recovered = null; // set when malformed data was quarantined
  }

  load() {
    let raw;
    try {
      raw = this.storage?.getItem(this.key);
    } catch {
      return createEmptyProgress();
    }
    if (!raw) return createEmptyProgress();
    try {
      return normalizeProgress(JSON.parse(raw), { aliases: this.aliases });
    } catch {
      // Corrupt JSON: keep a backup so nothing is silently destroyed, then start fresh.
      const backupKey = `${this.key}.corrupt.${Date.now()}`;
      try {
        this.storage.setItem(backupKey, raw);
      } catch { /* storage full: nothing else we can do */ }
      this.recovered = backupKey;
      return createEmptyProgress();
    }
  }

  save(doc) {
    const text = JSON.stringify(doc);
    this.lastWritten = text;
    try {
      this.storage?.setItem(this.key, text);
      return true;
    } catch (e) {
      console.warn('[progress] could not persist progress', e);
      return false;
    }
  }

  /** Notify when another tab changes progress. */
  subscribe(onExternalChange) {
    if (!this.win?.addEventListener) return () => {};
    const handler = (e) => {
      if (e.key !== this.key || e.newValue === this.lastWritten) return;
      try {
        onExternalChange(e.newValue ? normalizeProgress(JSON.parse(e.newValue), { aliases: this.aliases }) : createEmptyProgress());
      } catch { /* ignore malformed cross-tab writes */ }
    };
    this.win.addEventListener('storage', handler);
    return () => this.win.removeEventListener('storage', handler);
  }

  clear() {
    try {
      this.storage?.removeItem(this.key);
    } catch { /* ignore */ }
  }
}

/** In-memory adapter for tests and SSR-less environments. */
export class MemoryAdapter {
  constructor(initial = null) {
    this.doc = initial ? normalizeProgress(initial) : createEmptyProgress();
  }
  load() {
    return this.doc;
  }
  save(doc) {
    this.doc = doc;
    return true;
  }
  subscribe() {
    return () => {};
  }
  clear() {
    this.doc = createEmptyProgress();
  }
}
