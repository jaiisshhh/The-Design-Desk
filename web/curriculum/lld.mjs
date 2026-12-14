// Low-Level Design track: content discovered from the vendored, unmodified copy of
// awesome-low-level-design (GPL-3.0, by Ashish Pratap Singh and contributors) in
// ../../sources/awesome-low-level-design. See sources/README.md and planning/DECISIONS.md D-027.
//
// - 33 LLD problems (problems/*.md + Python solution folder), in the README's easy/medium/hard order
// - 9 OOP concept notes (oop/python/<concept>/README.md)
// - 22 design patterns (design-patterns/python/<pattern>/ code + a supplementary note per pattern
//   in web/supplementary/lld-patterns/<pattern>.md) and the patterns index README
// Item ids are permanent; never derive them from titles.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LLD_ROOT = 'sources/awesome-low-level-design';
export const LLD_REPO = 'https://github.com/ashishps1/awesome-low-level-design';
// The upstream commit the vendored copy was taken from (also recorded in sources/README.md).
export const LLD_COMMIT = '965c735744c4b8c538e986b55557ca9438700fc1';
const ABS = path.join(REPO_ROOT, LLD_ROOT);
const SUPP_PATTERNS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'supplementary', 'lld-patterns');

export const lldWarnings = [];

const read = (rel) => fs.readFileSync(path.join(ABS, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ABS, rel));
const firstHeading = (text) => (/^#\s+(.+?)\s*$/m.exec(text) || [])[1] || null;

// Existing OOD problems that cover the same prompt (shown as "related" both ways).
const OVERLAP = {
  'parking-lot': ['ood-parking-lot'],
  'lru-cache': ['ood-lru-cache'],
  atm: ['ood-x-atm'],
  'elevator-system': ['ood-x-elevator-system'],
  'vending-machine': ['ood-x-vending-machine'],
  'coffee-vending-machine': ['ood-x-vending-machine'],
  'library-management-system': ['ood-x-library-management'],
  'logging-framework': ['ood-x-logger'],
  splitwise: ['ood-x-splitwise'],
  'tic-tac-toe': ['ood-x-tic-tac-toe'],
};
const CONCURRENT = new Set(['parking-lot', 'pub-sub-system', 'logging-framework', 'elevator-system', 'online-auction-system', 'online-stock-brokerage-system', 'digital-wallet-service', 'movie-ticket-booking-system', 'concert-ticket-booking-system', 'ride-sharing-service', 'lru-cache']);

const LEVEL = { easy: 'beginner', medium: 'intermediate', hard: 'advanced' };
const PY_DIR_FALLBACK = {
  'hotel-management-system': 'solutions/python/hotelmanagement',
  'concert-ticket-booking-system': 'solutions/python/concertbookingsystem',
};
const hasPython = (rel) => exists(rel) && fs.readdirSync(path.join(ABS, rel)).some((f) => f.endsWith('.py') && f !== '__init__.py');
const SOLVE_MINUTES = { beginner: 35, intermediate: 45, advanced: 60 };

/** Problems in README order with the README's difficulty group and link text as the title. */
function discoverProblems() {
  if (!exists('README.md')) return [];
  const lines = read('README.md').split('\n');
  const out = [];
  let level = null;
  for (const line of lines) {
    const h = /^###\s+(Easy|Medium|Hard)\s+Problems/i.exec(line);
    if (h) {
      level = h[1].toLowerCase();
      continue;
    }
    if (/^#{1,3}\s/.test(line)) level = null;
    const m = level && /^\s*-\s*\[([^\]]+)\]\((problems\/([a-z0-9-]+)\.md)\)/i.exec(line);
    if (!m) continue;
    const [, linkText, mdRel, slug] = m;
    if (!exists(mdRel)) {
      lldWarnings.push(`README lists ${mdRel}, which is not vendored`);
      continue;
    }
    const md = read(mdRel);
    const py = /\[Python Implementation\]\(\.\.\/(solutions\/python\/[^)]+?)\/?\)/i.exec(md);
    // Use the linked folder if it holds code; upstream links two problems to README-only folders
    // whose code lives in a sibling folder (PY_DIR_FALLBACK).
    const candidates = [py?.[1], PY_DIR_FALLBACK[slug]].filter(Boolean);
    const found = candidates.find((d) => hasPython(d));
    const pyDir = found ? `${LLD_ROOT}/${found}` : null;
    if (!pyDir) lldWarnings.push(`${mdRel}: no vendored Python implementation found`);
    const difficulty = LEVEL[level];
    out.push({
      id: `lld-${slug}`,
      type: 'ood',
      slug: `lld-${slug}`,
      title: linkText.trim(),
      refs: [`file:${LLD_ROOT}/${mdRel}`],
      lld: { kind: 'problem', md: `${LLD_ROOT}/${mdRel}`, pyDir, pyLink: py ? `${LLD_ROOT}/${py[1]}` : null, level },
      difficulty,
      solvingMinutes: SOLVE_MINUTES[difficulty],
      prerequisites: ['oo-principles', ...(difficulty !== 'beginner' ? ['design-patterns'] : []), ...(CONCURRENT.has(slug) && difficulty !== 'beginner' ? ['concurrency-basics'] : [])],
      related: OVERLAP[slug] || [],
      tags: ['interview', 'lld'],
      origin: 'awesome-lld',
    });
  }
  return out;
}

