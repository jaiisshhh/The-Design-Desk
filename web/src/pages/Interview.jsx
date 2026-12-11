import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Clock, ExternalLink, Search, MessageSquare, CircleCheck, FileQuestion } from 'lucide-react';
import { problemItems, getItem, catalog } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { DifficultyBadge, EmptyState, useDocumentTitle } from '../components/common/ui.jsx';
import { BookmarkButton } from '../components/learning/LessonParts.jsx';
import { prerequisitesMet, statusOf } from '../services/stats.js';

// Additional primer questions that now have a supplementary worked solution on this platform.
const SUPP_FOR = {
  'Design a file sync service like Dropbox': 'sd-x-file-sync',
  'Design a key-value store like Redis': 'sd-x-distributed-key-value-store',
  'Design Google docs': 'sd-x-collaborative-editor',
  'Design a chat app like WhatsApp': 'sd-x-chat-system',
  'Return the top k requests during a time interval': 'sd-x-leaderboard-top-k',
  'Design an API rate limiter': 'sd-x-api-rate-limiter',
  'Design the Facebook chat function': 'sd-x-chat-system',
  "Design a trending topic system like Twitter's": 'sd-x-leaderboard-top-k',
  'Design a random ID generation system': 'unique-id-generation',
  'Design a system that serves data from multiple data centers': 'multi-region-dr',
};

export function interviewStatus(progress, id) {
  if (statusOf(progress, id) === 'completed' || progress.interview[id]?.status === 'completed') return 'completed';
  if (progress.interview[id]) return 'attempted';
  return 'unattempted';
}

