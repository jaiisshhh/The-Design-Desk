import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router';
import { BookOpen, PenLine, Eye, EyeOff, Lightbulb, CircleCheck, Repeat, Clock, Languages, FileCode, ListChecks, Flag } from 'lucide-react';
import { getItemByRoute, loadItem, neighbours, getItem } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useAsync, useHashScroll } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { CodeBlock } from '../components/markdown/CodeBlock.jsx';
import { LearnLayout } from '../components/learning/LearnLayout.jsx';
import { TocList, useActiveHeading } from '../components/learning/TocRail.jsx';
import { useStudyTimer, StudyTimerWidget } from '../components/learning/StudyTimer.jsx';
import { Breadcrumbs, BookmarkButton, SourceNote, SupplementaryBanner, Prerequisites, PrevNext, ItemLink, NotesPanel } from '../components/learning/LessonParts.jsx';
import { useHighlights, HighlightsPanel, ReadAloud, PrintButton } from '../components/learning/StudyTools.jsx';
import { BoardEditor } from '../components/board/Board.jsx';
import { useRef } from 'react';
import { DifficultyBadge, Loading, Segmented, SupplementaryBadge, Tabs, useDocumentTitle } from '../components/common/ui.jsx';
import { interviewStatus } from './Interview.jsx';
import NotFound from './NotFound.jsx';

export default function Problem({ practice = false }) {
  const { slug } = useParams();
  const item = getItemByRoute(`/interview/${slug}`);
  if (!item) return <NotFound what="interview question" />;
  return <ProblemView key={`${item.id}-${practice}`} item={item} practice={practice} />;
}

