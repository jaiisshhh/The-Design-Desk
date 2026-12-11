import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Timer } from 'lucide-react';
import { StudyTimer } from '../../services/progress/StudyTimer.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { usePreferences } from '../../context/PreferencesContext.jsx';
import { formatDuration } from '../../services/stats.js';

const REASON = {
  active: 'Counting',
  paused: 'Paused',
  hidden: 'Paused — tab hidden',
  idle: 'Paused — no activity',
  'other-tab': 'Counting in another tab',
};

/** Starts a StudyTimer for the item and exposes its live state. */
export function useStudyTimer(itemId, { enabled = true, onFlush } = {}) {
  const { repo } = useProgress();
  const { prefs } = usePreferences();
  const [state, setState] = useState({ reason: 'paused', running: false, sessionSeconds: 0, userPaused: !prefs.timerAutoStart });
  const timerRef = useRef(null);
  const flushRef = useRef(onFlush);
  flushRef.current = onFlush;

  useEffect(() => {
    if (!itemId || !enabled) return undefined;
    const t = new StudyTimer({
      itemId,
      autoStart: prefs.timerAutoStart,
      inactivityMs: Math.max(1, prefs.inactivityMinutes) * 60_000,
      onFlush: (id, seconds) => (flushRef.current ? flushRef.current(id, seconds) : repo.addStudyTime(id, seconds)),
    }).start();
    timerRef.current = t;
    const unsub = t.subscribe(setState);
    return () => {
      unsub();
      t.stop();
      timerRef.current = null;
    };
  }, [itemId, enabled, prefs.timerAutoStart, prefs.inactivityMinutes, repo]);

  return { state, toggle: () => timerRef.current?.toggle() };
}

/** Compact "Estimated reading / Study time" widget. */
export function StudyTimerWidget({ timer, totalSeconds, estimateLabel, compact = false }) {
  const { state, toggle } = timer;
  const total = (totalSeconds || 0) + Math.floor(state.pendingSeconds || 0);
  return (
    <div className={`timer-widget${state.running ? ' running' : ''}${compact ? ' compact' : ''}`}>
      <Timer className="timer-icon" aria-hidden="true" />
      <div className="timer-text">
        {!compact && estimateLabel && <div className="timer-est">{estimateLabel}</div>}
        <div className="timer-study" aria-live="off">
          Study time <strong className="tabular">{formatDuration(total)}</strong>
        </div>
        {!compact && <div className="timer-reason">{REASON[state.reason] || state.reason}</div>}
      </div>
      <button className="btn btn-ghost btn-icon btn-sm" onClick={toggle} aria-label={state.userPaused ? 'Resume study timer' : 'Pause study timer'} title={state.userPaused ? 'Resume timer' : 'Pause timer'}>
        {state.userPaused ? <Play /> : <Pause />}
      </button>
    </div>
  );
}
