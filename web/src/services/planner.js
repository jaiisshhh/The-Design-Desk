// Personalized study planner. Builds a day-by-day schedule from real curriculum
// estimates, respecting prerequisites, a daily time budget, study days per week,
// revision days and practice days. Never promises mastery — when time is short it
// reports what will and will not be covered.

export const PRESETS = [
  { id: 'revision-7', title: '7-day intensive revision', pathId: 'revision', days: 7, daysPerWeek: 7, minutesPerDay: 90 },
  { id: 'interview-14', title: '14-day interview preparation', pathId: 'interview', days: 14, daysPerWeek: 7, minutesPerDay: 120 },
  { id: 'structured-30', title: '30-day structured learning', pathId: 'beginner', days: 30, daysPerWeek: 5, minutesPerDay: 60 },
  { id: 'comprehensive-60', title: '60-day comprehensive learning', pathId: 'complete', days: 60, daysPerWeek: 5, minutesPerDay: 60 },
  { id: 'custom', title: 'Custom schedule', pathId: 'complete', days: null, daysPerWeek: 5, minutesPerDay: 45 },
];

import { dayKey } from './progress/schema.js';

const DAY = 86_400_000;
const REVISION_EVERY = 6; // every 6th study day is a revision day
const REVISION_MINUTES_CAP = 45;

/** Order ids so every prerequisite that is also in the list comes first (stable). */
export function topoOrder(ids, getItem) {
  const set = new Set(ids);
  const out = [];
  const seen = new Set();
  const visit = (id, stack = new Set()) => {
    if (seen.has(id) || stack.has(id)) return;
    stack.add(id);
    for (const p of getItem(id)?.prerequisites || []) if (set.has(p)) visit(p, stack);
    stack.delete(id);
    seen.add(id);
    out.push(id);
  };
  ids.forEach((id) => visit(id));
  return out;
}

function isStudyDay(date, daysPerWeek) {
  const dow = date.getDay(); // 0 Sun … 6 Sat
  if (daysPerWeek >= 7) return true;
  if (daysPerWeek === 6) return dow !== 0;
  if (daysPerWeek === 5) return dow !== 0 && dow !== 6;
  // 1-4 days: spread through the week
  const pattern = { 1: [6], 2: [2, 6], 3: [1, 3, 6], 4: [1, 3, 5, 6] }[daysPerWeek] || [1, 3, 5];
  return pattern.includes(dow);
}

const costOf = (item) => {
  if (!item) return 0;
  if (item.type === 'lesson') return Math.max(5, item.studyMinutes || item.readingMinutes || 5);
  return item.studyMinutes || 60; // problems: statement + solving + review
};

/**
 * @param {object} opts
 *  pathIds: ordered item ids, getItem, completed: Set of ids, startDate (Date),
 *  minutesPerDay, daysPerWeek, targetDate (Date|null), maxDays (number|null),
 *  prioritizeInterview (bool), experience ('new'|'some'|'experienced')
 */
