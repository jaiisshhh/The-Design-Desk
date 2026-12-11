import { describe, it, expect } from 'vitest';
import { ProgressRepository } from '../src/services/progress/ProgressRepository.js';
import { MemoryAdapter } from '../src/services/progress/LocalStorageAdapter.js';
import { normalizeProgress, createEmptyProgress } from '../src/services/progress/schema.js';
import { buildReviewQueue, gradeQuestion, weakAreas, weakRubric, weekProgress, pickFollowups, mockScore, RUBRIC, MOCK_PHASES } from '../src/services/practice.js';
import { parseEstimate, withinTolerance } from '../src/components/practice/EstimationCard.jsx';

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 10, 12, 0, 0).getTime(); // Thursday

const items = [
  { id: 'a', type: 'lesson', checks: [{ q: 'q1', options: ['x', 'y'], answer: 0 }, { q: 'q2', options: ['x', 'y'], answer: 1 }] },
  { id: 'b', type: 'lesson', checks: [{ q: 'q3', options: ['x', 'y'], answer: 0 }] },
  { id: 'p', type: 'problem' },
];
const cards = [
  { id: 'c1', relatedId: 'a' },
  { id: 'c2', relatedId: 'b' },
  { id: 'c3', relatedId: null },
];

function repoAt(t) {
  const clock = { t };
  return { clock, repo: new ProgressRepository(new MemoryAdapter(), { now: () => clock.t }) };
}

describe('progress schema: new study fields', () => {
  it('creates and normalizes highlights, pins, goals, mocks, boards and review state', () => {
    const e = createEmptyProgress();
    for (const k of ['highlights', 'boards', 'reviewQuestions', 'estimation', 'reviewLog']) expect(e[k]).toEqual({});
    expect(e.pins).toEqual([]);
    expect(e.mocks).toEqual([]);
    const n = normalizeProgress({ version: 1, lessons: {} });
    expect(n.pins).toEqual([]);
    expect(n.highlights).toEqual({});
  });

  it('stores highlights, pins and boards through the repository', () => {
    const { repo } = repoAt(T0);
    const h = repo.addHighlight('a', { text: 'hello', anchor: 'sec' });
    repo.updateHighlight('a', h.id, { note: 'remember' });
    expect(repo.getHighlights('a')[0].note).toBe('remember');
    repo.togglePin({ id: 'p1', kind: 'term', title: 'A' });
    repo.togglePin({ id: 'p2', kind: 'term', title: 'B' });
    repo.movePin('p2', -1);
    expect(repo.getProgress().pins.map((p) => p.id)).toEqual(['p2', 'p1']);
    repo.togglePin({ id: 'p2' });
    expect(repo.isPinned('p2')).toBe(false);
    repo.saveBoard('scratch:x', { nodes: [{ id: 'n1' }], edges: [] });
    expect(repo.getProgress().boards['scratch:x'].nodes).toHaveLength(1);
    repo.saveBoard('scratch:x', { nodes: [], edges: [] });
    expect(repo.getProgress().boards['scratch:x']).toBeUndefined();
    repo.removeHighlight('a', h.id);
    expect(repo.getHighlights('a')).toEqual([]);
  });

  it('merges imported highlights and pins without duplicates', () => {
    const { repo } = repoAt(T0);
    repo.addHighlight('a', { text: 'mine' });
    repo.togglePin({ id: 'p1', kind: 'term', title: 'mine' });
    const other = repoAt(T0 + 1000).repo;
    other.addHighlight('a', { text: 'theirs' });
    other.togglePin({ id: 'p1', kind: 'term', title: 'dup' });
    other.togglePin({ id: 'p9', kind: 'term', title: 'theirs' });
    repo.importProgress(other.exportProgress(), { mode: 'merge' });
    expect(repo.getHighlights('a').map((h) => h.text).sort()).toEqual(['mine', 'theirs']);
    expect(repo.getProgress().pins.map((p) => p.id)).toEqual(['p1', 'p9']);
  });

  it('records estimation attempts and review log per day', () => {
    const { repo } = repoAt(T0);
    repo.recordEstimationAttempt('e1', { answer: 5, correct: false });
    repo.recordEstimationAttempt('e1', { answer: 4, correct: true });
    repo.recordEstimationAttempt('e1', { answer: 9, correct: false });
    expect(repo.getProgress().estimation.e1).toMatchObject({ attempts: 3, correct: true, lastAnswer: 9 });
    repo.logReview('cards', 3);
    repo.logReview('questions');
    expect(Object.values(repo.getProgress().reviewLog)[0]).toMatchObject({ cards: 3, questions: 1 });
  });
});

