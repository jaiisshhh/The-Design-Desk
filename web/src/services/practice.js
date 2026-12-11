// Practice logic shared by mock interviews, daily review and the dashboard.
// Everything here is supplementary guidance written for this platform.
import { isDue, schedule } from './srs.js';
import { dayKey } from './progress/schema.js';

export const RUBRIC = [
  { id: 'requirements', title: 'Requirements & scope', levels: ['Jumped into a design without clarifying', 'Listed some use cases; constraints unclear', 'Clear functional and non-functional requirements and scope', 'Prioritized requirements, stated assumptions, agreed scope with numbers'] },
  { id: 'estimation', title: 'Estimation', levels: ['No estimates', 'Rough numbers with errors', 'Correct QPS, storage and bandwidth estimates', 'Estimates drove concrete design decisions'] },
  { id: 'high-level', title: 'High-level design', levels: ['Missing core components', 'Components listed, data flow unclear', 'Clear end-to-end design covering the use cases', 'Clean design with clear APIs and data model'] },
  { id: 'deep-dive', title: 'Deep dive', levels: ['Stayed superficial', 'Some detail on one component', 'Solid detail on the hardest components (data model, algorithms)', 'Expert detail with edge cases and failure handling'] },
  { id: 'scalability', title: 'Scalability & bottlenecks', levels: ['No scaling discussion', 'Named techniques without justification', 'Found real bottlenecks and single points of failure and addressed them', 'Quantified bottlenecks, planned for failures; evolved the design step by step'] },
  { id: 'tradeoffs', title: 'Trade-offs', levels: ['Presented one option as obviously right', 'Mentioned alternatives briefly', 'Compared options with pros and cons', 'Chose deliberately and explained what would change the decision'] },
  { id: 'communication', title: 'Communication', levels: ['Hard to follow; long silences', 'Understandable but unstructured', 'Structured, explained reasoning, checked in', 'Drove the conversation clearly and adapted to feedback'] },
];

export const MOCK_PHASES = [
  { id: 'requirements', title: 'Clarify requirements', minutes: 5, prompt: 'List the use cases you will support, what is out of scope, and the key constraints (users, traffic, data, latency, availability).' },
  { id: 'estimation', title: 'Estimate scale', minutes: 5, prompt: 'Estimate requests per second (average and peak), storage growth and bandwidth. Say which numbers drive the design.' },
  { id: 'high-level', title: 'High-level design', minutes: 10, prompt: 'Sketch the main components and data flow on the drawing board. Define the core APIs and data model.' },
  { id: 'deep-dive', title: 'Deep dive', minutes: 15, prompt: 'Pick the hardest components and go deep: data model, algorithms, consistency, failure handling.' },
  { id: 'scale', title: 'Scale & trade-offs', minutes: 7, prompt: 'Find the bottlenecks and fix them. Discuss alternatives and trade-offs. Answer the follow-up questions.' },
  { id: 'wrap-up', title: 'Wrap up', minutes: 3, prompt: 'Summarize the design, the main trade-offs, and what you would improve with more time.' },
];

export const GENERIC_FOLLOWUPS = [
  'Traffic grows 10× overnight. What breaks first, and what do you change?',
  'An entire availability zone (or region) goes down. What happens to users and data?',
  'One key, user or item suddenly gets 1,000× more traffic than the rest. How do you cope?',
  'The business now needs strong consistency for one operation. Which parts of the design change?',
  'Reduce infrastructure cost by 40% without hurting the user experience. Where would you look?',
  'How do you know the system is healthy? Which metrics and alerts would you add?',
  'A bad deploy corrupts some data. How do you detect it and recover?',
  'Requests are duplicated by client retries. How do you keep the results correct?',
  'You must support users on slow mobile networks in a new continent. What changes?',
  'How would you migrate the data model without downtime?',
];