function ProblemView({ item, practice }) {
  const { progress, repo } = useProgress();
  const { toast } = useUi();
  const navigate = useNavigate();
  const { data, loading, error } = useAsync(() => loadItem(item.id), [item.id]);
  const iv = progress.interview[item.id];
  const revealed = !practice || Boolean(iv?.solutionRevealedAt && iv?.revealedThisSession) || false;
  const [showSolution, setShowSolution] = useState(!practice);
  const [hints, setHints] = useState(practice ? 0 : 0);
  const timer = useStudyTimer(item.id, { onFlush: practice ? (id, s) => repo.addPracticeTime(id, s) : undefined });
  useDocumentTitle(practice ? `Practice: ${item.title}` : item.title);
  const { prev, next } = neighbours(item.id, progress.activePath);
  const st = interviewStatus(progress, item.id);
  const articleRef = useRef(null);
  const { toolbar } = useHighlights(articleRef, item.id, Boolean(data) && !practice);

  useEffect(() => {
    repo.recordVisit(item.id);
    if (practice) repo.markAttempted(item.id);
  }, [item.id, practice, repo]);

  const steps = data?.steps || [];
  const statementSteps = steps.filter((s) => s.kind === 'overview' || s.kind === 'requirements');
  const solutionSteps = steps.filter((s) => !(s.kind === 'overview' || s.kind === 'requirements'));
  const visibleSteps = showSolution ? steps : statementSteps;
  const toc = useMemo(() => {
    const t = [];
    for (const s of visibleSteps) for (const x of s.toc) if (x.level <= 3) t.push(x);
    if (data?.codeFiles?.length && showSolution) t.push({ id: 'source-code', title: 'Source code files', level: 2 });
    return t;
  }, [visibleSteps, data, showSolution]);
  const ids = useMemo(() => toc.map((t) => t.id), [toc]);
  const active = useActiveHeading(ids);
  useHashScroll(Boolean(data));

  const reveal = () => {
    setShowSolution(true);
    repo.updateInterview(item.id, { solutionRevealedAt: Date.now() });
    toast('Solution revealed — compare it with your notes above.');
  };
  const hideStatementCalc = practice && !showSolution;
  const filter = hideStatementCalc ? (n) => n.properties?.dataPractice !== 'reveal' : undefined;

  const rail = (
    <div className="rail">
      <StudyTimerWidget timer={timer} totalSeconds={progress.lessons[item.id]?.studySeconds || 0} estimateLabel={`Solve ~${item.solvingMinutes} min · review ${item.solutionReviewMinutes} min`} />
      <div>
        <div className="rail-label">On this page</div>
        <TocList toc={toc} active={active} />
      </div>
      <Prerequisites item={item} />
      {!practice && <HighlightsPanel itemId={item.id} containerRef={articleRef} />}
      <div>
        <div className="rail-label">Concepts used in the solution</div>
        <ul className="plain-list">
          {(item.concepts || []).slice(0, 10).map((c) => (
            <li key={c}>
              <ItemLink id={c} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );

  return (
    <LearnLayout currentId={item.id} toc={toc} activeHeading={active} rail={rail}>
      <article className="learn-content">
        <header className="lesson-header">
          <Breadcrumbs trail={[{ label: 'Interview', to: '/interview' }, { label: item.title }]} />
          <h1>{item.title}</h1>
          <div className="item-meta">
            <DifficultyBadge level={item.difficulty} />
            <span>
              <Clock className="inline-icon" /> {item.statementMinutes} min problem reading
            </span>
            <span>~{item.solvingMinutes} min independent solving</span>
            <span>{item.solutionReviewMinutes} min solution review</span>
            <span className={`badge ${st === 'completed' ? 'badge-success' : st === 'attempted' ? 'badge-warning' : 'badge-outline'}`}>{st}</span>
          </div>
          <div className="lesson-actions">
            <Segmented
              label="Mode"
              value={practice ? 'practice' : 'read'}
              onChange={(v) => navigate(v === 'practice' ? `${item.route}/practice` : item.route)}
              options={[
                { value: 'read', label: 'Read solution', icon: BookOpen },
                { value: 'practice', label: 'Practice mode', icon: PenLine },
              ]}
            />
            <BookmarkButton id={item.id} type="problem" />
            <button className={`btn btn-sm ${iv?.revisit ? 'is-active' : ''}`} aria-pressed={Boolean(iv?.revisit)} onClick={() => repo.updateInterview(item.id, { revisit: !iv?.revisit })}>
              <Flag /> {iv?.revisit ? 'Revisit later ✓' : 'Revisit later'}
            </button>
            <button
              className={`btn btn-sm ${st === 'completed' ? 'btn-success' : ''}`}
              onClick={() => {
                if (st === 'completed') {
                  repo.markLessonIncomplete(item.id);
                  repo.updateInterview(item.id, { status: 'attempted' });
                } else {
                  repo.markLessonComplete(item.id);
                  repo.updateInterview(item.id, { status: 'completed' });
                  toast('Problem marked as completed');
                }
              }}
            >
              <CircleCheck /> {st === 'completed' ? 'Completed' : 'Mark completed'}
            </button>
          </div>
          <div className="lesson-timer-mobile">
            <StudyTimerWidget timer={timer} totalSeconds={progress.lessons[item.id]?.studySeconds || 0} />
          </div>
          <SourceNote item={item} />
          <div className="btn-row" style={{ marginTop: 10 }}>
            <ReadAloud containerRef={articleRef} />
            <PrintButton />
            <Link className="btn btn-sm" to="/mock">
              Mock interview
            </Link>
          </div>
          {data?.translationDocId && (
            <div className="source-note">
              <Languages className="inline-icon" /> Also available in <Link to={`/docs/${data.translationDocId}`}>简体中文 (Simplified Chinese)</Link>.
            </div>
          )}
        </header>

        <SupplementaryBanner item={item} />
        {loading && <Loading label="Loading problem…" />}
        {error && <p className="callout callout-warning">Could not load this problem.</p>}
        {data && (
          <div ref={articleRef}>
            {practice && (
              <div className="callout callout-info" style={{ marginBottom: 18 }}>
                <PenLine aria-hidden="true" />
                <span>
                  <strong>Practice mode.</strong> The problem statement, use cases and assumptions are shown below. Usage calculations and the solution (high-level design, core
                  components, scaling) stay hidden until you reveal them. Your notes are saved in this browser.
                </span>
              </div>
            )}
            {statementSteps.map((s) => (
              <div key={s.id} className="problem-step">
                <HastRenderer nodes={s.body} filter={filter} />
              </div>
            ))}
            {hideStatementCalc && (
              <p className="muted" style={{ fontSize: 13.5 }}>
                <EyeOff className="inline-icon" /> The original "Calculate usage" estimates are hidden — try them yourself (the <Link to="/toolkit/capacity">capacity calculator</Link> can help).
              </p>
            )}

            {practice && <PracticePanel item={item} data={data} hints={hints} setHints={setHints} showSolution={showSolution} onReveal={reveal} />}

            {showSolution &&
              solutionSteps.map((s) => (
                <div key={s.id} className="problem-step">
                  <HastRenderer nodes={s.body} />
                </div>
              ))}

            {showSolution && data.codeFiles?.length > 0 && <CodeFiles files={data.codeFiles} />}

            {!practice && (
              <div className="supp" style={{ marginTop: 28 }}>
                <div className="supp-header">
                  <PenLine aria-hidden="true" /> Want to attempt this first?
                </div>
                <p style={{ fontSize: 14 }}>
                  Switch to <Link to={`${item.route}/practice`}>practice mode</Link> to work through the problem with the solution hidden, a timer, a requirements checklist and notes.
                </p>
              </div>
            )}
          </div>
        )}
        {toolbar}
        <footer className="lesson-footer">
          <PrevNext prev={prev} next={next} />
        </footer>
      </article>
    </LearnLayout>
  );
}

function PracticePanel({ item, hints, setHints, showSolution, onReveal }) {
  const { progress, repo } = useProgress();
  const iv = progress.interview[item.id] || {};
  const checklist = iv.checklist || {};
  const [design, setDesign] = useState(iv.design || '');
  useEffect(() => {
    const t = setTimeout(() => design !== (iv.design || '') && repo.updateInterview(item.id, { design }), 600);
    return () => clearTimeout(t);
  }, [design]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = Math.max(hints, iv.hintsRevealed || 0);
  return (
    <section className="practice-panel" aria-label="Practice workspace">
      <div className="practice-grid">
        <div className="card">
          <div className="supp-header">
            <ListChecks aria-hidden="true" /> Requirements checklist
          </div>
          <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
            Tick each in-scope use case once your design handles it (from the original "use cases" list).
          </p>
          <div style={{ display: 'grid', gap: 6 }}>
            {item.useCases.map((u, i) => (
              <label key={i} className="checkbox">
                <input type="checkbox" checked={Boolean(checklist[i])} onChange={(e) => repo.updateInterview(item.id, { checklist: { ...checklist, [i]: e.target.checked } })} />
                <span>{u}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="supp-header">
            <Lightbulb aria-hidden="true" /> Hints
            <SupplementaryBadge title="Hints are the names of the core use cases the original solution designs for, revealed one at a time." />
          </div>
          {item.hints.length ? (
            <>
              <ol className="hint-list">
                {item.hints.slice(0, shown).map((h, i) => (
                  <li key={i}>Design for: {h.replace(/^Use case:\s*/i, '')}</li>
                ))}
              </ol>
              {shown < item.hints.length ? (
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setHints(shown + 1);
                    repo.updateInterview(item.id, { hintsRevealed: shown + 1 });
                  }}
                >
                  <Lightbulb /> Reveal hint {shown + 1} of {item.hints.length}
                </button>
              ) : (
                <p className="muted" style={{ fontSize: 13 }}>
                  All hints revealed.
                </p>
              )}
            </>
          ) : (
            <p className="muted">No hints available for this problem.</p>
          )}
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        <div className="supp-header">
          <PenLine aria-hidden="true" /> Drawing board
        </div>
        <BoardEditor value={progress.boards[`practice:${item.id}`]} onChange={(b) => repo.saveBoard(`practice:${item.id}`, b)} title={`Practice: ${item.title}`} />
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <div className="supp-header">
          <PenLine aria-hidden="true" /> Architecture notes
        </div>
        <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
          Sketch components and connections in text, e.g. <code>Client → DNS → LB → Web → Write API → SQL</code>. Saved automatically.
        </p>
        <textarea className="textarea mono" style={{ minHeight: 160, fontFamily: 'var(--font-mono)', fontSize: 13 }} value={design} onChange={(e) => setDesign(e.target.value)} aria-label="Architecture planning area" />
      </div>
      <div style={{ marginTop: 14 }}>
        <NotesPanel id={`practice:${item.id}`} label="Practice notes" placeholder="Capacity estimates, API, data model, bottlenecks, trade-offs…" />
      </div>
      <div className="reveal-bar">
        {!showSolution ? (
          <>
            <span>When you're ready, compare your design with the original solution.</span>
            <button className="btn btn-primary" onClick={onReveal}>
              <Eye /> Reveal solution
            </button>
          </>
        ) : (
          <span>
            <Eye className="inline-icon" /> Solution revealed below. Your checklist, plan and notes above stay visible for comparison.
          </span>
        )}
      </div>
    </section>
  );
}

function CodeFiles({ files }) {
  const [tab, setTab] = useState(files[0].name);
  const f = files.find((x) => x.name === tab) || files[0];
  return (
    <section className="code-files" id="source-code">
      <h2 className="code-files-title">
        <FileCode className="inline-icon" /> Source code files
      </h2>
      <p className="muted" style={{ fontSize: 13.5, margin: '4px 0 10px' }}>
        Original Python files shipped with this solution. Shown as-is (not executed, not modernized).
      </p>
      <Tabs tabs={files.map((x) => ({ id: x.name, label: x.name }))} value={tab} onChange={setTab} label="Source files" panels />
      <div role="tabpanel" id={`panel-${f.name}`} aria-labelledby={`tab-${f.name}`}>
        <CodeBlock node={f.code} fileName={f.path} download={f.download} defaultExpanded />
      </div>
    </section>
  );
}
