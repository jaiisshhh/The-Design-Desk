// Versioned progress document: defaults, validation and migrations.
// Every field is validated on load so malformed or outdated data can never
// crash the UI. See planning/architecture.md §3 for the shape.

export const PROGRESS_VERSION = 1;
export const MAX_SESSIONS = 3000;

export function createEmptyProgress(now = Date.now()) {
  return {
    version: PROGRESS_VERSION,
    createdAt: now,
    updatedAt: now,
    lessons: {},
    bookmarks: {},
    notes: {},
    sessions: [],
    daily: {},
    interview: {},
    flashcards: {},
    revisionTopics: {},
    lastVisited: null,
    activePath: 'complete',
    activeLldPath: 'low-level-design',
    plan: null,
    highlights: {},
    pins: [],
    goals: null,
    mocks: [],
    boards: {},
    reviewQuestions: {},
    estimation: {},
    reviewLog: {},
  };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
const str = (v, d = null) => (typeof v === 'string' ? v : d);
const STATUSES = ['not-started', 'in-progress', 'completed'];
const LLD_PATHS = new Set(['low-level-design', 'lld-interview']);

function cleanLesson(v) {
  if (!isObj(v)) return null;
  const out = {
    status: STATUSES.includes(v.status) ? v.status : 'not-started',
    firstVisitedAt: num(v.firstVisitedAt, null),
    lastVisitedAt: num(v.lastVisitedAt, null),
    completedAt: num(v.completedAt, null),
    studySeconds: num(v.studySeconds),
    readingPosition: isObj(v.readingPosition) ? { anchor: str(v.readingPosition.anchor), ratio: Math.min(1, num(v.readingPosition.ratio)), at: num(v.readingPosition.at, null) } : null,
    check: isObj(v.check) ? { correct: num(v.check.correct), total: num(v.check.total), answeredAt: num(v.check.answeredAt, null), answers: isObj(v.check.answers) ? v.check.answers : {} } : null,
  };
  if (out.status === 'completed' && !out.completedAt) out.completedAt = out.lastVisitedAt || null;
  return out;
}

function cleanMap(obj, fn) {
  const out = {};
  if (!isObj(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const c = fn(v);
    if (c !== null && c !== undefined) out[k] = c;
  }
  return out;
}

/** Validate & normalize any input into a well-formed current-version document. */
export function normalizeProgress(raw, { aliases = {}, now = Date.now() } = {}) {
  if (!isObj(raw)) return createEmptyProgress(now);
  const doc = migrate(raw);
  const base = createEmptyProgress(now);
  const out = {
    ...base,
    createdAt: num(doc.createdAt, now),
    updatedAt: num(doc.updatedAt, now),
    lessons: cleanMap(doc.lessons, cleanLesson),
    bookmarks: cleanMap(doc.bookmarks, (v) => (isObj(v) ? { createdAt: num(v.createdAt, now), type: str(v.type, 'lesson') } : null)),
    notes: cleanMap(doc.notes, (v) => (isObj(v) && typeof v.text === 'string' ? { text: v.text, updatedAt: num(v.updatedAt, now) } : null)),
    sessions: Array.isArray(doc.sessions)
      ? doc.sessions.filter((s) => isObj(s) && typeof s.itemId === 'string' && num(s.seconds) > 0).map((s) => ({ itemId: s.itemId, start: num(s.start), end: num(s.end), seconds: num(s.seconds) })).slice(-MAX_SESSIONS)
      : [],
    daily: cleanMap(doc.daily, (v) => (num(v) > 0 ? num(v) : null)),
    interview: cleanMap(doc.interview, (v) =>
      isObj(v)
        ? {
            status: ['attempted', 'completed'].includes(v.status) ? v.status : 'attempted',
            attempts: num(v.attempts),
            practiceSeconds: num(v.practiceSeconds),
            notes: str(v.notes, ''),
            design: str(v.design, ''),
            checklist: isObj(v.checklist) ? v.checklist : {},
            hintsRevealed: num(v.hintsRevealed),
            revisit: Boolean(v.revisit),
            solutionRevealedAt: num(v.solutionRevealedAt, null),
            updatedAt: num(v.updatedAt, now),
          }
        : null,
    ),
    flashcards: cleanMap(doc.flashcards, (v) =>
      isObj(v)
        ? {
            ease: Math.max(1.3, num(v.ease, 2.5)),
            interval: num(v.interval),
            reps: num(v.reps),
            lapses: num(v.lapses),
            due: num(v.due, null),
            reviews: num(v.reviews),
            lastReviewedAt: num(v.lastReviewedAt, null),
            lastGrade: str(v.lastGrade),
            known: Boolean(v.known),
            revision: Boolean(v.revision),
            history: Array.isArray(v.history) ? v.history.filter(isObj).slice(-20) : [],
          }
        : null,
    ),
    revisionTopics: cleanMap(doc.revisionTopics, (v) => (num(v, null) !== null ? num(v) : null)),
    lastVisited: isObj(doc.lastVisited) && typeof doc.lastVisited.itemId === 'string' ? { itemId: doc.lastVisited.itemId, at: num(doc.lastVisited.at, now) } : null,
    // Before D-030 one active path covered both tracks; an LLD choice moves to its own slot.
    activePath: LLD_PATHS.has(str(doc.activePath)) ? 'complete' : str(doc.activePath, 'complete'),
    activeLldPath: str(doc.activeLldPath, LLD_PATHS.has(str(doc.activePath)) ? doc.activePath : 'low-level-design'),
    plan: isObj(doc.plan) ? doc.plan : null,
    highlights: cleanMap(doc.highlights, (list) =>
      Array.isArray(list)
        ? list
            .filter((h) => isObj(h) && typeof h.text === 'string' && h.text.length > 0)
            .map((h) => ({ id: str(h.id, `h${Math.random().toString(36).slice(2)}`), text: h.text, prefix: str(h.prefix, ''), suffix: str(h.suffix, ''), note: str(h.note, ''), color: str(h.color, 'yellow'), anchor: str(h.anchor), createdAt: num(h.createdAt, now) }))
        : null,
    ),
    pins: Array.isArray(doc.pins) ? doc.pins.filter((p) => isObj(p) && typeof p.id === 'string' && typeof p.kind === 'string').slice(0, 500) : [],
    goals: isObj(doc.goals) ? { weeklyMinutes: num(doc.goals.weeklyMinutes), weeklyLessons: num(doc.goals.weeklyLessons), weeklyProblems: num(doc.goals.weeklyProblems), setAt: num(doc.goals.setAt, now) } : null,
    mocks: Array.isArray(doc.mocks) ? doc.mocks.filter((m) => isObj(m) && typeof m.id === 'string' && typeof m.problemId === 'string').slice(-200) : [],
    boards: cleanMap(doc.boards, (b) => (isObj(b) && Array.isArray(b.nodes) && Array.isArray(b.edges) ? b : null)),
    reviewQuestions: cleanMap(doc.reviewQuestions, (v) => (isObj(v) ? v : null)),
    estimation: cleanMap(doc.estimation, (v) => (isObj(v) ? { attempts: num(v.attempts), correct: Boolean(v.correct), lastAnswer: typeof v.lastAnswer === 'number' ? v.lastAnswer : null, at: num(v.at, now) } : null)),
    reviewLog: cleanMap(doc.reviewLog, (v) => (isObj(v) ? { cards: num(v.cards), questions: num(v.questions), estimation: num(v.estimation) } : null)),
  };
  return applyAliases(out, aliases);
}

/** Older document versions are upgraded step by step. */
export function migrate(doc) {
  let d = { ...doc };
  if (!d.version || d.version < 1) {
    // v0 (pre-release prototype): { completed: [ids], bookmarks: [ids] }
    const lessons = {};
    if (Array.isArray(d.completed)) for (const id of d.completed) lessons[id] = { status: 'completed' };
    const bookmarks = {};
    if (Array.isArray(d.bookmarks)) for (const id of d.bookmarks) bookmarks[id] = { createdAt: Date.now(), type: 'lesson' };
    d = { ...d, version: 1, lessons: { ...(isObj(d.lessons) ? d.lessons : {}), ...lessons }, bookmarks: isObj(d.bookmarks) ? d.bookmarks : bookmarks };
  }
  return d;
}

/** Move progress stored under renamed item ids to their canonical ids. */
export function applyAliases(doc, aliases) {
  const keys = Object.keys(aliases || {});
  if (!keys.length) return doc;
  const remap = (map) => {
    const out = { ...map };
    for (const old of keys) {
      if (out[old] && !out[aliases[old]]) out[aliases[old]] = out[old];
      delete out[old];
    }
    return out;
  };
  return {
    ...doc,
    lessons: remap(doc.lessons),
    bookmarks: remap(doc.bookmarks),
    notes: remap(doc.notes),
    interview: remap(doc.interview),
    revisionTopics: remap(doc.revisionTopics),
    sessions: doc.sessions.map((s) => (aliases[s.itemId] ? { ...s, itemId: aliases[s.itemId] } : s)),
    lastVisited: doc.lastVisited && aliases[doc.lastVisited.itemId] ? { ...doc.lastVisited, itemId: aliases[doc.lastVisited.itemId] } : doc.lastVisited,
  };
}

export const dayKey = (ts = Date.now()) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
