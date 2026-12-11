import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Play, SkipForward, Flag, Swords, Trash2, Eye, Clock } from 'lucide-react';
import { problemItems, getItem, loadItem } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { useAsync } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { BoardEditor } from '../components/board/Board.jsx';
import { DifficultyBadge, EmptyState, Loading, SupplementaryBadge, Tabs, useDocumentTitle } from '../components/common/ui.jsx';
import { MOCK_PHASES, RUBRIC, pickFollowups, mockScore } from '../services/practice.js';
import { formatDuration } from '../services/stats.js';

export default function Mock() {
  const { mockId } = useParams();
  return mockId ? <MockSession key={mockId} mockId={mockId} /> : <MockHome />;
}

function MockHome() {
  useDocumentTitle('Mock interview');
  const { progress, repo } = useProgress();
  const navigate = useNavigate();
  const [problemId, setProblemId] = useState('random');
  const [length, setLength] = useState(45);
  const start = () => {
    const pool = problemItems;
    const pid = problemId === 'random' ? pool[Math.floor(Math.random() * pool.length)].id : problemId;
    const scale = length / 45;
    const id = `mock-${Date.now().toString(36)}`;
    repo.saveMock({
      id,
      problemId: pid,
      startedAt: Date.now(),
      endedAt: null,
      phases: MOCK_PHASES.map((p) => ({ id: p.id, minutes: Math.max(1, Math.round(p.minutes * scale)), seconds: 0 })),
      phaseIndex: 0,
      notes: {},
      board: null,
      followups: pickFollowups(3),
      scores: {},
      status: 'running',
    });
    navigate(`/mock/${id}`);
  };
  const past = [...progress.mocks].reverse();
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          Practice <SupplementaryBadge title="Mock interview mode, phases, follow-up prompts and rubric were created for this platform." />
        </div>
        <h1>Mock interview</h1>
        <p>
          Simulate a real system design interview: a timed session split into phases, a drawing board for your architecture, surprise follow-up questions, and a self-assessment
          rubric at the end. Then compare your design with the worked solution.
        </p>
      </header>
      <section className="card" style={{ display: 'grid', gap: 12 }}>
        <div className="field">
          <label htmlFor="mock-problem">Problem</label>
          <select id="mock-problem" className="select" value={problemId} onChange={(e) => setProblemId(e.target.value)}>
            <option value="random">Surprise me (random problem)</option>
            {problemItems.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.supplementary ? ' (supplementary)' : ''} — {p.difficulty}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="mock-length">Length</label>
          <select id="mock-length" className="select" value={length} onChange={(e) => setLength(Number(e.target.value))}>
            <option value={35}>35 minutes</option>
            <option value={45}>45 minutes (typical)</option>
            <option value={60}>60 minutes</option>
          </select>
        </div>
        <ol className="phase-list" aria-label="Phases">
          {MOCK_PHASES.map((p) => (
            <li key={p.id} className="phase">
              <span>{p.title}</span>
              <span className="faint">{Math.max(1, Math.round((p.minutes * length) / 45))} min</span>
            </li>
          ))}
        </ol>
        <button className="btn btn-primary btn-lg" onClick={start}>
          <Play /> Start mock interview
        </button>
        <p className="faint" style={{ fontSize: 12.5 }}>
          Tip: talk out loud as you would with an interviewer. The timer keeps running when you switch tabs, as in a real interview.
        </p>
      </section>
      <section className="section">
        <h2 style={{ fontSize: 18, marginBottom: 10 }}>History</h2>
        {past.length ? (
          <ul className="item-list">
            {past.map((m) => {
              const p = getItem(m.problemId);
              const score = mockScore(m);
              return (
                <li key={m.id} className="item-row">
                  <Swords className="inline-icon" />
                  <div className="item-row-main">
                    <Link className="item-row-title" to={`/mock/${m.id}`}>
                      {p?.title || m.problemId}
                    </Link>
                    <div className="item-row-meta">
                      <span>{new Date(m.startedAt).toLocaleString()}</span>
                      <span>{m.status === 'done' ? `Score ${score ?? '—'} / 4` : 'In progress'}</span>
                      {m.endedAt && <span>{formatDuration((m.endedAt - m.startedAt) / 1000)} total</span>}
                    </div>
                  </div>
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => repo.deleteMock(m.id)} aria-label="Delete mock interview">
                    <Trash2 />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon={Swords} title="No mock interviews yet">
            Your sessions, scores and designs will be listed here.
          </EmptyState>
        )}
      </section>
    </div>
  );
}

function MockSession({ mockId }) {
  const { progress, repo } = useProgress();
  const mock = progress.mocks.find((m) => m.id === mockId);
  const problem = mock ? getItem(mock.problemId) : null;
  useDocumentTitle(problem ? `Mock: ${problem.title}` : 'Mock interview');
  const { data } = useAsync(() => (problem ? loadItem(problem.id) : Promise.resolve(null)), [problem?.id]);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState('board');
  const lastTick = useRef(Date.now());

  useEffect(() => {
    if (!mock || mock.status !== 'running') return undefined;
    const id = setInterval(() => {
      const t = Date.now();
      const delta = Math.min(5, (t - lastTick.current) / 1000);
      lastTick.current = t;
      setNow(t);
      const cur = repo.getProgress().mocks.find((m) => m.id === mockId);
      if (!cur || cur.status !== 'running') return;
      const phases = cur.phases.map((p, i) => (i === cur.phaseIndex ? { ...p, seconds: p.seconds + delta } : p));
      repo.saveMock({ ...cur, phases });
    }, 1000);
    return () => clearInterval(id);
  }, [mock?.status, mockId, repo]); // eslint-disable-line react-hooks/exhaustive-deps

  const statement = useMemo(() => (data?.steps || []).filter((s) => s.kind === 'overview' || s.kind === 'requirements'), [data]);
  const followupsFromSolution = useMemo(() => {
    const tp = (data?.steps || []).find((s) => s.kind === 'talking-points');
    return tp ? tp.toc.filter((t) => /follow-up/i.test(t.title)).length > 0 : false;
  }, [data]);

  if (!mock) return <EmptyState icon={Swords} title="Mock interview not found" action={<Link className="btn" to="/mock">Start a new one</Link>} />;
  if (!problem) return <Loading />;
  const phase = MOCK_PHASES[mock.phaseIndex];
  const ph = mock.phases[mock.phaseIndex];
  const total = mock.phases.reduce((a, p) => a + p.seconds, 0);
  const remaining = ph ? ph.minutes * 60 - ph.seconds : 0;
  const nextPhase = () => {
    if (mock.phaseIndex >= mock.phases.length - 1) repo.saveMock({ ...mock, status: 'review', endedAt: Date.now() });
    else repo.saveMock({ ...mock, phaseIndex: mock.phaseIndex + 1 });
  };
  const setNote = (v) => repo.saveMock({ ...mock, notes: { ...mock.notes, [phase.id]: v } });

  if (mock.status !== 'running') return <MockReview mock={mock} problem={problem} />;

  return (
    <div className="page" style={{ maxWidth: 1300 }}>
      <header className="page-header" style={{ marginBottom: 14 }}>
        <div className="eyebrow">Mock interview · in progress</div>
        <h1 style={{ fontSize: 24 }}>{problem.title}</h1>
        <div className="card-meta">
          <DifficultyBadge level={problem.difficulty} />
          {problem.supplementary && <SupplementaryBadge />}
          <span>
            <Clock /> {formatDuration(total)} elapsed
          </span>
        </div>
      </header>
      <div className="mock-layout">
        <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
          <section className="card">
            <div className="rail-label">
              Phase {mock.phaseIndex + 1} of {MOCK_PHASES.length}: {phase.title}
            </div>
            <p style={{ fontSize: 14.5 }}>{phase.prompt}</p>
            {phase.id === 'scale' && (
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <div className="rail-label" style={{ marginBottom: 0 }}>
                  Interviewer follow-ups <SupplementaryBadge title="Generic follow-up prompts written for this platform." />
                </div>
                {mock.followups.map((f) => (
                  <div key={f} className="followup">
                    {f}
                  </div>
                ))}
                {followupsFromSolution && <p className="faint" style={{ fontSize: 12.5 }}>This problem’s solution also lists its own follow-up questions — compare after the interview.</p>}
              </div>
            )}
          </section>
          <Tabs
            label="Workspace"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'board', label: 'Drawing board' },
              { id: 'notes', label: 'Notes for this phase' },
              { id: 'problem', label: 'Problem statement' },
            ]}
          />
          {tab === 'board' && <BoardEditor value={mock.board} onChange={(b) => repo.saveMock({ ...mock, board: b })} title={`Mock: ${problem.title}`} />}
          {tab === 'notes' && (
            <textarea className="textarea" style={{ minHeight: 260 }} value={mock.notes[phase.id] || ''} onChange={(e) => setNote(e.target.value)} placeholder={phase.prompt} aria-label={`Notes for ${phase.title}`} />
          )}
          {tab === 'problem' && (statement.length ? statement.map((s) => <HastRenderer key={s.id} nodes={s.body} filter={(n) => n.properties?.dataPractice !== 'reveal'} />) : <Loading />)}
        </div>
        <aside className="card" style={{ position: 'sticky', top: 'calc(var(--nav-h) + 12px)', display: 'grid', gap: 12 }}>
          <div>
            <div className="rail-label">Time left in phase</div>
            <div className={`big-clock${remaining < 0 ? ' over' : ''}`} aria-live="off">
              {remaining < 0 ? '+' : ''}
              {formatDuration(Math.abs(remaining))}
            </div>
          </div>
          <ol className="phase-list">
            {MOCK_PHASES.map((p, i) => (
              <li key={p.id} className={`phase${i === mock.phaseIndex ? ' current' : ''}${i < mock.phaseIndex ? ' done' : ''}`}>
                <span>{p.title}</span>
                <span className="tabular faint">
                  {formatDuration(mock.phases[i].seconds)} / {mock.phases[i].minutes}m
                </span>
              </li>
            ))}
          </ol>
          <button className="btn btn-primary" onClick={nextPhase}>
            {mock.phaseIndex >= MOCK_PHASES.length - 1 ? (
              <>
                <Flag /> Finish & self-assess
              </>
            ) : (
              <>
                <SkipForward /> Next phase
              </>
            )}
          </button>
          <span className="faint" style={{ fontSize: 12 }} data-now={now}>
            Everything is saved automatically.
          </span>
        </aside>
      </div>
    </div>
  );
}

