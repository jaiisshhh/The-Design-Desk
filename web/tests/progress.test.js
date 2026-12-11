import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ProgressRepository } from '../src/services/progress/ProgressRepository.js';
import { LocalStorageAdapter, MemoryAdapter, PROGRESS_KEY } from '../src/services/progress/LocalStorageAdapter.js';
import { normalizeProgress, createEmptyProgress, dayKey } from '../src/services/progress/schema.js';
import { StudyTimer } from '../src/services/progress/StudyTimer.js';

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

describe('ProgressRepository', () => {
  let t;
  let repo;
  beforeEach(() => {
    t = new Date(2026, 11, 11, 10, 0, 0).getTime();
    repo = new ProgressRepository(new MemoryAdapter(), { now: () => t });
  });

  it('marks lessons complete and incomplete with stable ids', () => {
    repo.recordVisit('cap-theorem');
    expect(repo.getLessonProgress('cap-theorem').status).toBe('in-progress');
    repo.markLessonComplete('cap-theorem');
    expect(repo.getLessonProgress('cap-theorem').status).toBe('completed');
    expect(repo.getLessonProgress('cap-theorem').completedAt).toBe(t);
    repo.markLessonIncomplete('cap-theorem');
    expect(repo.getLessonProgress('cap-theorem').status).toBe('in-progress');
    expect(repo.getProgress().lastVisited.itemId).toBe('cap-theorem');
  });

  it('produces a new snapshot object on every change (for useSyncExternalStore)', () => {
    const a = repo.getSnapshot();
    repo.saveBookmark('dns');
    expect(repo.getSnapshot()).not.toBe(a);
    expect(repo.getBookmarks().map((b) => b.id)).toEqual(['dns']);
    repo.toggleBookmark('dns');
    expect(repo.getBookmarks()).toEqual([]);
  });

  it('accumulates study time per lesson, per day, and joins adjacent sessions', () => {
    repo.addStudyTime('dns', 5, t);
    repo.addStudyTime('dns', 5, t + 5000);
    repo.addStudyTime('cdn', 10, t + 20000);
    const p = repo.getProgress();
    expect(p.lessons.dns.studySeconds).toBe(10);
    expect(p.daily[dayKey(t)]).toBe(20);
    expect(p.sessions).toHaveLength(2);
    expect(p.sessions[0].seconds).toBe(10);
    const s = repo.getStudyStatistics();
    expect(s.todaySeconds).toBe(20);
    expect(s.totalSeconds).toBe(20);
    expect(s.streakDays).toBe(1);
  });

  it('keeps reading position separate from completion', () => {
    repo.saveReadingPosition('dns', { anchor: 'disadvantages-dns', ratio: 0.8 });
    const l = repo.getLessonProgress('dns');
    expect(l.readingPosition.anchor).toBe('disadvantages-dns');
    expect(l.status).toBe('not-started');
  });

  it('saves and clears notes', () => {
    repo.saveNotes('dns', 'TTL matters');
    expect(repo.getNotes('dns')).toBe('TTL matters');
    repo.saveNotes('dns', '   ');
    expect(repo.getNotes('dns')).toBe('');
  });

  it('exports and imports (replace and merge)', () => {
    repo.markLessonComplete('dns');
    repo.addStudyTime('dns', 30, t);
    const exported = JSON.parse(JSON.stringify(repo.exportProgress()));
    const other = new ProgressRepository(new MemoryAdapter(), { now: () => t });
    other.recordVisit('cdn');
    other.addStudyTime('dns', 50, t);
    other.importProgress(exported, { mode: 'merge' });
    expect(other.getLessonProgress('dns').status).toBe('completed');
    expect(other.getLessonProgress('dns').studySeconds).toBe(50); // max, not sum
    expect(other.getLessonProgress('cdn').status).toBe('in-progress');
    other.importProgress(exported, { mode: 'replace' });
    expect(other.getLessonProgress('cdn').status).toBe('not-started');
  });

  it('tracks interview practice', () => {
    repo.markAttempted('sd-pastebin');
    repo.updateInterview('sd-pastebin', { notes: 'use base62' });
    repo.addPracticeTime('sd-pastebin', 120);
    const iv = repo.getInterview('sd-pastebin');
    expect(iv.attempts).toBe(1);
    expect(iv.notes).toBe('use base62');
    expect(iv.practiceSeconds).toBe(120);
    expect(repo.getLessonProgress('sd-pastebin').studySeconds).toBe(120);
  });
});

