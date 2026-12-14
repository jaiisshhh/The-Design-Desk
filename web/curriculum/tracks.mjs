// Two separate tracks (owner request, DECISIONS D-030): System Design and Low-Level Design.
// They never mix: each has its own modules, roadmap, paths and progress view. This runs after
// the primer curriculum, the supplementary content and the LLD source have been merged.
//
// Module ids and lesson routes are kept stable: lessons route by module slug, so the LLD lessons
// stay in the "object-oriented-design" module (now "LLD Foundations"). Pattern and problem pages
// route under /ood/ whatever their module, so they move to their own LLD modules freely.
export const TRACKS = {
  'system-design': { id: 'system-design', title: 'System Design', short: 'System Design', roadmap: '/roadmap', home: '/learn' },
  lld: { id: 'lld', title: 'Low-Level Design', short: 'LLD', roadmap: '/roadmap/lld', home: '/ood' },
};

const LEVEL_ORDER = { beginner: 0, intermediate: 1, advanced: 2 };

export function applyTracks(modules, paths, warn = () => {}) {
  const ood = modules.find((m) => m.id === 'object-oriented-design');
  const sdProblems = modules.find((m) => m.id === 'system-design-problems');
  const take = (mod, id) => {
    const i = mod.chapters.findIndex((c) => c.id === id);
    return i >= 0 ? mod.chapters.splice(i, 1)[0] : null;
  };

  // --- Low-Level Design: foundations / design patterns / interview problems -----------------
  if (ood) {
    const patternsChapter = take(ood, 'lld-patterns');
    const problemChapters = ['ood-problems', 'ood-supp-problems', 'lld-problems-easy', 'lld-problems-medium', 'lld-problems-hard'].map((id) => take(ood, id)).filter(Boolean);
    const patternLessons = patternsChapter ? patternsChapter.lessons : [];
    const index = patternLessons.filter((l) => l.lld?.kind === 'patterns-index');
    const patterns = patternLessons.filter((l) => l.lld?.kind === 'pattern');

    Object.assign(ood, {
      title: 'LLD Foundations',
      summary: 'How LLD interviews work, OOP building blocks, SOLID and the principles behind good class design, and an overview of the design patterns.',
      why: 'Every LLD answer is built from these pieces: you cannot pick a pattern or defend a class diagram without them.',
      outcomes: ['Explain encapsulation, abstraction, inheritance, polymorphism, composition and SOLID with examples', 'Approach an LLD prompt with a repeatable method', 'Know what the design patterns are for before learning each one'],
    });
    for (const c of ood.chapters) if (c.id === 'ood-overview-chapter') c.title = 'How LLD interviews work';
    if (index.length) ood.chapters.push({ id: 'lld-patterns-overview', title: 'Design patterns: overview', lessons: index });

    const byCategory = (cat) => patterns.filter((p) => p.lld?.category === cat);
    const patternsModule = {
      id: 'lld-design-patterns',
      slug: 'lld-design-patterns',
      title: 'Design Patterns',
      summary: 'The 22 classic design patterns, each with when to use it, when not to, a worked Python example and interview notes.',
      why: 'Patterns are the shared vocabulary of LLD answers; knowing when not to use one matters as much as knowing it.',
      outcomes: ['Recognise which pattern a requirement calls for', 'Implement each pattern idiomatically in Python', 'Explain the trade-off of every pattern you use'],
      chapters: [
        { id: 'lld-patterns-creational', title: 'Creational patterns', lessons: byCategory('creational') },
        { id: 'lld-patterns-structural', title: 'Structural patterns', lessons: byCategory('structural') },
        { id: 'lld-patterns-behavioral', title: 'Behavioral patterns', lessons: byCategory('behavioral') },
      ].filter((c) => c.lessons.length),
      track: 'lld',
    };
    const uncategorised = patterns.filter((p) => !['creational', 'structural', 'behavioral'].includes(p.lld?.category));
    if (uncategorised.length) warn(`patterns without a category: ${uncategorised.map((p) => p.id).join(', ')}`);

    const titles = {
      'ood-problems': 'From the System Design Primer',
      'ood-supp-problems': 'Classic OOD problems (written for this site)',
      'lld-problems-easy': 'Easy problems',
      'lld-problems-medium': 'Medium problems',
      'lld-problems-hard': 'Hard problems',
    };
    const problemsModule = {
      id: 'lld-problems',
      slug: 'lld-problems',
      title: 'LLD Interview Problems',
      summary: 'Object-oriented design and machine-coding problems with requirements, class diagrams and Python solutions, from easy to hard.',
      why: 'Practising full problems is how the foundations and patterns turn into interview answers.',
      outcomes: ['Turn requirements into classes, relationships and patterns', 'Handle concurrency and extensibility in a design', 'Explain and defend a design under time pressure'],
      chapters: problemChapters.map((c) => ({ ...c, title: titles[c.id] || c.title })),
      track: 'lld',
    };
    ood.track = 'lld';
    // LLD modules come after every System Design module (each track is numbered on its own).
    const i = modules.indexOf(ood);
    modules.splice(i, 1);
    modules.push(ood, patternsModule, problemsModule);
  }
  for (const m of modules) m.track = m.track || 'system-design';

  // --- System Design problems: worked problems grouped by difficulty ------------------------
  if (sdProblems) {
    const supp = take(sdProblems, 'sd-supp-problems');
    if (supp) {
      const sorted = [...supp.lessons].sort((a, b) => (LEVEL_ORDER[a.difficulty] ?? 1) - (LEVEL_ORDER[b.difficulty] ?? 1) || a.title.localeCompare(b.title));
      const groups = [
        ['sd-supp-beginner', 'More worked problems: beginner', 'beginner'],
        ['sd-supp-intermediate', 'More worked problems: intermediate', 'intermediate'],
        ['sd-supp-advanced', 'More worked problems: advanced', 'advanced'],
      ].map(([id, title, level]) => ({ id, title, lessons: sorted.filter((l) => (l.difficulty || 'intermediate') === level) })).filter((c) => c.lessons.length);
      const at = sdProblems.chapters.findIndex((c) => c.id === 'sd-more-practice');
      sdProblems.chapters.splice(at < 0 ? sdProblems.chapters.length : at, 0, ...groups);
    }
    for (const c of sdProblems.chapters) if (c.id === 'sd-problems') c.title = 'Worked problems from the primer';
    const extra = sdProblems.chapters.filter((c) => c.id.startsWith('sd-supp-')).reduce((a, c) => a + c.lessons.length, 0);
    sdProblems.summary = `The primer's eight worked problems with full solutions, then ${extra} more worked problems written for this site, grouped by difficulty, and further practice questions.`;
  }

  // --- Paths: each belongs to one track and contains only that track's items ----------------
  const trackOfId = new Map(modules.flatMap((m) => m.chapters.flatMap((c) => c.lessons.map((l) => [l.id, m.track]))));
  const idsOf = (track) => modules.filter((m) => m.track === track).flatMap((m) => m.chapters.flatMap((c) => c.lessons.map((l) => l.id)));
  for (const p of paths) {
    p.track = p.id === 'low-level-design' ? 'lld' : 'system-design';
    if (p.lessons === '*') p.lessons = idsOf(p.track);
    else p.lessons = p.lessons.filter((id) => trackOfId.get(id) === p.track || !trackOfId.has(id));
  }
  const complete = paths.find((p) => p.id === 'complete');
  if (complete) complete.objectives = ['Cover every System Design topic in a prerequisite-respecting order', 'Go deeper with the in-depth topic lessons', 'Solve every worked system design problem'];
  const interview = paths.find((p) => p.id === 'interview');
  if (interview) interview.audience = 'Candidates preparing for system design interviews.';

  const lld = paths.find((p) => p.id === 'low-level-design');
  if (lld) {
    lld.title = 'Complete Low-Level Design';
    lld.lessons = idsOf('lld');
  }
  const essentialPatterns = ['singleton', 'factorymethod', 'builder', 'adapter', 'decorator', 'facade', 'strategy', 'observer', 'state', 'command'].map((p) => `lld-pattern-${p}`);
  const lldProblems = modules.find((m) => m.id === 'lld-problems');
  const pick = (chapterId, n) => (lldProblems?.chapters.find((c) => c.id === chapterId)?.lessons || []).slice(0, n).map((l) => l.id);
  const lldIds = new Set(idsOf('lld'));
  paths.push({
    id: 'lld-interview',
    title: 'LLD Interview Essentials',
    audience: 'Candidates with an LLD or machine-coding round coming up soon.',
    objectives: ['Refresh OOP and SOLID', 'Learn the ten patterns interviews use most', 'Solve a ladder of problems from easy to hard'],
    difficulty: 'Intermediate',
    lessons: [
      ...(ood ? ood.chapters.flatMap((c) => c.lessons.map((l) => l.id)) : []),
      ...essentialPatterns,
      ...pick('ood-problems', 6),
      ...pick('lld-problems-easy', 4),
      ...pick('lld-problems-medium', 6),
      ...pick('lld-problems-hard', 3),
    ].filter((id, i, a) => lldIds.has(id) && a.indexOf(id) === i),
    extras: ['flashcards'],
    track: 'lld',
  });
}