function MockReview({ mock, problem }) {
  const { repo } = useProgress();
  const score = mockScore(mock);
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">Mock interview · {mock.status === 'done' ? 'completed' : 'self-assessment'}</div>
        <h1 style={{ fontSize: 24 }}>{problem.title}</h1>
        <p>
          Score yourself honestly on each dimension (1–4), then open the worked solution and compare it with your design and notes. {score !== null && <strong>Average: {score} / 4</strong>}
        </p>
      </header>
      <section className="card rubric" aria-label="Self-assessment rubric">
        {RUBRIC.map((r) => (
          <div key={r.id} className="rubric-row">
            <strong>{r.title}</strong>
            <div className="rubric-scores" role="group" aria-label={r.title}>
              {r.levels.map((d, i) => (
                <button key={i} type="button" className="rubric-score" aria-pressed={mock.scores[r.id] === i + 1} onClick={() => repo.saveMock({ ...mock, scores: { ...mock.scores, [r.id]: i + 1 }, status: 'done' })}>
                  <strong>{i + 1}</strong>
                  {d}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <div className="btn-row" style={{ marginTop: 16 }}>
        <Link className="btn btn-primary" to={problem.route}>
          <Eye /> Compare with the worked solution
        </Link>
        <Link className="btn" to="/mock">
          New mock interview
        </Link>
      </div>
      {mock.board?.nodes?.length > 0 && (
        <section className="section">
          <h2 style={{ fontSize: 17, marginBottom: 8 }}>Your design</h2>
          <BoardEditor value={mock.board} onChange={(b) => repo.saveMock({ ...mock, board: b })} />
        </section>
      )}
      {Object.keys(mock.notes).length > 0 && (
        <section className="section">
          <h2 style={{ fontSize: 17, marginBottom: 8 }}>Your notes</h2>
          <div className="grid" style={{ gap: 10 }}>
            {MOCK_PHASES.filter((p) => mock.notes[p.id]).map((p) => (
              <div key={p.id} className="card">
                <div className="rail-label">{p.title}</div>
                <p style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{mock.notes[p.id]}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