describe('schema normalization', () => {
  it('repairs malformed fields instead of crashing', () => {
    const doc = normalizeProgress({ version: 1, lessons: { a: { status: 'weird', studySeconds: -5 }, b: 'nope' }, sessions: 'x', daily: { '2026-01-01': 'bad' }, bookmarks: [1, 2] });
    expect(doc.lessons.a.status).toBe('not-started');
    expect(doc.lessons.a.studySeconds).toBe(0);
    expect(doc.lessons.b).toBeUndefined();
    expect(doc.sessions).toEqual([]);
    expect(doc.daily).toEqual({});
    expect(doc.bookmarks).toEqual({});
  });

  it('migrates a v0 document', () => {
    const doc = normalizeProgress({ completed: ['dns'], bookmarks: ['cdn'] });
    expect(doc.version).toBe(1);
    expect(doc.lessons.dns.status).toBe('completed');
    expect(doc.bookmarks.cdn).toBeTruthy();
  });

  it('remaps renamed ids via aliases', () => {
    const doc = normalizeProgress({ version: 1, lessons: { 'old-dns': { status: 'completed' } } }, { aliases: { 'old-dns': 'dns' } });
    expect(doc.lessons.dns.status).toBe('completed');
    expect(doc.lessons['old-dns']).toBeUndefined();
  });
});

describe('LocalStorageAdapter', () => {
  it('quarantines corrupt JSON and starts fresh', () => {
    const storage = new FakeStorage();
    storage.setItem(PROGRESS_KEY, '{not json');
    const adapter = new LocalStorageAdapter({ storage, win: null });
    const doc = adapter.load();
    expect(doc).toEqual({ ...createEmptyProgress(doc.createdAt), createdAt: doc.createdAt, updatedAt: doc.updatedAt });
    expect(adapter.recovered).toMatch(/corrupt/);
    expect(storage.getItem(adapter.recovered)).toBe('{not json');
  });

  it('round-trips a document', () => {
    const storage = new FakeStorage();
    const repo = new ProgressRepository(new LocalStorageAdapter({ storage, win: null }));
    repo.markLessonComplete('dns');
    const again = new ProgressRepository(new LocalStorageAdapter({ storage, win: null }));
    expect(again.getLessonProgress('dns').status).toBe('completed');
  });
});

describe('StudyTimer', () => {
  function setup({ visible = true, otherLease = null } = {}) {
    let now = 1_000_000;
    const storage = new FakeStorage();
    if (otherLease) storage.setItem('sda.timer.lease', JSON.stringify(otherLease(now)));
    const doc = { visibilityState: visible ? 'visible' : 'hidden', addEventListener() {}, removeEventListener() {} };
    const flushed = [];
    const timer = new StudyTimer({ itemId: 'dns', onFlush: (id, s) => flushed.push([id, s]), storage, doc, win: null, now: () => now, inactivityMs: 60_000, tickMs: 1000 });
    const advance = (sec) => {
      for (let i = 0; i < sec; i++) {
        now += 1000;
        timer.tick();
      }
    };
    return { timer, doc, flushed, advance, storage, setNow: (v) => (now = v), getNow: () => now };
  }

  it('counts active visible time and flushes in batches', () => {
    const { timer, flushed, advance } = setup();
    timer.tick();
    advance(12);
    expect(timer.getState().running).toBe(true);
    expect(flushed.reduce((a, [, s]) => a + s, 0)).toBeGreaterThanOrEqual(10);
    timer.flush(true);
    expect(flushed.reduce((a, [, s]) => a + s, 0)).toBe(12);
  });

  it('pauses when the tab is hidden', () => {
    const { timer, doc, advance } = setup();
    timer.tick();
    advance(3);
    doc.visibilityState = 'hidden';
    advance(10);
    expect(timer.getState().reason).toBe('hidden');
    expect(timer.getState().sessionSeconds).toBe(3);
  });

  it('pauses after inactivity', () => {
    const { timer, advance } = setup();
    timer.tick();
    advance(70);
    expect(timer.getState().reason).toBe('idle');
    expect(timer.getState().sessionSeconds).toBeLessThanOrEqual(61);
  });

  it('does not count while another tab holds the lease', () => {
    const { timer, advance } = setup({ otherLease: (now) => ({ tabId: 'other', expires: now + 60_000 }) });
    timer.tick();
    advance(5);
    expect(timer.getState().reason).toBe('other-tab');
    expect(timer.getState().sessionSeconds).toBe(0);
  });

  it('supports manual pause/resume', () => {
    const { timer, advance } = setup();
    timer.tick();
    advance(2);
    timer.pause();
    advance(5);
    expect(timer.getState().sessionSeconds).toBe(2);
    timer.resume();
    advance(3);
    expect(timer.getState().sessionSeconds).toBe(5);
  });

  it('ignores large clock jumps (sleep)', () => {
    const { timer, advance, setNow, getNow } = setup();
    timer.tick();
    advance(2);
    setNow(getNow() + 30_000);
    timer.tick();
    expect(timer.getState().sessionSeconds).toBeLessThanOrEqual(5);
  });
});
