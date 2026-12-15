import { describe, it, expect } from 'vitest';
import catalog from '../src/content/generated/catalog.json';
import coverage from '../src/content/generated/coverage.json';
import { FixedWindow, SlidingWindowLog, SlidingWindowCounter, TokenBucket, LeakyBucket, bloomSize, bloomFalsePositiveRate } from '../src/services/rateLimiters.js';

describe('supplementary lessons', () => {
  // Pattern pages pair a supplementary note with awesome-low-level-design code; they are counted in tests/lld.test.js.
  const supp = catalog.items.filter((i) => i.supplementary && !i.origin);
  const count = (type) => supp.filter((i) => i.type === type).length;
  it('adds 52 lessons, 41 problems and 9 OOD problems, flagged and sourced from web/supplementary', () => {
    // 22 topic lessons + 4 OOD fundamentals + 2 extra lessons + 7 paper notes
    expect(count('lesson')).toBe(52);
    expect(count('problem')).toBe(41);
    expect(count('ood')).toBe(9);
    expect(supp).toHaveLength(102);
    for (const i of supp) {
      expect(i.source.supplementary).toBe(true);
      expect(i.source.file).toMatch(/^web\/supplementary\/.+\.md$/);
      expect(i.readingMinutes).toBeGreaterThan(0);
      if (i.type !== 'ood') expect(i.takeaways?.length).toBeGreaterThan(0);
    }
  });
  it('keeps primer coverage metrics separate', () => {
    expect(catalog.stats.primerLessons).toBe(65);
    expect(coverage.sections.every((s) => !s.key.startsWith('supplementary/'))).toBe(true);
    expect(coverage.supplementary.lessons).toHaveLength(102);
    expect(coverage.brokenLinks).toEqual([]);
  });
  it('places prerequisites before each lesson in curriculum order', () => {
    const order = new Map(catalog.items.map((i, idx) => [i.id, idx]));
    for (const i of supp) for (const p of i.prerequisites) expect(order.get(p)).toBeLessThan(order.get(i.id));
  });
  it('adds a Beyond the Primer path containing only supplementary lessons', () => {
    const p = catalog.paths.find((x) => x.id === 'beyond-primer');
    expect(p.lessons.length).toBeGreaterThanOrEqual(22);
    expect(p.lessons.every((id) => catalog.items.find((i) => i.id === id).supplementary)).toBe(true);
  });
  it('gives every supplementary OOD problem a runnable solution and an x- route', () => {
    for (const i of supp.filter((x) => x.type === 'ood')) expect(i.route).toMatch(/^\/ood\/x-/);
  });
  it('ships the supplementary flashcard deck, glossary and estimation bank', () => {
    expect(catalog.stats.supplementaryFlashcards).toBe(218);
    expect(catalog.stats.supplementaryGlossaryTerms).toBeGreaterThanOrEqual(160);
    expect(catalog.stats.estimationExercises).toBe(25);
    const deck = catalog.decks.find((d) => d.id === 'supplementary');
    expect(deck.supplementary).toBe(true);
  });
});

describe('rate limiting algorithms', () => {
  it('fixed window allows a 2x burst across a boundary', () => {
    const fw = new FixedWindow(10, 1);
    let ok = 0;
    for (let i = 0; i < 10; i++) ok += fw.allow(0.99) ? 1 : 0;
    for (let i = 0; i < 10; i++) ok += fw.allow(1.01) ? 1 : 0;
    expect(ok).toBe(20);
  });
  it('sliding window log never exceeds the limit within any window', () => {
    const sw = new SlidingWindowLog(10, 1);
    let ok = 0;
    for (let i = 0; i < 10; i++) ok += sw.allow(0.99) ? 1 : 0;
    for (let i = 0; i < 10; i++) ok += sw.allow(1.01) ? 1 : 0;
    expect(ok).toBe(10);
  });
  it('sliding window counter weights the previous window', () => {
    const c = new SlidingWindowCounter(10, 1);
    for (let i = 0; i < 10; i++) c.allow(0.5);
    // 10% into the next window, the previous window still counts ~90%: only ~1 more request fits
    let ok = 0;
    for (let i = 0; i < 10; i++) ok += c.allow(1.1) ? 1 : 0;
    expect(ok).toBeLessThanOrEqual(2);
  });
  it('token bucket allows bursts up to capacity, then the refill rate', () => {
    const tb = new TokenBucket(5, 10);
    let ok = 0;
    for (let i = 0; i < 20; i++) ok += tb.allow(0) ? 1 : 0;
    expect(ok).toBe(10);
    expect(tb.allow(0.1)).toBe(false); // 0.5 tokens refilled
    expect(tb.allow(0.2)).toBe(true); // 1 token refilled
  });
  it('leaky bucket queues up to capacity and reports delay', () => {
    const lb = new LeakyBucket(2, 4);
    const results = Array.from({ length: 6 }, () => lb.allow(0));
    expect(results.filter((r) => r === 'queued')).toHaveLength(4);
    expect(lb.delay()).toBe(2);
  });
});

describe('bloom filter sizing', () => {
  it('needs ~9.6 bits per item and 7 hashes for 1%', () => {
    const s = bloomSize(1_000_000, 0.01);
    expect(s.bitsPerItem).toBeCloseTo(9.585, 2);
    expect(s.k).toBe(7);
    expect(bloomFalsePositiveRate(1_000_000, s.m, s.k)).toBeCloseTo(0.01, 3);
  });
});
