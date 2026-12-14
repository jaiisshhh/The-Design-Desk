import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, CircleCheck, Lightbulb, ListChecks, NotebookPen, Repeat, Check, X, ExternalLink, Wrench, Clock, GitBranch, Sparkles } from 'lucide-react';
import { getItem, getModule, dependents } from '../../content/catalog.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { DifficultyBadge, StatusIcon, SupplementaryBadge } from '../common/ui.jsx';
import { statusOf } from '../../services/stats.js';

export const TOOL_LABEL = {
  'load-balancer': 'Load balancing simulator',
  cache: 'Caching simulator',
  sharding: 'Sharding visualizer',
  replication: 'Replication visualizer',
  cap: 'CAP theorem demo',
  queue: 'Message queue & back pressure demo',
  cdn: 'CDN request flow',
  capacity: 'Capacity estimation calculator',
  availability: 'Availability calculator',
  latency: 'Latency reference explorer',
  units: 'Storage unit converter',
  'rate-limiter': 'Rate limiter simulator',
  bloom: 'Bloom filter calculator',
};

export function ItemLink({ id, showStatus = true }) {
  const { progress } = useProgress();
  const it = getItem(id);
  if (!it) return null;
  return (
    <Link to={it.route} className="item-link">
      {showStatus && <StatusIcon status={statusOf(progress, id)} size={14} />}
      <span>{it.title}</span>
    </Link>
  );
}

export function BookmarkButton({ id, type = 'lesson', size = 'sm', withLabel = true }) {
  const { progress, repo } = useProgress();
  const { toast } = useUi();
  const on = Boolean(progress.bookmarks[id]);
  return (
    <button
      className={`btn ${size === 'sm' ? 'btn-sm' : ''} ${on ? 'is-active' : ''}`}
      aria-pressed={on}
      onClick={() => {
        repo.toggleBookmark(id, type);
        toast(on ? 'Bookmark removed' : 'Bookmarked', { action: { label: 'Undo', onClick: () => repo.toggleBookmark(id, type) } });
      }}
      title={on ? 'Remove bookmark' : 'Bookmark'}
    >
      {on ? <BookmarkCheck /> : <Bookmark />}
      {withLabel && (on ? 'Bookmarked' : 'Bookmark')}
    </button>
  );
}

export function RevisionToggle({ id }) {
  const { progress, repo } = useProgress();
  const on = Boolean(progress.revisionTopics[id]);
  return (
    <button className={`btn btn-sm ${on ? 'is-active' : ''}`} aria-pressed={on} onClick={() => repo.toggleRevisionTopic(id)} title="Mark this topic for revision">
      <Repeat /> {on ? 'Marked for revision' : 'Mark for revision'}
    </button>
  );
}

export function CompleteButton({ id, large = false }) {
  const { progress, repo } = useProgress();
  const { toast } = useUi();
  const done = statusOf(progress, id) === 'completed';
  return (
    <button
      className={`btn ${large ? 'btn-lg' : 'btn-sm'} ${done ? 'btn-success' : 'btn-primary'}`}
      aria-pressed={done}
      onClick={() => {
        if (done) repo.markLessonIncomplete(id);
        else {
          repo.markLessonComplete(id);
          toast('Marked as complete', { action: { label: 'Undo', onClick: () => repo.markLessonIncomplete(id) } });
        }
      }}
    >
      <CircleCheck /> {done ? 'Completed — mark incomplete' : 'Mark as complete'}
    </button>
  );
}

export function Breadcrumbs({ trail }) {
  return (
    <nav aria-label="Breadcrumb" className="breadcrumbs">
      <ol>
        {trail.map((t, i) => (
          <li key={i}>{t.to && i < trail.length - 1 ? <Link to={t.to}>{t.label}</Link> : <span aria-current={i === trail.length - 1 ? 'page' : undefined}>{t.label}</span>}</li>
        ))}
      </ol>
    </nav>
  );
}

// awesome-low-level-design (GPL-3.0), vendored unmodified in sources/ (DECISIONS D-027).
export const LLD_CREDIT = 'awesome-low-level-design by Ashish Pratap Singh and contributors';
export const LLD_REPO_URL = 'https://github.com/ashishps1/awesome-low-level-design';