export default function Interview() {
  useDocumentTitle('Interview questions');
  const { progress } = useProgress();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const diff = params.get('difficulty') || 'all';
  const status = params.get('status') || 'all';
  const concept = params.get('concept') || 'all';
  const set = (k, v) => {
    const next = new URLSearchParams(params);
    if (v === 'all') next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };
  const concepts = useMemo(() => {
    const c = new Map();
    problemItems.forEach((p) => (p.concepts || []).slice(0, 8).forEach((id) => c.set(id, (c.get(id) || 0) + 1)));
    return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => getItem(id));
  }, []);

  const list = problemItems.filter((p) => {
    const st = interviewStatus(progress, p.id);
    if (diff !== 'all' && p.difficulty !== diff) return false;
    if (status === 'completed' && st !== 'completed') return false;
    if (status === 'unattempted' && st !== 'unattempted') return false;
    if (status === 'attempted' && st !== 'attempted') return false;
    if (status === 'bookmarked' && !progress.bookmarks[p.id]) return false;
    if (status === 'revisit' && !progress.interview[p.id]?.revisit) return false;
    if (concept !== 'all' && !(p.concepts || []).includes(concept)) return false;
    if (q && !`${p.title} ${(p.useCases || []).join(' ')}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });
  const extra = catalog.additionalQuestions.filter((x) => !q || x.title.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Interview preparation</div>
        <h1>System design interview questions</h1>
        <p>
          All {problemItems.filter((p) => !p.supplementary).length} questions with full solutions from the primer, {problemItems.filter((p) => p.supplementary).length} supplementary worked problems written for this platform (labelled), and{' '}
          {catalog.additionalQuestions.length} additional questions that the primer lists with external references only. Use <strong>practice mode</strong> to work on a problem with the solution hidden.
        </p>
      </header>
      <div className="callout callout-info" style={{ marginBottom: 18 }}>
        <MessageSquare aria-hidden="true" />
        <span>
          New to design interviews? Read <Link to={getItem('interview-approach').route}>How to approach a design question</Link> and{' '}
          <Link to={getItem('back-of-the-envelope').route}>back-of-the-envelope calculations</Link> first. Difficulty labels and solving-time estimates are this platform's
          guidance, not claims from the primer about interview frequency.
        </span>
      </div>
      <div className="toolbar">
        <div className="search-input">
          <Search aria-hidden="true" />
          <input className="input" placeholder="Filter questions…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter questions" />
        </div>
        <select className="select" style={{ width: 'auto' }} value={diff} onChange={(e) => set('difficulty', e.target.value)} aria-label="Difficulty">
          <option value="all">All difficulties</option>
          <option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option>
          <option value="advanced">Advanced</option>
        </select>
        <select className="select" style={{ width: 'auto' }} value={status} onChange={(e) => set('status', e.target.value)} aria-label="Status">
          <option value="all">Any status</option>
          <option value="unattempted">Unattempted</option>
          <option value="attempted">Attempted</option>
          <option value="completed">Completed</option>
          <option value="bookmarked">Bookmarked</option>
          <option value="revisit">Marked to revisit</option>
        </select>
        <select className="select" style={{ width: 'auto', maxWidth: 260 }} value={concept} onChange={(e) => set('concept', e.target.value)} aria-label="Architecture concept">
          <option value="all">Any concept</option>
          {concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </div>

      {list.length ? (
        <div className="grid grid-2">
          {list.map((p) => (
            <ProblemCard key={p.id} p={p} progress={progress} />
          ))}
        </div>
      ) : (
        <EmptyState icon={Search} title="No questions match these filters">
          Clear a filter to see more questions.
        </EmptyState>
      )}

      <section className="section" id="additional">
        <div className="section-head">
          <div>
            <h2>Additional questions ({extra.length})</h2>
            <p>
              From the primer's appendix. <strong>The repository provides no solutions for these</strong> — only the external references below. Practise them with the same four-step
              approach.
            </p>
          </div>
          <Link className="btn btn-sm" to={getItem('additional-questions').route}>
            Open as a lesson
          </Link>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Question</th>
                <th>Solution</th>
                <th>References</th>
              </tr>
            </thead>
            <tbody>
              {extra.map((x) => (
                <tr key={x.title}>
                  <td style={{ fontWeight: 600 }}>{x.title}</td>
                  <td>
                    <span className="badge badge-outline">
                      <FileQuestion /> Not in repository
                    </span>
                    {SUPP_FOR[x.title] && getItem(SUPP_FOR[x.title]) && (
                      <div style={{ marginTop: 4 }}>
                        <Link to={getItem(SUPP_FOR[x.title]).route} style={{ fontSize: 12.5 }}>
                          {getItem(SUPP_FOR[x.title]).type === 'lesson' ? 'Supplementary lesson →' : 'Supplementary solution →'}
                        </Link>
                      </div>
                    )}
                  </td>
                  <td>
                    {x.refs.map((r) => (
                      <a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 10, whiteSpace: 'nowrap' }}>
                        {r.text} <ExternalLink className="inline-icon" />
                      </a>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ProblemCard({ p, progress }) {
  const st = interviewStatus(progress, p.id);
  const ready = prerequisitesMet(progress, p);
  const iv = progress.interview[p.id];
  return (
    <article className="card problem-card">
      <div className="problem-card-top">
        {p.diagrams?.[0]?.src ? (
          <img src={p.diagrams[0].src} alt="" loading="lazy" />
        ) : (
          <div className="supp-thumb">
            <MessageSquare aria-hidden="true" />
            <span className="badge badge-supplementary">Supplementary problem</span>
          </div>
        )}
      </div>
      <div className="problem-card-body">
        <h2 className="card-title" style={{ fontSize: 16.5 }}>
          <Link to={p.route} style={{ color: 'var(--text)' }}>
            {p.title}
          </Link>
        </h2>
        <p className="card-sub">
          <strong>Scope:</strong> {(p.useCases || []).slice(0, 3).join(' · ')}
        </p>
        <div className="card-meta">
          <DifficultyBadge level={p.difficulty} />
          <span title="Estimated independent solving time">
            <Clock /> ~{p.solvingMinutes} min solve
          </span>
          <span>{p.statementMinutes} min statement · {p.solutionReviewMinutes} min review</span>
          <span className="badge badge-success" title="The repository contains a full solution">
            <CircleCheck /> Solution available
          </span>
        </div>
        <div className="concept-chips">
          {(p.concepts || []).slice(0, 5).map((c) => (
            <Link key={c} className="chip" to={getItem(c).route}>
              {getItem(c).title}
            </Link>
          ))}
        </div>
        <div className="problem-card-foot">
          <span className={`badge ${st === 'completed' ? 'badge-success' : st === 'attempted' ? 'badge-warning' : 'badge-outline'}`}>
            {st === 'completed' ? 'Completed' : st === 'attempted' ? `Attempted${iv?.attempts ? ` ×${iv.attempts}` : ''}` : 'Unattempted'}
          </span>
          {!ready && st !== 'completed' && (
            <span className="faint" style={{ fontSize: 12.5 }} title={p.prerequisites.map((x) => getItem(x).title).join(', ')}>
              {p.prerequisites.filter((x) => statusOf(progress, x) !== 'completed').length} prerequisite lessons left
            </span>
          )}
          <span style={{ flex: 1 }} />
          <BookmarkButton id={p.id} type="problem" withLabel={false} />
          <Link className="btn btn-sm" to={p.route}>
            Read
          </Link>
          <Link className="btn btn-sm btn-primary" to={`${p.route}/practice`}>
            Practice
          </Link>
        </div>
      </div>
    </article>
  );
}