export function pickFollowups(n = 3, seed = Date.now()) {
  const arr = [...GENERIC_FOLLOWUPS];
  let s = seed % 233280;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

export const mockScore = (mock) => {
  const vals = Object.values(mock.scores || {}).filter((v) => v > 0);
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
};

/**
 * Build today's review session.
 * - due flashcards (scheduled cards whose due date passed), plus up to `newCards` unseen cards
 * - knowledge-check questions from completed lessons, scheduled with the same SRS
 * - one estimation exercise not yet answered correctly
 */
export function buildReviewQueue({ progress, items, cards, exercises = [], now = Date.now(), maxCards = 12, newCards = 4, maxQuestions = 8 }) {
  const due = cards.filter((c) => progress.flashcards[c.id] && !progress.flashcards[c.id].known && isDue(progress.flashcards[c.id], now));
  const fresh = cards.filter((c) => !progress.flashcards[c.id] && (!c.relatedId || progress.lessons[c.relatedId]?.status === 'completed'));
  const cardQueue = [...due.slice(0, maxCards), ...fresh.slice(0, Math.max(0, Math.min(newCards, maxCards - due.length)))].map((c) => ({ kind: 'card', card: c }));

  const questions = [];
  for (const it of items) {
    if (!it.checks?.length) continue;
    const lp = progress.lessons[it.id];
    if (lp?.status !== 'completed') continue;
    it.checks.forEach((q, i) => {
      const key = `${it.id}:${i}`;
      const st = progress.reviewQuestions[key];
      const firstDue = (lp.completedAt || 0) + 86_400_000; // first review a day after completion
      if (st ? isDue(st, now) : firstDue <= now) questions.push({ kind: 'question', key, item: it, q, st });
    });
  }
  questions.sort((a, b) => (a.st?.due || 0) - (b.st?.due || 0));
  const qQueue = questions.slice(0, maxQuestions);

  const ex = exercises.find((e) => !progress.estimation[e.id]?.correct);
  const queue = [];
  // Interleave cards and questions for variety.
  const maxLen = Math.max(cardQueue.length, qQueue.length);
  for (let i = 0; i < maxLen; i++) {
    if (cardQueue[i]) queue.push(cardQueue[i]);
    if (qQueue[i]) queue.push(qQueue[i]);
  }
  if (ex) queue.push({ kind: 'estimation', exercise: ex });
  return queue;
}

export function gradeQuestion(state, correct, now = Date.now()) {
  return schedule(state || {}, correct ? 'good' : 'again', now);
}

/** Topics that need attention, from real activity only. */
export function weakAreas({ progress, items, cards }) {
  const byItem = new Map();
  const add = (id, pts, reason) => {
    if (!id) return;
    const cur = byItem.get(id) || { itemId: id, score: 0, reasons: [] };
    cur.score += pts;
    if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
    byItem.set(id, cur);
  };
  for (const it of items) {
    const c = progress.lessons[it.id]?.check;
    if (c && c.total && c.correct < c.total) add(it.id, (c.total - c.correct) * 2, `${c.total - c.correct} quiz answer(s) wrong`);
  }
  for (const [key, st] of Object.entries(progress.reviewQuestions || {})) {
    if (st.lastGrade === 'again') add(key.split(':')[0], 2, 'missed in daily review');
  }
  const cardById = new Map(cards.map((c) => [c.id, c]));
  for (const [id, st] of Object.entries(progress.flashcards || {})) {
    const card = cardById.get(id);
    if (!card?.relatedId) continue;
    if (st.lapses) add(card.relatedId, st.lapses, 'flashcard forgotten');
    if (st.revision) add(card.relatedId, 1, 'flashcard marked for revision');
  }
  for (const id of Object.keys(progress.revisionTopics || {})) add(id, 1, 'you marked it for revision');
  return [...byItem.values()].sort((a, b) => b.score - a.score);
}

/** Weak rubric dimensions from saved mock interviews (average ≤ 2.5). */
export function weakRubric(mocks) {
  const sums = {};
  for (const m of mocks) for (const [k, v] of Object.entries(m.scores || {})) if (v) (sums[k] ||= []).push(v);
  return RUBRIC.map((r) => ({ ...r, avg: sums[r.id] ? sums[r.id].reduce((a, b) => a + b, 0) / sums[r.id].length : null })).filter((r) => r.avg !== null && r.avg <= 2.5);
}

/** Monday-based current week: minutes, lessons and problems completed. */
export function weekProgress(progress, items, now = Date.now()) {
  const d = new Date(now);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
  let seconds = 0;
  for (let t = monday; t <= now; t += 86_400_000) seconds += progress.daily[dayKey(t)] || 0;
  const typeOf = new Map(items.map((i) => [i.id, i.type]));
  let lessons = 0;
  let problems = 0;
  for (const [id, l] of Object.entries(progress.lessons)) {
    if (l.status !== 'completed' || !l.completedAt || l.completedAt < monday) continue;
    if (typeOf.get(id) === 'lesson') lessons++;
    else if (typeOf.get(id)) problems++;
  }
  return { minutes: Math.round(seconds / 60), lessons, problems, weekStart: monday };
}