export function SupplementaryBanner({ item }) {
  if (!item?.supplementary) return null;
  if (item.origin === 'awesome-lld')
    return (
      <div className="supp-banner" role="note">
        <Sparkles aria-hidden="true" />
        <div>
          <strong>Supplementary note, upstream code.</strong> The explanation on this page was written for The Design Desk; it is not part of either source repository. The example
          code below it comes unmodified from {LLD_CREDIT} (GPL-3.0). Claims in the note are backed by the sources listed under “Source(s) and further reading”.
        </div>
      </div>
    );
  return (
    <div className="supp-banner" role="note">
      <Sparkles aria-hidden="true" />
      <div>
        <strong>Supplementary {item.type === 'lesson' ? 'lesson' : 'problem'}.</strong> Written for The Design Desk to cover a topic the System Design Primer does not
        include (or lists as “under development”). It is <em>not</em> part of the original repository. Claims are backed by the sources under “Further reading”, and links to primer lessons
        point back to the original content.
      </div>
    </div>
  );
}

export function SourceNote({ item }) {
  if (!item?.source) return null;
  if (item.origin === 'awesome-lld') {
    const code = item.codeSource && (
      <>
        {item.supplementary ? 'Example code' : 'Code'}:{' '}
        <a href={item.codeSource.url} target="_blank" rel="noopener noreferrer">
          <code>{item.codeSource.dir}</code> on GitHub <ExternalLink className="inline-icon" />
        </a>
      </>
    );
    return (
      <div className="source-note">
        {item.supplementary ? (
          <>
            Note: <strong>The Design Desk (supplementary)</strong> · <code>{item.source.file}</code>
          </>
        ) : (
          <>
            Source: <strong>awesome-low-level-design</strong> by Ashish Pratap Singh and contributors (GPL-3.0) —{' '}
            <a href={item.source.url} target="_blank" rel="noopener noreferrer">
              <code>{item.source.file}</code> on GitHub <ExternalLink className="inline-icon" />
            </a>
          </>
        )}
        {code && <> · {code}</>}
        {item.supplementary && <> · from {LLD_CREDIT} (GPL-3.0)</>}
      </div>
    );
  }
  if (item.supplementary)
    return (
      <div className="source-note">
        Source: <strong>The Design Desk (supplementary)</strong> · <code>{item.source.file}</code> · not from the System Design Primer
      </div>
    );
  return (
    <div className="source-note">
      Source: <strong>System Design Primer</strong> — {item.source.heading || item.title} ·{' '}
      <a href={item.source.url} target="_blank" rel="noopener noreferrer">
        <code>{item.source.file}</code>
        {item.source.line ? `:${item.source.line}` : ''} on GitHub <ExternalLink className="inline-icon" />
      </a>
    </div>
  );
}

export function Prerequisites({ item }) {
  const { progress } = useProgress();
  if (!item.prerequisites?.length) return null;
  const missing = item.prerequisites.filter((p) => statusOf(progress, p) !== 'completed');
  return (
    <div className="prereqs">
      <div className="rail-label">
        <GitBranch className="inline-icon" /> Prerequisites
      </div>
      <ul className="plain-list">
        {item.prerequisites.map((p) => (
          <li key={p}>
            <ItemLink id={p} />
          </li>
        ))}
      </ul>
      {missing.length > 0 && <p className="rail-hint">{missing.length === item.prerequisites.length ? 'Recommended before this lesson.' : `${missing.length} not completed yet.`}</p>}
    </div>
  );
}

