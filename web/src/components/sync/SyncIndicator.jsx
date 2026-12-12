import { Link } from 'react-router';
import { Cloud, CloudOff, RefreshCw, TriangleAlert, LogIn } from 'lucide-react';
import { useSync } from '../../services/sync/index.js';

const ago = (ts) => {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
};

/** Small top-bar status: signed out / syncing / synced / offline / error. Links to /account. */
export function SyncIndicator() {
  const { status, username, lastSyncedAt } = useSync();
  const map = {
    'signed-out': { icon: LogIn, label: 'Sign in to sync', cls: '' },
    syncing: { icon: RefreshCw, label: 'Syncing…', cls: 'spin' },
    idle: { icon: Cloud, label: `Synced ${ago(lastSyncedAt)}`, cls: 'ok' },
    pending: { icon: Cloud, label: 'Changes waiting to sync', cls: '' },
    offline: { icon: CloudOff, label: 'Offline — will sync later', cls: 'warn' },
    error: { icon: TriangleAlert, label: 'Sync problem', cls: 'bad' },
  };
  const m = map[status] || map.idle;
  return (
    <Link to="/account" className={`btn btn-ghost btn-icon sync-indicator ${m.cls}`} title={username ? `${username}: ${m.label}` : m.label} aria-label={m.label}>
      <m.icon />
    </Link>
  );
}
