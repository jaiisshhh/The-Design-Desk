import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Brain, ChevronLeft, ChevronRight, Shuffle, Eye, Check, Repeat, Download, RotateCcw, History } from 'lucide-react';
import { loadFlashcards, getItem, getModule, modules, catalog, TRACKS, modulesOf } from '../content/catalog.js';
import { useAsync } from '../hooks/useContent.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { EmptyState, Loading, Segmented, useDocumentTitle, LoadError } from '../components/common/ui.jsx';
import { GRADES, schedule, previewIntervals, isDue } from '../services/srs.js';

const MODES = [
  { value: 'review', label: 'Review due' },
  { value: 'browse', label: 'Browse all' },
  { value: 'difficult', label: 'Difficult' },
];

function shuffled(arr, seed) {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default function Flashcards() {
  useDocumentTitle('Flashcards');
  const { data, loading, error } = useAsync(() => loadFlashcards(), []);
  const { progress, repo } = useProgress();
  const [params, setParams] = useSearchParams();
  const deck = params.get('deck') || 'all';
  const [mode, setMode] = useState(params.get('card') ? 'browse' : 'review');
  const [topic, setTopic] = useState('all');
  const [seed, setSeed] = useState(0);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [now, setNow] = useState(Date.now());

  const all = useMemo(() => (data ? data.decks.flatMap((d) => d.cards.map((c) => ({ ...c, deckId: d.id, deckTitle: d.title }))) : []), [data]);
  const queue = useMemo(() => {
    let list = all.filter((c) => (deck === 'all' || c.deckId === deck) && (topic === 'all' || getItem(c.relatedId)?.moduleId === topic));
    if (mode === 'review') list = list.filter((c) => isDue(progress.flashcards[c.id], now) && !progress.flashcards[c.id]?.known);
    if (mode === 'difficult') list = list.filter((c) => progress.flashcards[c.id]?.revision || (progress.flashcards[c.id]?.lapses || 0) > 0 || progress.flashcards[c.id]?.lastGrade === 'hard');
    return seed ? shuffled(list, seed) : list;
    // progress intentionally excluded after first build of a session to keep the queue stable while grading
  }, [all, deck, topic, mode, seed, now]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const target = params.get('card');
    if (target && queue.length) {
      const i = queue.findIndex((c) => c.id === target);
      if (i >= 0) setIdx(i);
    }
  }, [queue.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const card = queue[Math.min(idx, queue.length - 1)];
  const st = card ? progress.flashcards[card.id] : null;
  const go = useCallback(
    (d) => {
      setRevealed(false);
      setIdx((i) => Math.max(0, Math.min(queue.length - 1, i + d)));
    },
    [queue.length],
  );
  const grade = useCallback(
    (g) => {
      if (!card) return;
      repo.updateFlashcard(card.id, schedule(progress.flashcards[card.id] || {}, g));
      setRevealed(false);
      if (idx >= queue.length - 1) setNow(Date.now());
      else setIdx((i) => i + 1);
    },
    [card, idx, queue.length, progress.flashcards, repo],
  );

  useEffect(() => {
    const onKey = (e) => {
      if (/input|textarea|select/i.test(document.activeElement?.tagName || '')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setRevealed((r) => !r);
      } else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (revealed && ['1', '2', '3', '4'].includes(e.key)) grade(GRADES[Number(e.key) - 1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, grade, revealed]);

  const stats = useMemo(() => {
    const scoped = all.filter((c) => deck === 'all' || c.deckId === deck);
    return {
      total: scoped.length,
      fresh: scoped.filter((c) => !progress.flashcards[c.id]).length,
      due: scoped.filter((c) => progress.flashcards[c.id] && isDue(progress.flashcards[c.id]) && !progress.flashcards[c.id].known).length,
      known: scoped.filter((c) => progress.flashcards[c.id]?.known).length,
      reviews: scoped.reduce((a, c) => a + (progress.flashcards[c.id]?.reviews || 0), 0),
    };
  }, [all, deck, progress.flashcards]);

  const intervals = card ? previewIntervals(st || {}) : {};
  const related = card?.relatedId ? getItem(card.relatedId) : null;

  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">Revision</div>
        <h1>Flashcards</h1>
        <p>
          The primer's three original Anki decks ({catalog.stats.flashcards} cards) plus a supplementary deck ({catalog.stats.supplementaryFlashcards || 0} cards, labelled), with spaced repetition. Grade each card after revealing it; reviews are scheduled with a
          simplified SM-2 algorithm and stored in this browser.
        </p>
      </header>
      <div className="toolbar">
        <select
          className="select"
          style={{ width: 'auto' }}
          value={deck}
          onChange={(e) => {
            setParams(e.target.value === 'all' ? {} : { deck: e.target.value });
            setIdx(0);
          }}
          aria-label="Deck"
        >
          <option value="all">All decks</option>
          {catalog.decks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title} ({d.count})
            </option>
          ))}
        </select>
        <select className="select" style={{ width: 'auto', maxWidth: 220 }} value={topic} onChange={(e) => (setTopic(e.target.value), setIdx(0))} aria-label="Topic">
          <option value="all">All topics</option>
          {['system-design', 'lld'].map((track) => (
            <optgroup key={track} label={TRACKS[track].title}>
              {modulesOf(track).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Segmented label="Mode" value={mode} onChange={(m) => (setMode(m), setIdx(0), setRevealed(false), setNow(Date.now()))} options={MODES} />
        <button className={`btn btn-sm ${seed ? 'is-active' : ''}`} onClick={() => (setSeed(seed ? 0 : Date.now() % 100000), setIdx(0))} aria-pressed={Boolean(seed)}>
          <Shuffle /> Shuffle
        </button>
      </div>
      <div className="fc-stats">
        <span>
          <strong>{stats.due}</strong> due
        </span>
        <span>
          <strong>{stats.fresh}</strong> new
        </span>
        <span>
          <strong>{stats.known}</strong> known
        </span>
        <span>
          <strong>{stats.reviews}</strong> reviews
        </span>
        <span style={{ flex: 1 }} />
        {catalog.decks.filter((d) => d.download).map((d) => (
          <a key={d.id} href={d.download} download className="faint" style={{ fontSize: 12 }} title={`Download the original ${d.title} Anki deck`}>
            <Download className="inline-icon" /> {d.title}.apkg
          </a>
        ))}
      </div>
      {loading && <Loading />}
      {error && <LoadError what="the flashcards" />}
      {data && !card && (
        <EmptyState
          icon={Brain}
          title={mode === 'review' ? 'Nothing due right now' : 'No cards here'}
          action={
            mode !== 'browse' && (
              <button className="btn" onClick={() => setMode('browse')}>
                Browse all cards
              </button>
            )
          }
        >
          {mode === 'review' ? 'All cards in this selection are scheduled for later or marked as known. New cards appear here until you review them.' : 'No cards match this selection.'}
        </EmptyState>
      )}
      {card && (
        <div className="fc">
          <div className="fc-top">
            <span className="badge">{card.deckTitle}</span>
            <span className="faint tabular">
              {Math.min(idx, queue.length - 1) + 1} / {queue.length}
            </span>
          </div>
          <button className={`fc-card${revealed ? ' revealed' : ''}`} onClick={() => setRevealed((r) => !r)} aria-expanded={revealed}>
            <span className="fc-q">{card.front}</span>
            {!revealed && (
              <span className="fc-hint">
                <Eye className="inline-icon" /> Click or press Space to reveal
              </span>
            )}
          </button>
          {revealed && (
            <div className="fc-answer">
              <HastRenderer nodes={card.back.children} />
            </div>
          )}
          {revealed ? (
            <div className="fc-grades" role="group" aria-label="How well did you know it?">
              {GRADES.map((g, i) => (
                <button key={g.id} className={`btn grade-${g.id}`} onClick={() => grade(g.id)}>
                  <span>{g.label}</span>
                  <span className="faint" style={{ fontSize: 11 }}>
                    {intervals[g.id]} · {i + 1}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="fc-grades">
              <button className="btn btn-primary" onClick={() => setRevealed(true)}>
                Reveal answer
              </button>
            </div>
          )}
          <div className="fc-bottom">
            <button className="btn btn-sm btn-ghost" onClick={() => go(-1)} disabled={idx === 0} aria-label="Previous card">
              <ChevronLeft /> Previous
            </button>
            <button className={`btn btn-sm ${st?.known ? 'is-active' : ''}`} onClick={() => repo.updateFlashcard(card.id, { known: !st?.known })} aria-pressed={Boolean(st?.known)}>
              <Check /> {st?.known ? 'Known' : 'Mark as known'}
            </button>
            <button className={`btn btn-sm ${st?.revision ? 'is-active' : ''}`} onClick={() => repo.updateFlashcard(card.id, { revision: !st?.revision })} aria-pressed={Boolean(st?.revision)}>
              <Repeat /> {st?.revision ? 'In revision list' : 'Mark for revision'}
            </button>
            {st && (
              <button className="btn btn-sm btn-ghost" onClick={() => repo.updateFlashcard(card.id, { ease: 2.5, interval: 0, reps: 0, due: null, lastGrade: null })} title="Reset scheduling for this card">
                <RotateCcw /> Reset
              </button>
            )}
            <button className="btn btn-sm btn-ghost" onClick={() => go(1)} disabled={idx >= queue.length - 1} aria-label="Next card">
              Next <ChevronRight />
            </button>
          </div>
          <div className="fc-meta">
            {related && (
              <span>
                Lesson: <Link to={related.route}>{related.title}</Link>
              </span>
            )}
            {st?.reviews ? (
              <span>
                <History className="inline-icon" /> {st.reviews} reviews · last “{st.lastGrade}” {st.lastReviewedAt ? new Date(st.lastReviewedAt).toLocaleDateString() : ''} · next{' '}
                {st.due ? new Date(st.due).toLocaleDateString() : 'now'}
              </span>
            ) : (
              <span>New card</span>
            )}
          </div>
          <p className="faint" style={{ fontSize: 12, textAlign: 'center' }}>
            Keyboard: Space reveal · 1–4 grade · ← → navigate
          </p>
        </div>
      )}
    </div>
  );
}
