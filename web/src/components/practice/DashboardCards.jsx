import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Target, TrendingDown, Swords, Brain, Calculator } from 'lucide-react';
import { catalog, getItem, loadFlashcardIndex, loadEstimation } from '../../content/catalog.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { ProgressBar } from '../common/ui.jsx';
import { weekProgress, weakAreas, weakRubric, mockScore } from '../../services/practice.js';

export function WeeklyGoals() {
  const { progress, repo } = useProgress();
  const week = weekProgress(progress, catalog.items);
  const [editing, setEditing] = useState(!progress.goals);
  const [form, setForm] = useState(progress.goals || { weeklyMinutes: 180, weeklyLessons: 5, weeklyProblems: 2 });
  const g = progress.goals;
  return (
    <section className="card">
      <h2 className="dash-h">
        <Target className="inline-icon" /> Weekly goals
      </h2>
      {editing ? (
        <form
          style={{ display: 'grid', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            repo.setGoals({ weeklyMinutes: Number(form.weeklyMinutes) || 0, weeklyLessons: Number(form.weeklyLessons) || 0, weeklyProblems: Number(form.weeklyProblems) || 0 });
            setEditing(false);
          }}
        >
          {[
            ['weeklyMinutes', 'Study minutes per week'],
            ['weeklyLessons', 'Lessons completed per week'],
            ['weeklyProblems', 'Problems completed per week'],
          ].map(([k, label]) => (
            <label key={k} className="goal-row">
              <span>{label}</span>
              <input className="input input-sm" style={{ width: 90, paddingLeft: 9 }} type="number" min={0} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
            </label>
          ))}
          <div className="btn-row">
            <button className="btn btn-sm btn-primary" type="submit">
              Save goals
            </button>
            {g && (
              <button className="btn btn-sm btn-ghost" type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <ProgressBar value={g.weeklyMinutes ? (week.minutes / g.weeklyMinutes) * 100 : 0} label={`Study time: ${week.minutes} / ${g.weeklyMinutes} min`} />
          <ProgressBar value={g.weeklyLessons ? (week.lessons / g.weeklyLessons) * 100 : 0} label={`Lessons: ${week.lessons} / ${g.weeklyLessons}`} />
          <ProgressBar value={g.weeklyProblems ? (week.problems / g.weeklyProblems) * 100 : 0} label={`Problems: ${week.problems} / ${g.weeklyProblems}`} />
          <div className="btn-row">
            <span className="faint" style={{ fontSize: 12 }}>
              Week starting {new Date(week.weekStart).toLocaleDateString()}
            </span>
            <button className="btn btn-sm btn-ghost" onClick={() => setEditing(true)}>
              Edit goals
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function WeakAreasCard() {
  const { progress } = useProgress();
  const [cards, setCards] = useState([]);
  useEffect(() => {
    loadFlashcardIndex().then((f) => setCards(f.decks.flatMap((d) => d.cards)));
  }, []);
  const weak = useMemo(() => weakAreas({ progress, items: catalog.items, cards }).slice(0, 6), [progress, cards]);
  const rubric = weakRubric(progress.mocks);
  return (
    <section className="card">
      <h2 className="dash-h">
        <TrendingDown className="inline-icon" /> Weak areas
      </h2>
      {weak.length || rubric.length ? (
        <>
          <ul className="weak-list">
            {weak.map((w) => {
              const it = getItem(w.itemId);
              return it ? (
                <li key={w.itemId}>
                  <Link to={it.route}>{it.title}</Link>
                  <span className="faint" style={{ fontSize: 12 }}>
                    {w.reasons[0]}
                  </span>
                </li>
              ) : null;
            })}
          </ul>
          {rubric.length > 0 && (
            <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
              Mock interview dimensions to improve: {rubric.map((r) => `${r.title} (${r.avg.toFixed(1)}/4)`).join(', ')}.
            </p>
          )}
          <Link className="btn btn-sm" style={{ marginTop: 8 }} to="/review">
            Start daily review
          </Link>
        </>
      ) : (
        <p className="muted dash-empty">Weak areas appear from quiz answers you missed, forgotten flashcards, low mock-interview scores and topics you mark for revision.</p>
      )}
    </section>
  );
}

export function PracticeCard() {
  const { progress } = useProgress();
  const [exCount, setExCount] = useState(0);
  useEffect(() => {
    loadEstimation().then((e) => setExCount(e.exercises.length));
  }, []);
  const mocks = progress.mocks.filter((m) => m.status === 'done');
  const scores = mocks.map(mockScore).filter((x) => x !== null);
  const solved = Object.values(progress.estimation).filter((e) => e.correct).length;
  const reviewDays = Object.keys(progress.reviewLog).length;
  return (
    <section className="card">
      <h2 className="dash-h">
        <Swords className="inline-icon" /> Practice
      </h2>
      <ul className="plain-list">
        <li>
          <Swords className="inline-icon" /> {mocks.length} mock interviews{scores.length ? ` · average ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)}/4` : ''}
        </li>
        <li>
          <Brain className="inline-icon" /> {reviewDays} day(s) of daily review
        </li>
        <li>
          <Calculator className="inline-icon" /> {solved}/{exCount} estimation exercises solved
        </li>
      </ul>
      <div className="btn-row" style={{ marginTop: 10 }}>
        <Link className="btn btn-sm" to="/mock">
          Mock interview
        </Link>
        <Link className="btn btn-sm" to="/practice/estimation">
          Estimation
        </Link>
      </div>
    </section>
  );
}
