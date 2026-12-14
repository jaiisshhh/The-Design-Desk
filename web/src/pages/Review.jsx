import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Brain, Check, X, CalendarCheck, Sparkles, ListChecks } from 'lucide-react';
import { catalog, loadFlashcards, loadEstimation, getItem, loadAll } from '../content/catalog.js';
import { useAsync } from '../hooks/useContent.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { EstimationCard } from '../components/practice/EstimationCard.jsx';
import { EmptyState, Loading, ProgressBar, SupplementaryBadge, useDocumentTitle, LoadError } from '../components/common/ui.jsx';
import { GRADES, schedule, previewIntervals } from '../services/srs.js';
import { buildReviewQueue, gradeQuestion, weakAreas } from '../services/practice.js';
import { dayKey } from '../services/progress/schema.js';

export default function Review() {
  useDocumentTitle('Daily review');
  const { data, error } = useAsync(() => loadAll('review', [loadFlashcards, loadEstimation]), []);
  const { progress, repo } = useProgress();
  const [queue, setQueue] = useState(null);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [tally, setTally] = useState({ cards: 0, questions: 0, correct: 0 });
  const cards = useMemo(() => (data ? data[0].decks.flatMap((d) => d.cards.map((c) => ({ ...c, deckTitle: d.title, supplementary: d.supplementary }))) : []), [data]);
  const weak = useMemo(() => (data ? weakAreas({ progress, items: catalog.items, cards }).slice(0, 8) : []), [data, progress, cards]);
  const todayLog = progress.reviewLog[dayKey()] || { cards: 0, questions: 0, estimation: 0 };

  const start = () => {
    setQueue(buildReviewQueue({ progress, items: catalog.items, cards, exercises: data[1].exercises }));
    setIdx(0);
    setRevealed(false);
    setAnswer(null);
  };
  const next = () => {
    setIdx((i) => i + 1);
    setRevealed(false);
    setAnswer(null);
  };

  if (!data) return error ? <div className="page page-narrow"><LoadError what="today’s review" /></div> : <Loading />;
  const item = queue?.[idx];
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          Practice <SupplementaryBadge title="Daily review mixes the original flashcards with platform quiz questions and exercises." />
        </div>
        <h1>Daily review</h1>
        <p>
          One short session a day: due flashcards, quiz questions from lessons you completed (resurfacing on a spaced-repetition schedule so you do not forget them), and one
          estimation exercise.
        </p>
      </header>

      {!queue && (
        <>
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <CalendarCheck className="inline-icon" />
              <strong>Today</strong>
              <span className="muted" style={{ fontSize: 13 }}>
                {todayLog.cards} cards · {todayLog.questions} questions · {todayLog.estimation} estimates reviewed so far
              </span>
            </div>
            <button className="btn btn-primary btn-lg" onClick={start}>
              <Brain /> Start today’s review
            </button>
          </section>
          <section className="section">
            <h2 style={{ fontSize: 18, marginBottom: 8 }}>Weak areas</h2>
            {weak.length ? (
              <ul className="weak-list card">
                {weak.map((w) => {
                  const it = getItem(w.itemId);
                  if (!it) return null;
                  return (
                    <li key={w.itemId}>
                      <Link to={it.route}>{it.title}</Link>
                      <span className="faint">{w.reasons.join(' · ')}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={ListChecks} title="No weak areas detected yet">
                Weak areas come from quiz answers you got wrong, flashcards you forgot, and topics you marked for revision.
              </EmptyState>
            )}
          </section>
        </>
      )}

      {queue && !item && (
        <EmptyState
          icon={Sparkles}
          title={queue.length ? 'Review complete' : 'Nothing to review right now'}
          action={
            <div className="btn-row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button className="btn" onClick={() => setQueue(null)}>
                Back
              </button>
              <Link className="btn btn-primary" to="/flashcards">
                Browse flashcards
              </Link>
            </div>
          }
        >
          {queue.length
            ? `You reviewed ${tally.cards} cards and ${tally.questions} questions (${tally.correct} answered correctly).`
            : 'Complete lessons to unlock their quiz questions, or review flashcards to schedule them. New flashcards appear once you finish the related lesson.'}
        </EmptyState>
      )}

      {item && (
        <div className="review-card">
          <div className="review-progress">
            <span>
              {idx + 1} / {queue.length}
            </span>
            <span>{item.kind === 'card' ? item.card.deckTitle : item.kind === 'question' ? `Quiz · ${item.item.title}` : 'Estimation'}</span>
          </div>
          <ProgressBar value={(idx / queue.length) * 100} showLabel={false} />
          <div style={{ marginTop: 14 }}>
            {item.kind === 'card' && (
              <div className="fc">
                <button className={`fc-card${revealed ? ' revealed' : ''}`} onClick={() => setRevealed(true)} aria-expanded={revealed}>
                  <span className="fc-q">{item.card.front}</span>
                  {!revealed && <span className="fc-hint">Click to reveal</span>}
                </button>
                {revealed && (
                  <>
                    <div className="fc-answer">
                      <HastRenderer nodes={item.card.back.children} />
                    </div>
                    <div className="fc-grades">
                      {GRADES.map((g) => (
                        <button
                          key={g.id}
                          className={`btn grade-${g.id}`}
                          onClick={() => {
                            repo.updateFlashcard(item.card.id, schedule(progress.flashcards[item.card.id] || {}, g.id));
                            repo.logReview('cards');
                            setTally((t) => ({ ...t, cards: t.cards + 1, correct: t.correct + (g.id === 'again' ? 0 : 1) }));
                            next();
                          }}
                        >
                          <span>{g.label}</span>
                          <span className="faint" style={{ fontSize: 11 }}>
                            {previewIntervals(progress.flashcards[item.card.id] || {})[g.id]}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
            {item.kind === 'question' && (
              <section className="card">
                <fieldset className="check-q">
                  <legend>{item.q.q}</legend>
                  {item.q.options.map((o, j) => {
                    const state = answer === null ? '' : j === item.q.answer ? 'right' : answer === j ? 'wrong' : '';
                    return (
                      <label key={j} className={`check-opt ${state}`}>
                        <input
                          type="radio"
                          name={item.key}
                          disabled={answer !== null}
                          checked={answer === j}
                          onChange={() => {
                            setAnswer(j);
                            const ok = j === item.q.answer;
                            repo.updateReviewQuestion(item.key, gradeQuestion(progress.reviewQuestions[item.key], ok));
                            repo.logReview('questions');
                            setTally((t) => ({ ...t, questions: t.questions + 1, correct: t.correct + (ok ? 1 : 0) }));
                          }}
                        />
                        <span>{o}</span>
                        {state === 'right' && <Check className="inline-icon" />}
                        {state === 'wrong' && <X className="inline-icon" />}
                      </label>
                    );
                  })}
                </fieldset>
                {answer !== null && (
                  <div className="btn-row" style={{ marginTop: 10 }}>
                    <button className="btn btn-primary btn-sm" onClick={next}>
                      Next
                    </button>
                    <Link className="btn btn-sm btn-ghost" to={item.item.route}>
                      Re-read “{item.item.title}”
                    </Link>
                  </div>
                )}
              </section>
            )}
            {item.kind === 'estimation' && (
              <>
                <EstimationCard exercise={item.exercise} onDone={() => repo.logReview('estimation')} />
                <div className="btn-row" style={{ marginTop: 10 }}>
                  <button className="btn btn-primary btn-sm" onClick={next}>
                    Finish
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
