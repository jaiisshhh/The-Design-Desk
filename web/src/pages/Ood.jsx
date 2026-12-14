import { Link } from 'react-router';
import { Boxes, Clock, FileQuestion, CircleCheck, TriangleAlert, Puzzle, Shapes, ExternalLink, Map as MapIcon, ArrowRight, Layers } from 'lucide-react';
import { oodItems, catalog, getItem, modulesOf, itemsOf, activePathFor } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { DifficultyBadge, StatusIcon, SupplementaryBadge, ProgressBar, useDocumentTitle } from '../components/common/ui.jsx';
import { BookmarkButton, LLD_CREDIT, LLD_REPO_URL } from '../components/learning/LessonParts.jsx';
import { statusOf, scopeProgress, recommendNext, formatMinutes } from '../services/stats.js';

const LEVELS = [
  ['easy', 'Easy'],
  ['medium', 'Medium'],
  ['hard', 'Hard'],
];
const CATEGORIES = [
  ['creational', 'Creational'],
  ['structural', 'Structural'],
  ['behavioral', 'Behavioral'],
];
const ISSUE_LABEL = { missing: 'No example code', broken: 'Example does not run', flawed: 'Example has flaws' };

export default function Ood() {
  useDocumentTitle('Low-Level Design');
  const { progress } = useProgress();
  const lldModules = modulesOf('lld');
  const lldAll = itemsOf('lld').map((i) => i.id);
  const overall = scopeProgress(progress, lldAll, getItem);
  const path = activePathFor(progress, 'lld');
  const next = recommendNext(progress, path.lessons, getItem);
  const primer = oodItems.filter((p) => !p.lld);
  const lldProblems = oodItems.filter((p) => p.lld?.kind === 'problem');
  const patterns = oodItems.filter((p) => p.lld?.kind === 'pattern');
  const lessons = catalog.items.filter((i) => i.type === 'lesson' && i.origin === 'awesome-lld');
  const patternsIndex = lessons.find((i) => i.lld?.kind === 'patterns-index');
  const oop = lessons.filter((i) => i.lld?.kind === 'oop');
  const overview = getItem('ood-overview');

  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Track · Low-Level Design</div>
        <h1>Low-Level Design (object-oriented design)</h1>
        <p>
          Interview problems with class diagrams and Python solutions, the design patterns they rely on, and the OOP building blocks underneath. The primer's object-oriented design
          problems come first, followed by {lldProblems.length} problems and {patterns.length} patterns from awesome-low-level-design.
        </p>
        <div className="btn-row" style={{ marginTop: 12 }}>
          {next && (
            <Link className="btn btn-primary btn-sm" to={next.route}>
              {overall.completed || overall.inProgress ? 'Continue' : 'Start'}: {next.title} <ArrowRight />
            </Link>
          )}
          <Link className="btn btn-sm" to="/roadmap/lld">
            <MapIcon /> LLD roadmap
          </Link>
        </div>
      </header>
      <section className="section" aria-labelledby="lld-modules">
        <h2 id="lld-modules" style={{ fontSize: 20, marginBottom: 10 }}>
          The LLD track
        </h2>
        <p className="muted" style={{ fontSize: 14, marginBottom: 12 }}>
          A separate track from System Design, with its own modules, <Link to="/paths">learning paths</Link> and roadmap. {overall.completed} of {overall.total} items complete.
        </p>
        <div className="grid grid-3">
          {lldModules.map((m) => {
            const pr = scopeProgress(progress, m.itemIds, getItem);
            return (
              <Link key={m.id} to={`/learn/${m.slug}`} className="card card-link module-tile">
                <div className="module-tile-num">{m.number}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="card-title">{m.title}</div>
                  <div className="card-sub">{m.summary}</div>
                  <div className="card-meta">
                    <span>
                      <Layers /> {m.itemIds.length} items
                    </span>
                    <span>
                      <Clock /> {formatMinutes(m.readingMinutes)}
                    </span>
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <ProgressBar value={pr.pct} label={`${pr.completed}/${pr.total}`} />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
      <div className="callout" style={{ marginBottom: 18 }}>
        <Boxes aria-hidden="true" />
        <span>
          New to LLD? Start with the <Link to={oop[0]?.route || '/learn'}>OOP building blocks</Link>, then the <Link to={patterns[0]?.route || '/learn'}>design patterns</Link>, then
          work through the problems from easy to hard. Python code is shown, never executed.
        </span>
      </div>

      <section className="section" aria-labelledby="ood-primer">
        <h2 id="ood-primer" style={{ fontSize: 20, marginBottom: 10 }}>
          From the System Design Primer
        </h2>
        {overview && (
          <p className="muted" style={{ fontSize: 14, marginBottom: 12 }}>
            Overview lesson: <Link to={overview.route}>{overview.title}</Link>. The primer marks this section as <em>under development</em>; where an implementation leaves methods as
            stubs, the page says so.
          </p>
        )}
        <div className="grid grid-3">
          {primer.map((p) => (
            <ProblemCard key={p.id} p={p} status={statusOf(progress, p.id)} />
          ))}
          {catalog.oodUnsolved.map((u) => (
            <article key={u.title} className="card" style={{ borderStyle: 'dashed' }}>
              <h3 className="card-title" style={{ fontSize: 16 }}>
                {u.title}
              </h3>
              <p className="card-sub">{u.status}</p>
              {u.supplementaryRoute && (
                <p className="card-sub">
                  A supplementary solution written for this platform is available: <Link to={u.supplementaryRoute}>Design a Circular Array</Link>.
                </p>
              )}
              <div className="card-meta">
                <span className="badge badge-outline">
                  <FileQuestion /> No solution in repository
                </span>
              </div>
            </article>
          ))}
        </div>
      </section>

      {lldProblems.length > 0 && (
        <section className="section" aria-labelledby="ood-lld">
          <h2 id="ood-lld" style={{ fontSize: 20, marginBottom: 10 }}>
            LLD interview problems
          </h2>
          <SourceLine />
          {LEVELS.map(([level, label]) => {
            const list = lldProblems.filter((p) => p.lld.level === level);
            if (!list.length) return null;
            return (
              <div key={level} style={{ marginTop: 18 }}>
                <h3 style={{ fontSize: 16, marginBottom: 10 }}>
                  {label} <span className="faint">({list.length})</span>
                </h3>
                <div className="grid grid-3">
                  {list.map((p) => (
                    <ProblemCard key={p.id} p={p} status={statusOf(progress, p.id)} />
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {patterns.length > 0 && (
        <section className="section" aria-labelledby="ood-patterns">
          <h2 id="ood-patterns" style={{ fontSize: 20, marginBottom: 10 }}>
            <Puzzle className="inline-icon" /> Design patterns in Python
          </h2>
          <p className="muted" style={{ fontSize: 14, marginBottom: 12 }}>
            Each page pairs a note written for this site <SupplementaryBadge title="The explanation is written for The Design Desk; the example code is from awesome-low-level-design." />{' '}
            with the upstream example code, shown unmodified.
            {patternsIndex && (
              <>
                {' '}
                Upstream index: <Link to={patternsIndex.route}>{patternsIndex.title}</Link>.
              </>
            )}
          </p>
          <div className="grid grid-3">
            {CATEGORIES.map(([cat, label]) => (
              <div key={cat} className="card">
                <h3 className="card-title" style={{ fontSize: 15 }}>
                  {label}
                </h3>
                <ul className="plain-list" style={{ marginTop: 8 }}>
                  {patterns
                    .filter((p) => p.lld.category === cat)
                    .map((p) => (
                      <li key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <StatusIcon status={statusOf(progress, p.id)} />
                        <Link to={p.route}>{p.title.replace(/ Pattern$/, '')}</Link>
                        {p.lld.knownIssues && !p.fixedVersion && (
                          <span className="badge badge-warning" style={{ height: 20 }} title="See the known issues on the pattern's page">
                            {ISSUE_LABEL[p.lld.knownIssues]}
                          </span>
                        )}
                        {p.fixedVersion && (
                          <span className="badge badge-success" style={{ height: 20 }} title={`${ISSUE_LABEL[p.lld.knownIssues] || 'Upstream example has issues'} upstream; the page adds a version written for this site`}>
                            {p.lld.knownIssues === 'missing' ? 'Example written for this site' : 'Corrected version'}
                          </span>
                        )}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {oop.length > 0 && (
        <section className="section" aria-labelledby="ood-oop">
          <h2 id="ood-oop" style={{ fontSize: 20, marginBottom: 10 }}>
            <Shapes className="inline-icon" /> OOP building blocks
          </h2>
          <ul className="plain-list" style={{ columns: '3 220px' }}>
            {oop.map((l) => (
              <li key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center', breakInside: 'avoid' }}>
                <StatusIcon status={statusOf(progress, l.id)} />
                <Link to={l.route}>{l.title}</Link>
                <span className="faint" style={{ fontSize: 12.5 }}>
                  {l.readingMinutes} min
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function SourceLine() {
  return (
    <p className="muted" style={{ fontSize: 14, marginBottom: 4 }}>
      From{' '}
      <a href={LLD_REPO_URL} target="_blank" rel="noopener noreferrer">
        {LLD_CREDIT} <ExternalLink className="inline-icon" />
      </a>{' '}
      (GPL-3.0), shown unmodified with its class diagrams and Python solutions. Not affiliated with or endorsed by the author.
    </p>
  );
}

function ProblemCard({ p, status }) {
  const lld = Boolean(p.lld);
  return (
    <article className="card">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <StatusIcon status={status} />
        <h3 className="card-title" style={{ fontSize: 16 }}>
          <Link to={p.route} style={{ color: 'var(--text)' }}>
            {p.title}
          </Link>
        </h3>
      </div>
      <p className="card-sub">{lld ? (p.summary || '').split(/(?<=\.)\s/)[0] : (p.constraintsList || []).filter((c) => c.endsWith('?')).slice(0, 2).join(' ')}</p>
      <div className="card-meta">
        <DifficultyBadge level={p.difficulty} />
        <span>
          <Clock /> ~{p.solvingMinutes} min solve
        </span>
        <span>{p.classCount} classes</span>
      </div>
      <div className="card-meta">
        {p.implementation === 'complete' ? (
          <span className="badge badge-success">
            <CircleCheck /> Complete implementation
          </span>
        ) : (
          <span className="badge badge-warning" title={`Stub methods: ${(p.stubMethods || []).join(', ')}`}>
            <TriangleAlert /> Partial — {p.stubMethods.length} stub method{p.stubMethods.length === 1 ? '' : 's'}
          </span>
        )}
      </div>
      <div className="btn-row" style={{ marginTop: 12 }}>
        <Link className="btn btn-sm btn-primary" to={p.route}>
          Open
        </Link>
        <Link className="btn btn-sm" to={`${p.route}?practice=1`}>
          Try first
        </Link>
        <BookmarkButton id={p.id} type="ood" withLabel={false} />
      </div>
    </article>
  );
}