export function buildPlan(opts) {
  const { pathIds, getItem, completed = new Set(), minutesPerDay = 60, daysPerWeek = 5, prioritizeInterview = false, experience = 'some' } = opts;
  const start = new Date(opts.startDate || Date.now());
  start.setHours(0, 0, 0, 0);
  const lastDate = opts.targetDate ? new Date(opts.targetDate) : opts.maxDays ? new Date(start.getTime() + (opts.maxDays - 1) * DAY) : null;

  let todo = topoOrder(pathIds.filter((id) => !completed.has(id) && getItem(id)), getItem);
  // Experienced learners skim orientation lessons; flag rather than drop.
  const allMinutes = todo.reduce((a, id) => a + costOf(getItem(id)), 0);

  // Capacity check
  let capacity = Infinity;
  let studyDays = null;
  if (lastDate) {
    studyDays = 0;
    for (let t = start.getTime(); t <= lastDate.getTime(); t += DAY) if (isStudyDay(new Date(t), daysPerWeek)) studyDays++;
    const revisionDays = Math.floor(studyDays / REVISION_EVERY);
    capacity = (studyDays - revisionDays) * minutesPerDay;
  }
  let uncovered = [];
  if (capacity < allMinutes) {
    // Prioritize: interview-tagged items (if requested), then easier items for new learners, keeping prerequisites.
    const score = (id) => {
      const it = getItem(id);
      let s = 0;
      if (prioritizeInterview && (it.tags || []).includes('interview')) s += 3;
      if (prioritizeInterview && it.type !== 'lesson') s += 2;
      if (experience === 'new' && it.difficulty === 'beginner') s += 2;
      if (experience === 'experienced' && it.difficulty === 'advanced') s += 1;
      if ((it.tags || []).includes('orientation') && experience === 'experienced') s -= 2;
      return s;
    };
    const ranked = [...todo].sort((a, b) => score(b) - score(a) || todo.indexOf(a) - todo.indexOf(b));
    const chosen = new Set();
    let used = 0;
    const addWithPrereqs = (id) => {
      const need = [];
      const walk = (x) => {
        if (chosen.has(x) || need.includes(x) || !todo.includes(x)) return;
        (getItem(x)?.prerequisites || []).forEach(walk);
        need.push(x);
      };
      walk(id);
      const c = need.reduce((a, x) => a + costOf(getItem(x)), 0);
      if (used + c <= capacity) {
        need.forEach((x) => chosen.add(x));
        used += c;
      }
    };
    ranked.forEach(addWithPrereqs);
    uncovered = todo.filter((id) => !chosen.has(id));
    todo = todo.filter((id) => chosen.has(id));
  }

  // Lay out days
  const days = [];
  let cursor = new Date(start);
  let studyCount = 0;
  let queue = [...todo];
  const recent = [];
  let guard = 0;
  while ((queue.length || !days.length) && guard++ < 1000) {
    if (lastDate && cursor > lastDate) break;
    if (!isStudyDay(cursor, daysPerWeek)) {
      cursor = new Date(cursor.getTime() + DAY);
      continue;
    }
    studyCount++;
    const date = dayKey(cursor.getTime());
    if (studyCount % REVISION_EVERY === 0 && recent.length) {
      days.push({ date, type: 'revision', minutes: Math.min(REVISION_MINUTES_CAP, minutesPerDay), entries: recent.splice(0).map((id) => ({ itemId: id, minutes: 0, review: true })) });
    } else {
      const entries = [];
      let used = 0;
      while (queue.length) {
        const id = queue[0];
        const c = costOf(getItem(id));
        if (entries.length && used + c > minutesPerDay) break;
        entries.push({ itemId: id, minutes: c, long: c > minutesPerDay * 1.25 });
        used += c;
        queue.shift();
        recent.push(id);
        if (used >= minutesPerDay) break;
      }
      if (!entries.length) break;
      const practice = entries.every((e) => getItem(e.itemId)?.type !== 'lesson');
      days.push({ date, type: practice ? 'practice' : 'study', minutes: used, entries });
    }
    cursor = new Date(cursor.getTime() + DAY);
  }
  // Close the plan with a revision day for anything not yet revised.
  if (!queue.length && recent.length) {
    while (!isStudyDay(cursor, daysPerWeek)) cursor = new Date(cursor.getTime() + DAY);
    if (!lastDate || cursor <= lastDate) {
      days.push({ date: dayKey(cursor.getTime()), type: 'revision', minutes: Math.min(REVISION_MINUTES_CAP, minutesPerDay), entries: recent.splice(0).map((id) => ({ itemId: id, minutes: 0, review: true })), final: true });
    }
  }
  if (queue.length) uncovered = [...uncovered, ...queue];
  const plannedMinutes = days.reduce((a, d) => a + d.minutes, 0);
  const covered = todo.length - queue.length;
  const total = pathIds.filter((id) => !completed.has(id)).length;
  return {
    createdAt: Date.now(),
    days,
    uncovered,
    stats: {
      totalItems: total,
      coveredItems: covered,
      coveragePct: total ? Math.round((covered / total) * 100) : 100,
      requiredMinutes: allMinutes,
      plannedMinutes,
      studyDays: days.length,
      capacityMinutes: Number.isFinite(capacity) ? capacity : null,
      alreadyCompleted: pathIds.filter((id) => completed.has(id)).length,
    },
  };
}
