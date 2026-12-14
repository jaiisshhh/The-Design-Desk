import { Link, useNavigate } from 'react-router';
import {
  ArrowRight, Map as MapIcon, MessageSquare, Play, Clock, Layers, BookOpen, Image as ImageIcon, Library, Brain, Repeat, Video, FileText, BookMarked, Newspaper,
  GraduationCap, Target, Sparkles, History, Compass, Boxes, Network,
} from 'lucide-react';
import { modules, paths, stats, getItem, getModule, problemItems, catalog, TRACKS, itemsOf, modulesOf, activePathFor } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, recommendNext, formatMinutes, humanSeconds } from '../services/stats.js';
import { DifficultyBadge, ProgressBar, Ring, useDocumentTitle } from '../components/common/ui.jsx';

export default function Home() {
  useDocumentTitle(null);
  const { progress, repo } = useProgress();
  const navigate = useNavigate();
  const path = activePathFor(progress, 'system-design');
  const sdModules = modulesOf('system-design');
  const all = catalog.items.map((i) => i.id);
  const overall = scopeProgress(progress, all, getItem);
  const pathProg = scopeProgress(progress, path.lessons, getItem);
  const last = progress.lastVisited ? getItem(progress.lastVisited.itemId) : null;
  const started = Boolean(last) || overall.completed > 0;
  const next = recommendNext(progress, path.lessons, getItem);
  const first = getItem(path.lessons[0]);
  const recent = [...new Set([...progress.sessions].reverse().map((s) => s.itemId))].slice(0, 4).map(getItem).filter(Boolean);
  const studySeconds = Object.values(progress.lessons).reduce((a, l) => a + (l.studySeconds || 0), 0);
  const featured = ['sd-scaling-aws', 'sd-pastebin', 'sd-web-crawler', 'sd-twitter'].map(getItem);

  const statTiles = [
    { label: 'Modules', value: stats.modules },
    { label: 'Chapters', value: stats.chapters },
    { label: 'Lessons', value: stats.lessons, hint: `${stats.primerLessons} from the primer + ${stats.supplementaryLessons} supplementary + ${stats.lessons - stats.primerLessons - stats.supplementaryLessons} low-level design` },
    { label: 'Interview questions', value: stats.systemDesignProblems + stats.additionalQuestions, hint: `${stats.systemDesignProblems - (stats.supplementaryProblems || 0)} from the primer + ${stats.supplementaryProblems || 0} supplementary worked + ${stats.additionalQuestions} listed` },
    { label: 'Full solutions', value: stats.systemDesignSolutions + stats.oodSolutions + (stats.lldProblems || 0), hint: `${stats.systemDesignSolutions} system design + ${stats.oodSolutions} OOD (${(stats.supplementaryProblems || 0) + (stats.supplementaryOod || 0)} supplementary) + ${stats.lldProblems || 0} low-level design` },
    { label: 'Diagrams', value: stats.diagrams },
    { label: 'External resources', value: stats.externalResources },
    { label: 'Flashcards', value: stats.flashcards + (stats.supplementaryFlashcards || 0), hint: `${stats.flashcards} original Anki + ${stats.supplementaryFlashcards || 0} supplementary` },
    { label: 'Est. study hours', value: Math.round(stats.totalStudyMinutes / 60), hint: `${Math.round(stats.totalReadingMinutes / 60)} h reading + practice` },
  ];

  return (
    <div className="page home">
      <section className="hero">
        <div className="hero-main">
          <div className="eyebrow">Structured curriculum · built on the System Design Primer</div>
          <h1>Master System Design, One Concept at a Time.</h1>
          <p className="hero-lead">
            Every topic, diagram, interview question and solution from the open-source System Design Primer — reorganized into a
            prerequisite-ordered roadmap with time estimates, practice mode, flashcards and progress tracking.
          </p>
          <div className="btn-row hero-actions">
            {started && last ? (
              <Link className="btn btn-primary btn-lg" to={last.route}>
                <Play /> Continue: {last.title.length > 34 ? `${last.title.slice(0, 32)}…` : last.title}
              </Link>
            ) : (
              <Link className="btn btn-primary btn-lg" to={first.route}>
                <Play /> Start learning
              </Link>
            )}
            <Link className="btn btn-lg" to="/roadmap">
              <MapIcon /> Explore roadmap
            </Link>
            <Link className="btn btn-lg" to="/topics">
              <Compass /> Topic map
            </Link>
            <Link className="btn btn-lg" to="/interview">
              <MessageSquare /> Practice interview questions
            </Link>
          </div>
        </div>
        <aside className="hero-side card" aria-label="Your progress">
          {started ? (
            <>
              <div className="hero-side-head">
                <Ring value={overall.pct} size={56} />
                <div>
                  <div style={{ fontWeight: 650 }}>{overall.completed} of {overall.total} items complete</div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {humanSeconds(studySeconds)} studied · {formatMinutes(pathProg.remainingMinutes)} left in “{path.title}”
                  </div>
                </div>
              </div>
              {next && (
                <Link to={next.route} className="next-up">
                  <span className="eyebrow">Recommended next</span>
                  <span className="next-up-title">{next.title}</span>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    {next.readingMinutes} min read · <DifficultyBadge level={next.difficulty} />
                  </span>
                </Link>
              )}
            </>
          ) : (
            <>
              <div className="hero-side-title">
                <GraduationCap aria-hidden="true" /> New here? Start in three steps
              </div>
              <ol className="steps">
                <li>
                  <strong>Pick a path</strong> — complete mastery, beginner, interview prep or quick revision.
                </li>
                <li>
                  <strong>Follow the roadmap</strong> — each lesson lists its prerequisites and reading time.
                </li>
                <li>
                  <strong>Practise</strong> — attempt the worked problems in practice mode before revealing the solutions, then try a timed mock interview.
                </li>
              </ol>
              <Link className="btn btn-sm" to="/paths">
                Choose a learning path <ArrowRight />
              </Link>
            </>
          )}
        </aside>
      </section>

      <section className="stat-grid home-stats" aria-label="Platform statistics (calculated from the content)">
        {statTiles.map((s) => (
          <div className="stat" key={s.label} title={s.hint}>
            <span className="stat-value">{s.value}</span>
            <span className="stat-label">{s.label}</span>
          </div>
        ))}
      </section>

      {started && (
        <section className="section">
          <div className="section-head">
            <div>
              <h2>Continue where you left off</h2>
              <p>Picked up from your progress in this browser.</p>
            </div>
            <Link to="/dashboard" className="btn btn-sm">
              Open dashboard <ArrowRight />
            </Link>
          </div>
          <div className="grid grid-3">
            {last && (
              <Link to={last.route} className="card card-link">
                <div className="eyebrow">
                  <History className="inline-icon" /> Last visited
                </div>
                <div className="card-title" style={{ marginTop: 6 }}>
                  {last.title}
                </div>
                <div className="card-sub">Module {modules.find((m) => m.id === last.moduleId)?.number}: {modules.find((m) => m.id === last.moduleId)?.title}</div>
              </Link>
            )}
            <div className="card">
              <div className="eyebrow">Overall</div>
              <div style={{ marginTop: 10 }}>
                <ProgressBar value={overall.pct} label={`${overall.completed}/${overall.total} items`} />
              </div>
              <div style={{ marginTop: 12 }}>
                <ProgressBar value={pathProg.pct} label={path.title} />
              </div>
            </div>
            <div className="card">
              <div className="eyebrow">Recently studied</div>
              {recent.length ? (
                <ul className="plain-list" style={{ marginTop: 8 }}>
                  {recent.map((r) => (
                    <li key={r.id}>
                      <Link to={r.route}>{r.title}</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted" style={{ fontSize: 13.5, marginTop: 8 }}>
                  Study time appears here once the lesson timer has recorded some activity.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <div>
            <h2>The System Design roadmap</h2>
            <p>
              {sdModules.length} modules in a deliberate order (low-level design has its own <Link to="/roadmap/lld">LLD roadmap</Link>). Each one tells you why it matters, what it builds on and what comes next. Modules marked “Supplementary” were written
              for this platform to cover topics the primer does not.
            </p>
          </div>
          <Link to="/roadmap" className="btn btn-sm">
            Interactive roadmap <ArrowRight />
          </Link>
        </div>
        <ol className="module-timeline">
          {sdModules.map((m, i) => {
            const pr = scopeProgress(progress, m.itemIds, getItem);
            const nextMod = sdModules[i + 1];
            const firstOpen = m.itemIds.map(getItem).find((it) => progress.lessons[it.id]?.status !== 'completed') || getItem(m.itemIds[0]);
            return (
              <li key={m.id} className="module-row">
                <div className="module-num" aria-hidden="true">
                  {m.number}
                </div>
                <div className="card module-card">
                  <div className="module-card-head">
                    <div>
                      <h3>
                        <Link to={`/learn/${m.slug}`}>{m.title}</Link>
                        {m.supplementary && (
                          <span className="badge badge-supplementary" style={{ marginLeft: 8, verticalAlign: 'middle' }}>
                            Supplementary
                          </span>
                        )}
                      </h3>
                      <p className="muted">{m.summary}</p>
                    </div>
                    <div className="module-card-cta">
                      <Link className={`btn btn-sm ${pr.completed > 0 && pr.pct < 100 ? 'btn-primary' : ''}`} to={firstOpen.route}>
                        {pr.pct === 100 ? 'Review' : pr.completed > 0 || pr.inProgress > 0 ? 'Continue' : 'Start'} <ArrowRight />
                      </Link>
                    </div>
                  </div>
                  <div className="module-facts">
                    <div>
                      <span className="fact-label">Why</span> {m.why}
                    </div>
                    {m.outcomes?.length > 0 && (
                      <div>
                        <span className="fact-label">You will</span> {m.outcomes.join(' · ')}
                      </div>
                    )}
                    {m.prerequisiteModules.length > 0 && (
                      <div>
                        <span className="fact-label">Builds on</span>{' '}
                        {m.prerequisiteModules.map((id, k) => {
                          const pm = getModule(id);
                          return (
                            <span key={id}>
                              {k > 0 && ', '}
                              <Link to={`/learn/${pm.slug}`}>
                                {pm.number}. {pm.title}
                              </Link>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {nextMod && (
                      <div>
                        <span className="fact-label">Next</span> {nextMod.number}. {nextMod.title}
                      </div>
                    )}
                  </div>
                  <div className="card-meta">
                    <DifficultyBadge level={m.difficulty} />
                    <span>
                      <Layers /> {m.itemIds.length} items
                    </span>
                    <span>
                      <Clock /> {formatMinutes(m.readingMinutes)} reading · {formatMinutes(m.studyMinutes)} study
                    </span>
                    <span style={{ flex: '1 1 140px', minWidth: 120 }}>
                      <ProgressBar value={pr.pct} showLabel={false} />
                    </span>
                    <span className="tabular">{pr.pct}%</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Two separate tracks</h2>
            <p>System Design and Low-Level Design are learned separately: each has its own modules, roadmap, learning paths and progress.</p>
          </div>
          <Link to="/paths" className="btn btn-sm">
            All learning paths <ArrowRight />
          </Link>
        </div>
        <div className="grid grid-2">
          {['system-design', 'lld'].map((track) => {
            const t = TRACKS[track];
            const ids = itemsOf(track).map((i) => i.id);
            const pr = scopeProgress(progress, ids, getItem);
            const tp = activePathFor(progress, track);
            const tnext = recommendNext(progress, tp.lessons, getItem);
            return (
              <div key={track} className="card track-card">
                <div className="path-card-head">
                  {track === 'lld' ? <Boxes aria-hidden="true" /> : <Network aria-hidden="true" />}
                  <span className="badge badge-outline">{modulesOf(track).length} modules</span>
                </div>
                <h3 className="card-title">{t.title}</h3>
                <p className="card-sub">
                  {track === 'lld'
                    ? 'OOP and SOLID, the 22 design patterns with code, and over 50 LLD interview problems with class diagrams and Python solutions.'
                    : 'The System Design Primer, in-depth lessons on every core topic, and worked interview problems from beginner to advanced.'}
                </p>
                <div className="card-meta">
                  <span>{ids.length} items</span>
                  <span>
                    Active path: <Link to={`/paths/${tp.id}`}>{tp.title}</Link>
                  </span>
                </div>
                <div style={{ marginTop: 10 }}>
                  <ProgressBar value={pr.pct} label={`${pr.completed}/${pr.total} complete`} />
                </div>
                <div className="btn-row" style={{ marginTop: 12 }}>
                  {tnext && (
                    <Link className="btn btn-sm btn-primary" to={tnext.route}>
                      {pr.completed || pr.inProgress ? 'Continue' : 'Start'} <ArrowRight />
                    </Link>
                  )}
                  <Link className="btn btn-sm" to={t.roadmap}>
                    <MapIcon /> Roadmap
                  </Link>
                  <Link className="btn btn-sm btn-ghost" to={t.home}>
                    Open track
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Interview practice</h2>
            <p>
              {problemItems.length} worked system design problems ({problemItems.filter((p) => !p.supplementary).length} from the primer, the rest written for this site), with practice mode that hides the solution until you are ready.
            </p>
          </div>
          <Link to="/interview" className="btn btn-sm">
            All questions <ArrowRight />
          </Link>
        </div>
        <div className="grid grid-4">
          {featured.map((p) => (
            <Link key={p.id} to={p.route} className="card card-link problem-mini">
              <img src={p.diagrams?.[0]?.src} alt="" loading="lazy" className="problem-mini-img" />
              <div className="card-title">{p.title}</div>
              <div className="card-meta">
                <DifficultyBadge level={p.difficulty} />
                <span>
                  <Clock /> ~{p.solvingMinutes} min to solve
                </span>
              </div>
              <div className="card-sub" style={{ fontSize: 12.5 }}>
                Concepts: {(p.concepts || []).slice(0, 3).map((c) => getItem(c)?.title).join(', ')}
              </div>
              <div className="card-sub" style={{ fontSize: 12.5 }}>
                Prerequisites: {p.prerequisites.length} lessons
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Revision & resources</h2>
            <p>Quick access to everything you will want to come back to.</p>
          </div>
        </div>
        <div className="grid grid-4 resource-tiles">
          <Tile to="/revision" icon={Repeat} title="Cheat sheets" text={`${stats.glossaryTerms} primer definitions, ${stats.supplementaryGlossaryTerms || 0} supplementary glossary terms and every comparison table`} />
          <Tile to="/flashcards" icon={Brain} title="Flashcards" text={`${stats.flashcards} original Anki cards + ${stats.supplementaryFlashcards || 0} supplementary, with spaced repetition`} />
          <Tile to="/revision#diagrams" icon={ImageIcon} title="Architecture diagrams" text={`${stats.diagrams} original diagrams, zoomable`} />
          <Tile to="/resources?type=article" icon={Newspaper} title="Articles & blogs" text={`${(stats.resourceTypes?.article || 0) + (stats.resourceTypes?.['engineering-blog'] || 0) + (stats.resourceTypes?.architecture || 0)} articles, architectures and engineering blogs`} />
          <Tile to="/resources?type=paper" icon={FileText} title="Research papers" text={`${stats.resourceTypes?.paper || 0} papers (Dynamo, Bigtable, Spanner…)`} />
          <Tile to="/resources?type=video" icon={Video} title="Videos & talks" text={`${stats.resourceTypes?.video || 0} lectures and talks`} />
          <Tile to="/resources?type=book" icon={BookMarked} title="Books & references" text={`${(stats.resourceTypes?.book || 0) + (stats.resourceTypes?.reference || 0) + (stats.resourceTypes?.documentation || 0)} books, references and docs`} />
          <Tile to="/toolkit" icon={Sparkles} title="Toolkit" text="Calculators and interactive simulations" />
        </div>
      </section>
    </div>
  );
}

function Tile({ to, icon: Icon, title, text }) {
  return (
    <Link to={to} className="card card-link tile">
      <Icon aria-hidden="true" />
      <div>
        <div className="card-title">{title}</div>
        <div className="card-sub">{text}</div>
      </div>
    </Link>
  );
}