const OOP_ORDER = ['classesandobjects', 'encapsulation', 'abstraction', 'inheritance', 'polymorphism', 'interfaces', 'association', 'aggregation', 'composition'];
function discoverOop() {
  return OOP_ORDER.filter((c) => exists(`oop/python/${c}/README.md`)).map((c) => {
    const rel = `oop/python/${c}/README.md`;
    return {
      id: `lld-oop-${c}`,
      slug: `oop-${c}`,
      title: firstHeading(read(rel)) || c,
      refs: [`file:${LLD_ROOT}/${rel}`],
      lld: { kind: 'oop' },
      difficulty: 'beginner',
      tags: ['lld', 'oop'],
      origin: 'awesome-lld',
    };
  });
}

const PATTERNS = [
  ['creational', ['factory', 'abstractfactory', 'builder', 'prototype', 'singleton']],
  ['structural', ['adapter', 'bridge', 'composite', 'decorator', 'facade', 'flyweight', 'proxy']],
  ['behavioral', ['chainofresponsibility', 'command', 'iterator', 'mediator', 'memento', 'observer', 'state', 'strategy', 'templatemethod', 'visitor']],
];
// Upstream examples with problems the pattern note describes (the code is shown unmodified):
// 'missing' = no code upstream, 'broken' = fails to import or run as shipped, 'flawed' = runs but has bugs.
const KNOWN_ISSUES = {
  visitor: 'missing', flyweight: 'broken', iterator: 'broken', mediator: 'broken', observer: 'broken', singleton: 'broken',
  state: 'flawed', command: 'flawed', memento: 'flawed', composite: 'flawed', templatemethod: 'flawed', chainofresponsibility: 'flawed', builder: 'flawed',
};
const PATTERN_TITLE = {
  factory: 'Factory Method', abstractfactory: 'Abstract Factory', builder: 'Builder', prototype: 'Prototype', singleton: 'Singleton',
  adapter: 'Adapter', bridge: 'Bridge', composite: 'Composite', decorator: 'Decorator', facade: 'Facade', flyweight: 'Flyweight', proxy: 'Proxy',
  chainofresponsibility: 'Chain of Responsibility', command: 'Command', iterator: 'Iterator', mediator: 'Mediator', memento: 'Memento',
  observer: 'Observer', state: 'State', strategy: 'Strategy', templatemethod: 'Template Method', visitor: 'Visitor',
};
function discoverPatterns() {
  const out = [];
  if (exists('design-patterns/python/README.md'))
    out.push({
      id: 'lld-patterns-index',
      slug: 'design-patterns-in-python',
      title: 'Design Patterns in Python: Index',
      refs: [`file:${LLD_ROOT}/design-patterns/python/README.md`],
      lld: { kind: 'patterns-index' },
      difficulty: 'intermediate',
      prerequisites: ['design-patterns'],
      tags: ['lld', 'patterns'],
      origin: 'awesome-lld',
    });
  for (const [category, names] of PATTERNS) {
    for (const name of names) {
      const dir = `design-patterns/python/${name}`;
      if (!exists(dir)) {
        lldWarnings.push(`pattern folder ${dir} not vendored`);
        continue;
      }
      const note = path.join(SUPP_PATTERNS, `${name}.md`);
      const hasNote = fs.existsSync(note);
      if (!hasNote) lldWarnings.push(`no supplementary note for pattern "${name}" (web/supplementary/lld-patterns/${name}.md)`);
      const refs = [...(hasNote ? [`supp:lld-patterns/${name}`] : []), ...(exists(`${dir}/README.md`) ? [`file:${LLD_ROOT}/${dir}/README.md`] : [])];
      out.push({
        id: `lld-pattern-${name}`,
        type: 'ood',
        slug: `pattern-${name}`,
        title: `${PATTERN_TITLE[name] || name} Pattern`,
        refs,
        lld: { kind: 'pattern', codeDir: `${LLD_ROOT}/${dir}`, category, ...(KNOWN_ISSUES[name] ? { knownIssues: KNOWN_ISSUES[name] } : {}) },
        difficulty: category === 'creational' ? 'beginner' : 'intermediate',
        solvingMinutes: 15,
        prerequisites: ['design-patterns'],
        tags: ['lld', 'patterns', category],
        origin: 'awesome-lld',
      });
    }
  }
  return out;
}

