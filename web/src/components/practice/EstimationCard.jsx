import { useState } from 'react';
import { Link } from 'react-router';
import { Calculator, Check, X, Eye } from 'lucide-react';
import { getItem } from '../../content/catalog.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { HastRenderer } from '../markdown/HastRenderer.jsx';
import { DifficultyBadge } from '../common/ui.jsx';

/** Parse "4,000", "4k", "2.5 million", "1.2e6" into a number. */
export function parseEstimate(raw) {
  const s = String(raw).trim().toLowerCase().replace(/,/g, '').replace(/_/g, '');
  const m = /^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*(k|thousand|m|mn|million|b|bn|billion|t|trillion)?$/.exec(s);
  if (!m) return null;
  const mult = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 }[m[2]] || 1;
  return Number(m[1]) * mult;
}

export const withinTolerance = (value, expected, pct) => expected === 0 ? value === 0 : Math.abs(value - expected) / Math.abs(expected) <= pct / 100;

export function EstimationCard({ exercise, onDone }) {
  const { progress, repo } = useProgress();
  const [input, setInput] = useState('');
  const [result, setResult] = useState(null);
  const [showSteps, setShowSteps] = useState(false);
  const st = progress.estimation[exercise.id];
  const check = () => {
    const v = parseEstimate(input);
    if (v === null) return setResult({ error: 'Enter a number, e.g. 4000, 4k or 2.5 million.' });
    const ok = withinTolerance(v, exercise.answer.value, exercise.answer.tolerancePct);
    setResult({ ok, value: v });
    repo.recordEstimationAttempt(exercise.id, { answer: v, correct: ok });
    onDone?.(ok);
  };
  return (
    <article className="card" style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Calculator className="inline-icon" />
        <strong>{exercise.title}</strong>
        <DifficultyBadge level={exercise.level} />
        {st?.correct && <span className="badge badge-success">Solved</span>}
      </div>
      <HastRenderer nodes={exercise.promptHast} />
      {exercise.givens?.length > 0 && (
        <div>
          <div className="rail-label">Assume</div>
          <ul className="mini-list">
            {exercise.givens.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="estimate-answer">
        <label className="sr-only" htmlFor={`ans-${exercise.id}`}>
          Your answer
        </label>
        <input id={`ans-${exercise.id}`} className="input" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && check()} placeholder="Your estimate" />
        <span className="muted">{exercise.answer.unit}</span>
        <button className="btn btn-primary btn-sm" onClick={check} disabled={!input.trim()}>
          Check
        </button>
        <button className="btn btn-sm btn-ghost" onClick={() => setShowSteps((s) => !s)}>
          <Eye /> {showSteps ? 'Hide' : 'Show'} worked answer
        </button>
      </div>
      {result?.error && <p className="callout callout-warning">{result.error}</p>}
      {result && !result.error && (
        <p className={`callout ${result.ok ? 'callout-success' : 'callout-warning'}`}>
          {result.ok ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
          <span>
            {result.ok ? 'Within tolerance' : 'Not within tolerance'} — reference answer ≈ <strong>{exercise.answer.value.toLocaleString()}</strong> {exercise.answer.unit} (±{exercise.answer.tolerancePct}%). You answered{' '}
            {result.value.toLocaleString()}.
          </span>
        </p>
      )}
      {showSteps && (
        <ol className="mini-list" style={{ display: 'grid', gap: 6 }}>
          {exercise.stepsHast.map((s, i) => (
            <li key={i}>
              <HastRenderer nodes={s} className="prose" />
            </li>
          ))}
        </ol>
      )}
      {exercise.lessonIds?.length > 0 && (
        <p className="faint" style={{ fontSize: 12.5 }}>
          Related:{' '}
          {exercise.lessonIds.map((id, i) => (
            <span key={id}>
              {i > 0 && ' · '}
              <Link to={getItem(id)?.route}>{getItem(id)?.title}</Link>
            </span>
          ))}
        </p>
      )}
    </article>
  );
}
