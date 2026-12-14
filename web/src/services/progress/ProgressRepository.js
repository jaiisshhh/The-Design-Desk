// ProgressRepository — the only way the UI reads or writes learner progress.
// State is immutable: every mutation produces a new document object, which lets
// React subscribe with useSyncExternalStore.
import { createEmptyProgress, normalizeProgress, dayKey, MAX_SESSIONS, PROGRESS_VERSION } from './schema.js';

const SESSION_JOIN_GAP_MS = 90_000;

export class ProgressRepository {
  constructor(adapter, { now = () => Date.now(), aliases = {} } = {}) {
    this.adapter = adapter;
    this.now = now;
    this.aliases = aliases;
    this.state = adapter.load();
    this.listeners = new Set();
    this.unsubscribeAdapter = adapter.subscribe?.((doc) => {
      this.state = doc;
      this.emit();
    });
  }

  // ---- subscription -------------------------------------------------------
  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.state;
  emit() {
    for (const fn of this.listeners) fn(this.state);
  }
  commit(next) {
    this.state = { ...next, updatedAt: this.now() };
    this.adapter.save(this.state);
    this.emit();
    return this.state;
  }

  // ---- reads ------------------------------------------------------------
  getProgress() {
    return this.state;
  }
  getLessonProgress(id) {
    return this.state.lessons[id] || { status: 'not-started', studySeconds: 0, readingPosition: null, check: null };
  }
  getBookmarks() {
    return Object.entries(this.state.bookmarks)
      .map(([id, b]) => ({ id, ...b }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  getNotes(id) {
    return this.state.notes[id]?.text || '';
  }
  getStudyStatistics() {
    const now = this.now();
    const today = dayKey(now);
    const daily = this.state.daily;
    let week = 0;
    for (let i = 0; i < 7; i++) week += daily[dayKey(now - i * 86400000)] || 0;
    const total = Object.values(this.state.lessons).reduce((a, l) => a + (l.studySeconds || 0), 0);
    let streak = 0;
    for (let i = 0; i < 400; i++) {
      const k = dayKey(now - i * 86400000);
      if (daily[k]) streak++;
      else if (i > 0) break;
    }
    return { totalSeconds: total, todaySeconds: daily[today] || 0, weekSeconds: week, streakDays: streak, activeDays: Object.keys(daily).length };
  }

  // ---- lesson progress ---------------------------------------------------
  updateLessonProgress(id, patch) {
    const cur = this.getLessonProgress(id);
    return this.commit({ ...this.state, lessons: { ...this.state.lessons, [id]: { ...cur, ...patch } } });
  }
  recordVisit(id) {
    const now = this.now();
    const cur = this.getLessonProgress(id);
    const status = cur.status === 'not-started' ? 'in-progress' : cur.status;
    return this.commit({
      ...this.state,
      lessons: { ...this.state.lessons, [id]: { ...cur, status, firstVisitedAt: cur.firstVisitedAt || now, lastVisitedAt: now } },
      lastVisited: { itemId: id, at: now },
    });
  }
  markLessonComplete(id) {
    const now = this.now();
    const cur = this.getLessonProgress(id);
    return this.updateLessonProgress(id, { status: 'completed', completedAt: now, firstVisitedAt: cur.firstVisitedAt || now, lastVisitedAt: now });
  }
  markLessonIncomplete(id) {
    const cur = this.getLessonProgress(id);
    return this.updateLessonProgress(id, { status: cur.firstVisitedAt ? 'in-progress' : 'not-started', completedAt: null });
  }
  saveReadingPosition(id, position) {
    const cur = this.getLessonProgress(id);
    const prev = cur.readingPosition;
    if (prev && prev.anchor === position.anchor && Math.abs((prev.ratio || 0) - position.ratio) < 0.01) return this.state;
    return this.updateLessonProgress(id, { readingPosition: { anchor: position.anchor || null, ratio: Math.max(0, Math.min(1, position.ratio || 0)), at: this.now() } });
  }
  saveCheckResult(id, result) {
    return this.updateLessonProgress(id, { check: { ...result, answeredAt: this.now() } });
  }

  // ---- study time ---------------------------------------------------------
  /** Add active study seconds for an item; joins adjacent spans into one session. */
  addStudyTime(id, seconds, at = this.now()) {
    if (!(seconds > 0)) return this.state;
    const s = Math.round(seconds);
    const cur = this.getLessonProgress(id);
    const key = dayKey(at);
    const sessions = this.state.sessions.slice();
    const last = sessions[sessions.length - 1];
    if (last && last.itemId === id && at - last.end <= SESSION_JOIN_GAP_MS + s * 1000) {
      sessions[sessions.length - 1] = { ...last, end: at, seconds: last.seconds + s };
    } else {
      sessions.push({ itemId: id, start: at - s * 1000, end: at, seconds: s });
    }
    return this.commit({
      ...this.state,
      lessons: { ...this.state.lessons, [id]: { ...cur, studySeconds: (cur.studySeconds || 0) + s } },
      daily: { ...this.state.daily, [key]: (this.state.daily[key] || 0) + s },
      sessions: sessions.slice(-MAX_SESSIONS),
    });
  }
  saveStudySession(session) {
    return this.addStudyTime(session.itemId, session.seconds, session.end || this.now());
  }

  // ---- bookmarks, notes, revision -----------------------------------------
  saveBookmark(id, type = 'lesson') {
    if (this.state.bookmarks[id]) return this.state;
    return this.commit({ ...this.state, bookmarks: { ...this.state.bookmarks, [id]: { createdAt: this.now(), type } } });
  }
  removeBookmark(id) {
    const { [id]: _removed, ...rest } = this.state.bookmarks;
    return this.commit({ ...this.state, bookmarks: rest });
  }
  toggleBookmark(id, type) {
    return this.state.bookmarks[id] ? this.removeBookmark(id) : this.saveBookmark(id, type);
  }
  saveNotes(id, text) {
    const notes = { ...this.state.notes };
    if (!text || !text.trim()) delete notes[id];
    else notes[id] = { text, updatedAt: this.now() };
    return this.commit({ ...this.state, notes });
  }
  toggleRevisionTopic(id) {
    const r = { ...this.state.revisionTopics };
    if (r[id]) delete r[id];
    else r[id] = this.now();
    return this.commit({ ...this.state, revisionTopics: r });
  }

  // ---- interview practice -------------------------------------------------
  getInterview(id) {
    return this.state.interview[id] || null;
  }
  updateInterview(id, patch) {
    const cur = this.state.interview[id] || { status: 'attempted', attempts: 0, practiceSeconds: 0, notes: '', design: '', checklist: {}, hintsRevealed: 0, revisit: false, solutionRevealedAt: null };
    return this.commit({ ...this.state, interview: { ...this.state.interview, [id]: { ...cur, ...patch, updatedAt: this.now() } } });
  }
  markAttempted(id) {
    const cur = this.state.interview[id];
    return this.updateInterview(id, { status: cur?.status === 'completed' ? 'completed' : 'attempted', attempts: (cur?.attempts || 0) + 1 });
  }
  addPracticeTime(id, seconds) {
    const cur = this.state.interview[id];
    this.updateInterview(id, { practiceSeconds: (cur?.practiceSeconds || 0) + Math.round(seconds) });
    return this.addStudyTime(id, seconds);
  }

  // ---- flashcards -----------------------------------------------------------
  updateFlashcard(cardId, data) {
    const cur = this.state.flashcards[cardId] || {};
    return this.commit({ ...this.state, flashcards: { ...this.state.flashcards, [cardId]: { ...cur, ...data } } });
  }

  // ---- highlights & inline notes --------------------------------------------
  getHighlights(itemId) {
    return this.state.highlights[itemId] || [];
  }
  addHighlight(itemId, h) {
    const item = { id: `h${this.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, note: '', color: 'yellow', ...h, createdAt: this.now() };
    const list = [...this.getHighlights(itemId), item];
    this.commit({ ...this.state, highlights: { ...this.state.highlights, [itemId]: list } });
    return item;
  }
  updateHighlight(itemId, id, patch) {
    const list = this.getHighlights(itemId).map((h) => (h.id === id ? { ...h, ...patch } : h));
    return this.commit({ ...this.state, highlights: { ...this.state.highlights, [itemId]: list } });
  }
  removeHighlight(itemId, id) {
    const list = this.getHighlights(itemId).filter((h) => h.id !== id);
    const highlights = { ...this.state.highlights };
    if (list.length) highlights[itemId] = list;
    else delete highlights[itemId];
    return this.commit({ ...this.state, highlights });
  }

  // ---- cheat sheet pins -------------------------------------------------------
  isPinned(id) {
    return this.state.pins.some((p) => p.id === id);
  }
  togglePin(pin) {
    if (this.isPinned(pin.id)) return this.commit({ ...this.state, pins: this.state.pins.filter((p) => p.id !== pin.id) });
    return this.commit({ ...this.state, pins: [...this.state.pins, { ...pin, createdAt: this.now() }] });
  }
  movePin(id, delta) {
    const pins = this.state.pins.slice();
    const i = pins.findIndex((p) => p.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= pins.length) return this.state;
    [pins[i], pins[j]] = [pins[j], pins[i]];
    return this.commit({ ...this.state, pins });
  }

  // ---- goals, mocks, boards, reviews, estimation -------------------------------
  setGoals(goals) {
    return this.commit({ ...this.state, goals: goals ? { ...goals, setAt: this.now() } : null });
  }
  saveMock(mock) {
    const mocks = this.state.mocks.filter((m) => m.id !== mock.id);
    return this.commit({ ...this.state, mocks: [...mocks, { ...mock, updatedAt: this.now() }].slice(-200) });
  }
  deleteMock(id) {
    return this.commit({ ...this.state, mocks: this.state.mocks.filter((m) => m.id !== id) });
  }
  saveBoard(key, board) {
    const boards = { ...this.state.boards };
    if (!board || !board.nodes?.length) delete boards[key];
    else boards[key] = { ...board, updatedAt: this.now() };
    return this.commit({ ...this.state, boards });
  }
  updateReviewQuestion(key, data) {
    return this.commit({ ...this.state, reviewQuestions: { ...this.state.reviewQuestions, [key]: { ...(this.state.reviewQuestions[key] || {}), ...data } } });
  }
  recordEstimationAttempt(id, { answer, correct }) {
    const cur = this.state.estimation[id] || { attempts: 0, correct: false };
    return this.commit({ ...this.state, estimation: { ...this.state.estimation, [id]: { attempts: cur.attempts + 1, correct: cur.correct || correct, lastAnswer: answer, at: this.now() } } });
  }
  logReview(kind, n = 1) {
    const key = dayKey(this.now());
    const cur = this.state.reviewLog[key] || { cards: 0, questions: 0, estimation: 0 };
    return this.commit({ ...this.state, reviewLog: { ...this.state.reviewLog, [key]: { ...cur, [kind]: (cur[kind] || 0) + n } } });
  }

  // ---- misc -----------------------------------------------------------------
  /** Each track (System Design, LLD) remembers its own active path. */
  setActivePath(pathId, track = 'system-design') {
    return this.commit({ ...this.state, [track === 'lld' ? 'activeLldPath' : 'activePath']: pathId });
  }
  savePlan(plan) {
    return this.commit({ ...this.state, plan });
  }

  exportProgress() {
    return { app: 'system-design-academy', exportedAt: new Date(this.now()).toISOString(), version: PROGRESS_VERSION, progress: this.state };
  }
  /**
   * Import an export. mode 'replace' overwrites; 'merge' keeps the most advanced
   * status per lesson and the maximum study time, unions bookmarks and notes.
   */
  importProgress(data, { mode = 'merge' } = {}) {
    const incoming = normalizeProgress(data?.progress ?? data, { aliases: this.aliases, now: this.now() });
    if (mode === 'replace') return this.commit(incoming);
    const rank = { 'not-started': 0, 'in-progress': 1, completed: 2 };
    const lessons = { ...this.state.lessons };
    for (const [id, l] of Object.entries(incoming.lessons)) {
      const cur = lessons[id];
      if (!cur) lessons[id] = l;
      else
        lessons[id] = {
          ...cur,
          status: rank[l.status] > rank[cur.status] ? l.status : cur.status,
          completedAt: cur.completedAt || l.completedAt,
          firstVisitedAt: Math.min(cur.firstVisitedAt || Infinity, l.firstVisitedAt || Infinity) === Infinity ? null : Math.min(cur.firstVisitedAt || Infinity, l.firstVisitedAt || Infinity),
          lastVisitedAt: Math.max(cur.lastVisitedAt || 0, l.lastVisitedAt || 0) || null,
          studySeconds: Math.max(cur.studySeconds || 0, l.studySeconds || 0),
          readingPosition: (l.readingPosition?.at || 0) > (cur.readingPosition?.at || 0) ? l.readingPosition : cur.readingPosition,
          check: cur.check || l.check,
        };
    }
    const daily = { ...this.state.daily };
    for (const [k, v] of Object.entries(incoming.daily)) daily[k] = Math.max(daily[k] || 0, v);
    const newer = (a, b) => ({ ...b, ...a, ...Object.fromEntries(Object.entries(b).filter(([k, v]) => !a[k] || (v.updatedAt || 0) > (a[k].updatedAt || 0))) });
    const seen = new Set(this.state.sessions.map((s) => `${s.itemId}:${s.start}`));
    return this.commit({
      ...this.state,
      lessons,
      daily,
      bookmarks: { ...incoming.bookmarks, ...this.state.bookmarks },
      notes: newer(this.state.notes, incoming.notes),
      interview: newer(this.state.interview, incoming.interview),
      flashcards: { ...incoming.flashcards, ...this.state.flashcards },
      revisionTopics: { ...incoming.revisionTopics, ...this.state.revisionTopics },
      sessions: [...this.state.sessions, ...incoming.sessions.filter((s) => !seen.has(`${s.itemId}:${s.start}`))].sort((a, b) => a.start - b.start).slice(-MAX_SESSIONS),
      lastVisited: (incoming.lastVisited?.at || 0) > (this.state.lastVisited?.at || 0) ? incoming.lastVisited : this.state.lastVisited,
      plan: this.state.plan || incoming.plan,
      highlights: (() => {
        const out = { ...incoming.highlights };
        for (const [id, list] of Object.entries(this.state.highlights)) {
          const ids = new Set(list.map((h) => h.id));
          out[id] = [...list, ...(incoming.highlights[id] || []).filter((h) => !ids.has(h.id))];
        }
        return out;
      })(),
      pins: [...this.state.pins, ...incoming.pins.filter((p) => !this.state.pins.some((x) => x.id === p.id))],
      goals: this.state.goals || incoming.goals,
      mocks: [...this.state.mocks, ...incoming.mocks.filter((m) => !this.state.mocks.some((x) => x.id === m.id))].slice(-200),
      boards: { ...incoming.boards, ...this.state.boards },
      reviewQuestions: { ...incoming.reviewQuestions, ...this.state.reviewQuestions },
      estimation: { ...incoming.estimation, ...this.state.estimation },
      reviewLog: { ...incoming.reviewLog, ...this.state.reviewLog },
    });
  }
  reset() {
    return this.commit(createEmptyProgress(this.now()));
  }
  dispose() {
    this.unsubscribeAdapter?.();
  }
}