describe('daily review queue', () => {
  it('only reviews checks from completed lessons, starting a day after completion', () => {
    const { clock, repo } = repoAt(T0);
    repo.markLessonComplete('a');
    let q = buildReviewQueue({ progress: repo.getProgress(), items, cards, now: clock.t });
    expect(q.filter((x) => x.kind === 'question')).toHaveLength(0);
    q = buildReviewQueue({ progress: repo.getProgress(), items, cards, now: T0 + DAY + 1 });
    expect(q.filter((x) => x.kind === 'question').map((x) => x.key)).toEqual(['a:0', 'a:1']);
  });

  it('introduces new cards only for completed lessons (or cards with no lesson) and adds one estimation exercise', () => {
    const { repo } = repoAt(T0);
    repo.markLessonComplete('a');
    const q = buildReviewQueue({ progress: repo.getProgress(), items, cards, exercises: [{ id: 'e1' }, { id: 'e2' }], now: T0 });
    expect(q.filter((x) => x.kind === 'card').map((x) => x.card.id)).toEqual(['c1', 'c3']);
    expect(q.at(-1)).toMatchObject({ kind: 'estimation', exercise: { id: 'e1' } });
  });

  it('schedules a graded question later and resurfaces misses as weak areas', () => {
    const { repo } = repoAt(T0);
    repo.markLessonComplete('a');
    const good = gradeQuestion(undefined, true, T0 + DAY);
    const bad = gradeQuestion(undefined, false, T0 + DAY);
    expect(good.due).toBeGreaterThan(T0 + DAY);
    repo.updateReviewQuestion('a:0', good);
    repo.updateReviewQuestion('a:1', bad);
    const q = buildReviewQueue({ progress: repo.getProgress(), items, cards, now: T0 + DAY + 2 });
    expect(q.filter((x) => x.kind === 'question').map((x) => x.key)).not.toContain('a:0');
    const weak = weakAreas({ progress: repo.getProgress(), items, cards });
    expect(weak[0].itemId).toBe('a');
    expect(weak[0].reasons).toContain('missed in daily review');
  });
});

describe('mock interviews and goals', () => {
  it('has a 45-minute structure and a 7-dimension rubric', () => {
    expect(MOCK_PHASES.reduce((a, p) => a + p.minutes, 0)).toBe(45);
    expect(RUBRIC).toHaveLength(7);
    expect(RUBRIC.every((r) => r.levels.length === 4)).toBe(true);
  });

  it('picks deterministic, distinct follow-ups for a seed', () => {
    const a = pickFollowups(3, 42);
    expect(a).toEqual(pickFollowups(3, 42));
    expect(new Set(a).size).toBe(3);
  });

  it('scores mocks and finds weak rubric dimensions', () => {
    const m1 = { scores: { requirements: 4, estimation: 2, tradeoffs: 0 } };
    const m2 = { scores: { requirements: 3, estimation: 1 } };
    expect(mockScore(m1)).toBe(3);
    expect(mockScore({ scores: {} })).toBeNull();
    expect(weakRubric([m1, m2]).map((r) => r.id)).toEqual(['estimation']);
  });

  it('counts this week (Monday start) of study time and completions', () => {
    const { clock, repo } = repoAt(new Date(2026, 11, 6, 12).getTime()); // previous Sunday
    repo.markLessonComplete('b');
    clock.t = T0;
    repo.markLessonComplete('a');
    repo.markLessonComplete('p');
    const p = repo.getProgress();
    const w = weekProgress(p, items, T0);
    expect(w).toMatchObject({ lessons: 1, problems: 1 });
    expect(new Date(w.weekStart).getDay()).toBe(1);
  });
});

describe('estimation answers', () => {
  it('parses human-friendly numbers', () => {
    expect(parseEstimate('4,000')).toBe(4000);
    expect(parseEstimate('4k')).toBe(4000);
    expect(parseEstimate('2.5 million')).toBe(2.5e6);
    expect(parseEstimate('1.2e6')).toBe(1.2e6);
    expect(parseEstimate('3 bn')).toBe(3e9);
    expect(parseEstimate('lots')).toBeNull();
  });
  it('accepts answers within the tolerance', () => {
    expect(withinTolerance(4400, 4000, 25)).toBe(true);
    expect(withinTolerance(6000, 4000, 25)).toBe(false);
    expect(withinTolerance(0, 0, 10)).toBe(true);
  });
});
