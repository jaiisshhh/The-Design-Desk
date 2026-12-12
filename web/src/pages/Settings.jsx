import { useRef, useState } from 'react';
import { Download, Upload, Trash2, Sun, Moon, Monitor } from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext.jsx';
import { useProgress } from '../context/ProgressContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { Dialog, Segmented, useDocumentTitle } from '../components/common/ui.jsx';
import { humanSeconds } from '../services/stats.js';
import { OfflineSettings } from '../components/practice/OfflineSettings.jsx';

export default function Settings() {
  useDocumentTitle('Settings');
  const { prefs, update, reset } = usePreferences();
  const { progress, repo } = useProgress();
  const { toast } = useUi();
  const fileRef = useRef(null);
  const [importData, setImportData] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const size = new Blob([JSON.stringify(progress)]).size;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(repo.exportProgress(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `the-design-desk-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const onFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || typeof data !== 'object' || (!data.progress && !data.lessons)) throw new Error('Not a progress export');
      setImportData(data);
    } catch (err) {
      toast(`Could not import: ${err.message}`);
    }
  };

  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">Settings</div>
        <h1>Preferences & data</h1>
      </header>
      <section className="card settings-section">
        <h2 style={{ fontSize: 16 }}>Appearance & reading</h2>
        <div className="settings-row">
          <div>
            <div className="label">Theme</div>
            <div className="hint">“System” follows your operating system.</div>
          </div>
          <Segmented
            label="Theme"
            value={prefs.theme}
            onChange={(theme) => update({ theme })}
            options={[
              { value: 'light', label: 'Light', icon: Sun },
              { value: 'dark', label: 'Dark', icon: Moon },
              { value: 'system', label: 'System', icon: Monitor },
            ]}
          />
        </div>
        <div className="settings-row">
          <div>
            <div className="label">Reading font size</div>
            <div className="hint">Applies to lesson text and code.</div>
          </div>
          <Segmented
            label="Font size"
            value={prefs.fontScale}
            onChange={(fontScale) => update({ fontScale })}
            options={[
              { value: 0.9, label: 'S' },
              { value: 1, label: 'M' },
              { value: 1.1, label: 'L' },
              { value: 1.2, label: 'XL' },
            ]}
          />
        </div>
        <div className="settings-row">
          <div>
            <div className="label">Content width</div>
            <div className="hint">Maximum line length for reading.</div>
          </div>
          <Segmented
            label="Content width"
            value={prefs.width}
            onChange={(width) => update({ width })}
            options={[
              { value: 'narrow', label: 'Narrow' },
              { value: 'normal', label: 'Normal' },
              { value: 'wide', label: 'Wide' },
            ]}
          />
        </div>
      </section>

      <section className="card settings-section" style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 16 }}>Study timer</h2>
        <div className="settings-row">
          <div>
            <div className="label">Start automatically</div>
            <div className="hint">Start timing when you open a lesson. Otherwise press play.</div>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={prefs.timerAutoStart} onChange={(e) => update({ timerAutoStart: e.target.checked })} /> Auto-start
          </label>
        </div>
        <div className="settings-row">
          <div>
            <div className="label">Pause after inactivity</div>
            <div className="hint">No mouse, keyboard, scroll or touch activity for this long pauses the timer.</div>
          </div>
          <select className="select" style={{ width: 'auto' }} aria-label="Pause after inactivity" value={prefs.inactivityMinutes} onChange={(e) => update({ inactivityMinutes: Number(e.target.value) })}>
            {[1, 2, 3, 5, 10, 15].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </div>
        <p className="hint" style={{ fontSize: 13 }}>
          The timer also pauses when the tab is hidden, and only one tab counts at a time. Total recorded:{' '}
          {humanSeconds(Object.values(progress.lessons).reduce((a, l) => a + (l.studySeconds || 0), 0))}.
        </p>
      </section>

      <OfflineSettings />

      <section className="card settings-section" style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 16 }}>Your data</h2>
        <p className="hint" style={{ fontSize: 13.5, color: 'var(--muted)' }}>
          Progress, bookmarks, notes, flashcard reviews and study time are stored only in this browser (localStorage, {Math.round(size / 1024)} KB). Export a backup to move them
          to another browser — and later into your account when accounts are added.
        </p>
        <div className="btn-row">
          <button className="btn" onClick={exportJson}>
            <Download /> Export progress (JSON)
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <Upload /> Import progress…
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onFile} />
          <button className="btn btn-ghost" onClick={() => setConfirmReset(true)}>
            <Trash2 /> Reset all progress
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => {
              reset();
              toast('Preferences reset');
            }}
          >
            Reset preferences
          </button>
        </div>
      </section>

      <Dialog open={Boolean(importData)} onClose={() => setImportData(null)} title="Import progress">
        <div className="dialog-body">
          <p style={{ fontSize: 14 }}>
            Exported {importData?.exportedAt ? new Date(importData.exportedAt).toLocaleString() : 'at an unknown time'}. How should it be combined with your current progress?
          </p>
          <ul className="mini-list">
            <li>
              <strong>Merge</strong> keeps the most advanced status per lesson, the larger study time and the newest notes.
            </li>
            <li>
              <strong>Replace</strong> discards current progress and uses the file as-is.
            </li>
          </ul>
          <div className="btn-row" style={{ marginTop: 16 }}>
            <button
              className="btn btn-primary"
              onClick={() => {
                repo.importProgress(importData, { mode: 'merge' });
                setImportData(null);
                toast('Progress merged');
              }}
            >
              Merge
            </button>
            <button
              className="btn"
              onClick={() => {
                repo.importProgress(importData, { mode: 'replace' });
                setImportData(null);
                toast('Progress replaced');
              }}
            >
              Replace
            </button>
            <button className="btn btn-ghost" onClick={() => setImportData(null)}>
              Cancel
            </button>
          </div>
        </div>
      </Dialog>
      <Dialog open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset all progress?">
        <div className="dialog-body">
          <p style={{ fontSize: 14 }}>This permanently deletes completion, study time, bookmarks, notes, practice work, flashcard history and your plan from this browser. Export a backup first if you might want it back.</p>
          <div className="btn-row" style={{ marginTop: 16 }}>
            <button className="btn" onClick={exportJson}>
              <Download /> Export first
            </button>
            <button
              className="btn btn-primary"
              style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}
              onClick={() => {
                repo.reset();
                setConfirmReset(false);
                toast('All progress has been reset');
              }}
            >
              Delete everything
            </button>
            <button className="btn btn-ghost" onClick={() => setConfirmReset(false)}>
              Cancel
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