/** Add the LLD chapters to the OOD module (renamed "Low-Level Design (OOD)") and a dedicated path. */
export function applyLld(modules, paths) {
  const mod = modules.find((m) => m.id === 'object-oriented-design');
  if (!mod || !fs.existsSync(ABS)) return;
  mod.title = 'Low-Level Design (OOD)';
  mod.summary =
    'Low-level (object-oriented) design: OOP building blocks, SOLID, design patterns with code, concurrency, and over 50 interview problems with class diagrams and Python solutions.';
  mod.why = 'LLD and machine-coding rounds test how you turn requirements into classes, relationships and patterns that survive change.';
  mod.outcomes = [
    'Model classes, responsibilities and relationships for an LLD prompt',
    'Pick and justify design patterns (and know when not to use them)',
    'Write a clean, extensible, thread-aware implementation under time pressure',
  ];
  const problems = discoverProblems();
  const oop = discoverOop();
  const patterns = discoverPatterns();
  const at = (id) => mod.chapters.findIndex((c) => c.id === id);
  const insertAfter = (afterId, chapters) => {
    const i = at(afterId);
    mod.chapters.splice(i >= 0 ? i + 1 : mod.chapters.length, 0, ...chapters.filter((c) => c.lessons.length));
  };
  const fundamentals = at('ood-fundamentals') >= 0 ? 'ood-fundamentals' : 'ood-overview-chapter';
  insertAfter(fundamentals, [
    { id: 'lld-oop', title: 'OOP building blocks', lessons: oop },
    { id: 'lld-patterns', title: 'Design patterns in code', lessons: patterns },
  ]);
  mod.chapters.push(
    ...[
      { id: 'lld-problems-easy', title: 'LLD problems: easy', lessons: problems.filter((p) => p.lld.level === 'easy') },
      { id: 'lld-problems-medium', title: 'LLD problems: medium', lessons: problems.filter((p) => p.lld.level === 'medium') },
      { id: 'lld-problems-hard', title: 'LLD problems: hard', lessons: problems.filter((p) => p.lld.level === 'hard') },
    ].filter((c) => c.lessons.length),
  );
  const allIds = mod.chapters.flatMap((c) => c.lessons.map((l) => l.id));
  paths.push({
    id: 'low-level-design',
    title: 'Low-Level Design',
    audience: 'Candidates preparing for LLD, object-oriented design and machine-coding interviews.',
    objectives: ['Master OOP building blocks and SOLID', 'Recognise and apply the core design patterns', 'Solve LLD problems from easy to hard with class diagrams and working code'],
    difficulty: 'Beginner → Advanced',
    lessons: allIds,
    extras: ['flashcards'],
  });
  const interview = paths.find((p) => p.id === 'interview');
  if (interview && Array.isArray(interview.lessons)) interview.lessons.push(...problems.map((p) => p.id).filter((id) => !interview.lessons.includes(id)));
  const practice = paths.find((p) => p.id === 'problem-practice');
  if (practice && Array.isArray(practice.lessons)) practice.lessons.push(...problems.map((p) => p.id).filter((id) => !practice.lessons.includes(id)));
}

export const lldReadme = `${LLD_ROOT}/README.md`;
