import { useState } from 'react';
import { Cloud, CloudOff, LogOut, RefreshCw, UserPlus, LogIn, ShieldCheck } from 'lucide-react';
import { useSync } from '../services/sync/index.js';
import { Segmented, useDocumentTitle } from '../components/common/ui.jsx';

export default function Account() {
  useDocumentTitle('Account & sync');
  const { status, username, lastSyncedAt, error, engine } = useSync();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ username: '', password: '' });
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    await (mode === 'register' ? engine.register(form.username, form.password) : engine.login(form.username, form.password));
    setBusy(false);
    setForm((f) => ({ ...f, password: '' }));
  };

  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">Account</div>
        <h1>Sync across devices</h1>
        <p>
          Sign in on each device with the same username to keep progress, bookmarks, notes, flashcard reviews and study time in sync. Everything still works without an account —
          progress is then stored only in this browser.
        </p>
      </header>

      {username ? (
        <section className="card account-card">
          <div className="account-row">
            {status === 'offline' ? <CloudOff aria-hidden="true" /> : <Cloud aria-hidden="true" />}
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 650 }}>Signed in as {username}</div>
              <div className="muted" style={{ fontSize: 13.5 }}>
                {status === 'syncing' && 'Syncing…'}
                {(status === 'idle' || status === 'pending') && `Last synced ${lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : '—'}`}
                {status === 'offline' && 'You are offline. Changes are saved here and will sync when you reconnect.'}
                {status === 'error' && `Sync problem: ${error}`}
              </div>
            </div>
          </div>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button className="btn btn-sm" onClick={() => engine.sync()} disabled={status === 'syncing'}>
              <RefreshCw /> Sync now
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => engine.logout()}>
              <LogOut /> Sign out
            </button>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
            Signing out keeps this device's progress; it just stops syncing.
          </p>
        </section>
      ) : (
        <section className="card account-card">
          <Segmented
            label="Sign in or create an account"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'login', label: 'Sign in', icon: LogIn },
              { value: 'register', label: 'Create account', icon: UserPlus },
            ]}
          />
          <form onSubmit={submit} className="account-form">
            <div className="field">
              <label htmlFor="acc-user">Username</label>
              <input id="acc-user" className="input" autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required minLength={3} maxLength={32} />
            </div>
            <div className="field">
              <label htmlFor="acc-pass">Password</label>
              <input
                id="acc-pass"
                className="input"
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                required
                minLength={8}
              />
              {mode === 'register' && <span className="field-hint">At least 8 characters. Use a password you don't use elsewhere.</span>}
            </div>
            {error && (
              <p className="callout callout-warning" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'register' ? 'Create account & sync' : 'Sign in & sync'}
            </button>
            <p className="muted" style={{ fontSize: 13 }}>
              Progress already on this device is merged into your account on first sign-in — nothing is lost.
            </p>
          </form>
        </section>
      )}

      <section className="callout" style={{ marginTop: 18 }}>
        <ShieldCheck aria-hidden="true" />
        <span>
          Only a username, a salted password hash (PBKDF2) and your progress document are stored. Passwords are never stored or logged in plain text; the sign-in cookie cannot be
          read by page scripts.
        </span>
      </section>
    </div>
  );
}
