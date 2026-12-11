// Pure progress calculations shared by the dashboard, home page, roadmap and paths.
import { dayKey } from './progress/schema.js';

export const statusOf = (progress, id) => progress.lessons[id]?.status || 'not-started';

/** Completion = completed items / items in scope. Time-weighted variant uses study minutes. */
export function scopeProgress(progress, ids, getItem) {
  let completed = 0;
  let inProgress = 0;
  let totalMin = 0;
  let doneMin = 0;
  let studySeconds = 0;
  for (const id of ids) {
    const it = getItem(id);
    const st = statusOf(progress, id);
    const m = it?.studyMinutes || 0;
    totalMin += m;
    if (st === 'completed') {
      completed++;
      doneMin += m;
    } else if (st === 'in-progress') inProgress++;
    studySeconds += progress.lessons[id]?.studySeconds || 0;
  }
  const total = ids.length;
  return {
    total,
    completed,
    inProgress,
    remaining: total - completed,
    pct: total ? Math.round((completed / total) * 100) : 0,
    timeWeightedPct: totalMin ? Math.round((doneMin / totalMin) * 100) : 0,
    remainingMinutes: totalMin - doneMin,
    studySeconds,
  };
}

/** Recommended next item in a path: first not-completed item whose prerequisites are done (else first not completed). */
export function recommendNext(progress, pathIds, getItem) {
  const notDone = pathIds.filter((id) => statusOf(progress, id) !== 'completed');
  const inProgress = notDone.find((id) => statusOf(progress, id) === 'in-progress');
  const ready = notDone.find((id) => (getItem(id)?.prerequisites || []).every((p) => statusOf(progress, p) === 'completed' || !pathIds.includes(p)));
  return getItem(inProgress || ready || notDone[0]) || null;
}

export function lastNDays(progress, n, now = Date.now()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const ts = now - i * 86400000;
    const k = dayKey(ts);
    out.push({ key: k, date: new Date(ts), seconds: progress.daily[k] || 0 });
  }
  return out;
}

/** Cumulative completed items per day for the last n days. */
export function completionsOverTime(progress, n, now = Date.now()) {
  const times = Object.values(progress.lessons).filter((l) => l.status === 'completed' && l.completedAt).map((l) => l.completedAt).sort((a, b) => a - b);
  return lastNDays(progress, n, now).map((d) => {
    const end = new Date(d.date);
    end.setHours(23, 59, 59, 999);
    return { ...d, completed: times.filter((t) => t <= end.getTime()).length };
  });
}

export function prerequisitesMet(progress, item) {
  return (item?.prerequisites || []).every((p) => statusOf(progress, p) === 'completed');
}

export const formatMinutes = (m) => {
  if (m == null) return '—';
  if (m < 60) return `${Math.round(m)} min`;
  const h = Math.floor(m / 60);
  const r = Math.round(m % 60);
  return r ? `${h} h ${r} min` : `${h} h`;
};
export const formatDuration = (seconds) => {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};
export const humanSeconds = (seconds) => {
  const s = Math.round(seconds || 0);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
};