export function Takeaways({ item }) {
  if (!item.takeaways?.length) return null;
  return (
    <section className="supp" aria-labelledby="takeaways-title">
      <div className="supp-header">
        <Lightbulb aria-hidden="true" />
        <h2 id="takeaways-title" style={{ fontSize: 15 }}>
          Key takeaways
        </h2>
        <SupplementaryBadge />
      </div>
      <ul>
        {item.takeaways.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </section>
  );
}

export function KnowledgeCheck({ item }) {
  const { progress, repo } = useProgress();
  const saved = progress.lessons[item.id]?.check;
  const [answers, setAnswers] = useState(saved?.answers || {});
  const [submitted, setSubmitted] = useState(Boolean(saved));
  if (!item.checks?.length) return null;
  const correct = item.checks.filter((c, i) => Number(answers[i]) === c.answer).length;
  const submit = () => {
    setSubmitted(true);
    repo.saveCheckResult(item.id, { correct, total: item.checks.length, answers });
  };
  return (
    <section className="supp" aria-labelledby="check-title">
      <div className="supp-header">
        <ListChecks aria-hidden="true" />
        <h2 id="check-title" style={{ fontSize: 15 }}>
          Knowledge check
        </h2>
        <SupplementaryBadge />
      </div>
      <div className="check-list">
        {item.checks.map((c, i) => (
          <fieldset key={i} className="check-q">
            <legend>
              {i + 1}. {c.q}
            </legend>
            {c.options.map((o, j) => {
              const chosen = Number(answers[i]) === j;
              const state = submitted ? (j === c.answer ? 'right' : chosen ? 'wrong' : '') : '';
              return (
                <label key={j} className={`check-opt ${state}`}>
                  <input type="radio" name={`q-${item.id}-${i}`} checked={chosen} disabled={submitted} onChange={() => setAnswers((a) => ({ ...a, [i]: j }))} />
                  <span>{o}</span>
                  {state === 'right' && <Check className="inline-icon" aria-label="Correct answer" />}
                  {state === 'wrong' && <X className="inline-icon" aria-label="Incorrect" />}
                </label>
              );
            })}
          </fieldset>
        ))}
      </div>
      <div className="btn-row" style={{ marginTop: 10 }}>
        {!submitted ? (
          <button className="btn btn-sm btn-primary" onClick={submit} disabled={Object.keys(answers).length < item.checks.length}>
            Check answers
          </button>
        ) : (
          <>
            <span className={`badge ${correct === item.checks.length ? 'badge-success' : 'badge-warning'}`}>
              {correct} / {item.checks.length} correct
            </span>
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setAnswers({});
                setSubmitted(false);
              }}
            >
              Try again
            </button>
          </>
        )}
        <span className="faint" style={{ fontSize: 12 }}>
          Answers are recorded separately from completion.
        </span>
      </div>
    </section>
  );
}

export function NotesPanel({ id, label = 'My notes', placeholder = 'Write your own notes for this lesson… (saved automatically in this browser)' }) {
  const { progress, repo } = useProgress();
  const initial = progress.notes[id]?.text || '';
  const [text, setText] = useState(initial);
  const [status, setStatus] = useState('');
  const timer = useRef(null);
  useEffect(() => setText(progress.notes[id]?.text || ''), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const onChange = (v) => {
    setText(v);
    setStatus('Saving…');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      repo.saveNotes(id, v);
      setStatus('Saved');
    }, 500);
  };
  return (
    <section className="notes" aria-labelledby={`notes-${id}`}>
      <div className="supp-header">
        <NotebookPen aria-hidden="true" />
        <h2 id={`notes-${id}`} style={{ fontSize: 15 }}>
          {label}
        </h2>
        <span className="faint" style={{ marginLeft: 'auto', fontSize: 12 }} aria-live="polite">
          {status}
        </span>
      </div>
      <textarea className="textarea" value={text} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} />
    </section>
  );
}

export function RelatedTopics({ item }) {
  const ids = [...new Set([...(item.related || []), ...dependents(item.id).map((d) => d.id), ...(item.concepts || [])])].filter((x) => x !== item.id).slice(0, 8);
  if (!ids.length) return null;
  return (
    <div>
      <div className="rail-label">Related & next topics</div>
      <ul className="plain-list">
        {ids.map((id) => (
          <li key={id}>
            <ItemLink id={id} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ToolLinks({ item }) {
  if (!item.toolkit?.length) return null;
  return (
    <div className="tool-links">
      <div className="rail-label">
        <Wrench className="inline-icon" /> Try it interactively
      </div>
      <ul className="plain-list">
        {item.toolkit.map((t) => (
          <li key={t}>
            <Link to={`/toolkit/${t}`}>{TOOL_LABEL[t] || t}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PrevNext({ prev, next }) {
  return (
    <nav className="prev-next" aria-label="Lesson navigation">
      {prev ? (
        <Link to={prev.route} className="prev-next-card">
          <span className="muted">
            <ArrowLeft className="inline-icon" /> Previous
          </span>
          <span className="pn-title">{prev.title}</span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link to={next.route} className="prev-next-card next">
          <span className="muted">
            Next <ArrowRight className="inline-icon" />
          </span>
          <span className="pn-title">{next.title}</span>
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

export function ItemMetaLine({ item }) {
  const mod = getModule(item.moduleId);
  return (
    <div className="item-meta">
      <DifficultyBadge level={item.difficulty} />
      {item.supplementary && <SupplementaryBadge title="Supplementary lesson written for this platform; not part of the System Design Primer." />}
      <span>
        <Clock className="inline-icon" /> {item.readingMinutes} min read
      </span>
      {item.studyMinutes && item.type === 'lesson' && <span>~{item.studyMinutes} min study</span>}
      {mod && <span>Module {mod.number}: {mod.title}</span>}
    </div>
  );
}
