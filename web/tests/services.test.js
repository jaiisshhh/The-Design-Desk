import { describe, it, expect } from 'vitest';
import { schedule, previewIntervals } from '../src/services/srs.js';
import { buildPlan, topoOrder } from '../src/services/planner.js';
import { scopeProgress, recommendNext, formatDuration } from '../src/services/stats.js';
import { createEmptyProgress } from '../src/services/progress/schema.js';
import catalog from '../src/content/generated/catalog.json';
import { capacity, availabilityDowntime, convertUnits, seriesParallel, perSecondFromMonthly } from '../src/services/calculators.js';

const getItem = (id) => catalog.items.find((i) => i.id === id);

describe('spaced repetition', () => {
  it('schedules growing intervals and resets on again', () => {
    const now = 0;
    let c = schedule({}, 'good', now);
    expect(c.interval).toBe(1);
    c = schedule(c, 'good', now);
    expect(c.interval).toBe(3);
    c = schedule(c, 'good', now);
    expect(c.interval).toBeGreaterThan(3);
    const lapsed = schedule(c, 'again', now);
    expect(lapsed.reps).toBe(0);
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.due).toBe(10 * 60_000);
    expect(previewIntervals({}, 0).again).toBe('10m');
  });
});

describe('planner', () => {
  it('orders prerequisites first', () => {
    const order = topoOrder(['sharding', 'federation', 'rdbms-acid'], getItem);
    expect(order.indexOf('rdbms-acid')).toBeLessThan(order.indexOf('federation'));
    expect(order.indexOf('federation')).toBeLessThan(order.indexOf('sharding'));
  });

  it('schedules every item of a path when time allows and respects the daily budget', () => {
    const path = catalog.paths.find((p) => p.id === 'revision');
    const plan = buildPlan({ pathIds: path.lessons, getItem, minutesPerDay: 60, daysPerWeek: 7, startDate: new Date(2026, 0, 5) });
    expect(plan.stats.coveredItems).toBe(path.lessons.length);
    expect(plan.uncovered).toEqual([]);
    for (const d of plan.days.filter((x) => x.type !== 'revision')) {
      if (d.entries.length > 1) expect(d.minutes).toBeLessThanOrEqual(60 + Math.max(...d.entries.map((e) => e.minutes)));
    }
    expect(plan.days.some((d) => d.type === 'revision')).toBe(true);
  });

  it('reports partial coverage when time is insufficient', () => {
    const path = catalog.paths.find((p) => p.id === 'complete');
    const plan = buildPlan({ pathIds: path.lessons, getItem, minutesPerDay: 30, daysPerWeek: 5, startDate: new Date(2026, 0, 5), maxDays: 7, prioritizeInterview: true });
    expect(plan.stats.coveragePct).toBeLessThan(100);
    expect(plan.uncovered.length).toBeGreaterThan(0);
    // prerequisites of covered items are covered too
    const covered = new Set(plan.days.flatMap((d) => d.entries.filter((e) => !e.review).map((e) => e.itemId)));
    for (const id of covered) for (const p of getItem(id).prerequisites) if (path.lessons.includes(p)) expect(covered.has(p)).toBe(true);
  });

  it('skips completed lessons', () => {
    const path = catalog.paths.find((p) => p.id === 'revision');
    const done = new Set(path.lessons.slice(0, 5));
    const plan = buildPlan({ pathIds: path.lessons, getItem, completed: done, minutesPerDay: 60, daysPerWeek: 7 });
    const planned = plan.days.flatMap((d) => d.entries.map((e) => e.itemId));
    for (const id of done) expect(planned).not.toContain(id);
  });
});

describe('stats', () => {
  it('computes completion over a scope', () => {
    const p = createEmptyProgress();
    p.lessons.dns = { status: 'completed', studySeconds: 60 };
    p.lessons.cdn = { status: 'in-progress', studySeconds: 30 };
    const s = scopeProgress(p, ['dns', 'cdn', 'load-balancer', 'http'], getItem);
    expect(s.completed).toBe(1);
    expect(s.pct).toBe(25);
    expect(s.inProgress).toBe(1);
    expect(s.studySeconds).toBe(90);
  });
  it('recommends the in-progress item first, then the first ready item', () => {
    const p = createEmptyProgress();
    expect(recommendNext(p, ['welcome', 'topic-index'], getItem).id).toBe('welcome');
    p.lessons['topic-index'] = { status: 'in-progress' };
    expect(recommendNext(p, ['welcome', 'topic-index'], getItem).id).toBe('topic-index');
  });
  it('formats durations', () => {
    expect(formatDuration(522)).toBe('08:42');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
});

describe('calculators', () => {
  it('reproduces the README availability table (99.9% → 8h 45m 57s per year)', () => {
    const d = availabilityDowntime(99.9);
    expect(Math.round(d.year)).toBe(31558); // 8h 45m 57.6s on a 365.25-day year
    expect(Math.round(d.day * 10) / 10).toBe(86.4);
  });
  it('computes sequence and parallel availability like the README', () => {
    expect(seriesParallel([99.9, 99.9], 'sequence')).toBeCloseTo(99.8, 1);
    expect(seriesParallel([99.9, 99.9], 'parallel')).toBeCloseTo(99.9999, 4);
  });
  it('estimates capacity from daily users', () => {
    const r = capacity({ dau: 1e6, requestsPerUserPerDay: 10, readWriteRatio: 9, requestSizeBytes: 1000, responseSizeBytes: 2000, peakMultiplier: 3, retentionYears: 1, replicationFactor: 3, compressionRatio: 1 });
    expect(r.avgRequestsPerSecond).toBeCloseTo(115.74, 1);
    expect(r.avgWritesPerSecond).toBeCloseTo(11.574, 2);
    expect(r.peakRequestsPerSecond).toBeCloseTo(347.2, 0);
    expect(r.dailyStorageBytes).toBe(1e9);
    expect(r.replicatedStorageBytes).toBeCloseTo(1e9 * 365.25 * 3);
  });
  it('matches the Pastebin solution conversions (2.5 M s/month)', () => {
    expect(perSecondFromMonthly(10e6)).toBe(4);
    expect(perSecondFromMonthly(100e6)).toBe(40);
  });
  it('distinguishes decimal and binary units', () => {
    expect(convertUnits(1, 'GB', 'MB')).toBe(1000);
    expect(convertUnits(1, 'GiB', 'MiB')).toBe(1024);
    expect(convertUnits(1, 'GiB', 'GB')).toBeCloseTo(1.073741824);
  });
});
