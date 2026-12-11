// Simplified SM-2 spaced repetition. Grades: again | hard | good | easy.
const DAY = 86_400_000;
const MIN = 60_000;

export const GRADES = [
  { id: 'again', label: 'Again', hint: '< 10 min' },
  { id: 'hard', label: 'Hard' },
  { id: 'good', label: 'Good' },
  { id: 'easy', label: 'Easy' },
];

export function schedule(card = {}, grade, now = Date.now()) {
  let ease = card.ease || 2.5;
  let interval = card.interval || 0; // days
  let reps = card.reps || 0;
  let lapses = card.lapses || 0;
  let due;
  switch (grade) {
    case 'again':
      reps = 0;
      lapses += 1;
      interval = 0;
      ease = Math.max(1.3, ease - 0.2);
      due = now + 10 * MIN;
      break;
    case 'hard':
      interval = Math.max(1, Math.round((interval || 1) * 1.2));
      ease = Math.max(1.3, ease - 0.15);
      reps += 1;
      due = now + interval * DAY;
      break;
    case 'good':
      interval = reps === 0 ? 1 : reps === 1 ? 3 : Math.round(interval * ease);
      reps += 1;
      due = now + interval * DAY;
      break;
    case 'easy':
      interval = reps === 0 ? 4 : Math.round(Math.max(interval, 1) * ease * 1.3);
      ease = ease + 0.15;
      reps += 1;
      due = now + interval * DAY;
      break;
    default:
      throw new Error(`Unknown grade ${grade}`);
  }
  const history = [...(card.history || []), { at: now, grade }].slice(-20);
  return {
    ...card,
    ease: Math.round(ease * 100) / 100,
    interval,
    reps,
    lapses,
    due,
    reviews: (card.reviews || 0) + 1,
    lastReviewedAt: now,
    lastGrade: grade,
    history,
  };
}

/** Preview of the next interval for each grade (for button labels). */
export function previewIntervals(card, now = Date.now()) {
  const out = {};
  for (const g of GRADES) {
    const next = schedule(card, g.id, now);
    const ms = next.due - now;
    out[g.id] = ms < DAY ? `${Math.round(ms / MIN)}m` : `${Math.round(ms / DAY)}d`;
  }
  return out;
}

export const isDue = (card, now = Date.now()) => !card || !card.due || card.due <= now;
