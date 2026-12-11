import { useEffect, useState } from 'react';
import { CloudDownload, WifiOff, Trash2 } from 'lucide-react';

const CACHE = 'sda-offline';

/** "Download everything for offline use" — fills a Cache Storage bucket the service worker reads from. */
export function OfflineSettings() {
  const available = import.meta.env.PROD && typeof window !== 'undefined' && 'caches' in window && 'serviceWorker' in navigator;
  const [status, setStatus] = useState({ state: 'unknown' });

  useEffect(() => {
    if (!available) return;
    (async () => {
      const cache = await caches.open(CACHE);
      const keys = await cache.keys();
      const stored = JSON.parse(localStorage.getItem('sda.offline') || 'null');
      setStatus({ state: keys.length ? 'ready' : 'none', count: keys.length, ...stored });
    })().catch(() => setStatus({ state: 'error' }));
  }, [available]);

  const download = async () => {
    try {
      setStatus({ state: 'downloading', done: 0, total: 0 });
      const manifest = await fetch('/offline-manifest.json', { cache: 'no-store' }).then((r) => r.json());
      const cache = await caches.open(CACHE);
      let done = 0;
      const queue = [...manifest.files];
      const worker = async () => {
        for (let url = queue.shift(); url; url = queue.shift()) {
          try {
            if (!(await cache.match(url))) await cache.add(url);
          } catch { /* skip files that fail; they are fetched online later */ }
          done++;
          if (done % 10 === 0 || done === manifest.files.length) setStatus({ state: 'downloading', done, total: manifest.files.length });
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      const info = { version: manifest.version, bytes: manifest.bytes, at: Date.now() };
      localStorage.setItem('sda.offline', JSON.stringify(info));
      setStatus({ state: 'ready', count: manifest.files.length, ...info });
    } catch (e) {
      setStatus({ state: 'error', message: e.message });
    }
  };
  const clear = async () => {
    await caches.delete(CACHE);
    localStorage.removeItem('sda.offline');
    setStatus({ state: 'none' });
  };

  return (
    <section className="card settings-section" style={{ marginTop: 16 }}>
      <h2 style={{ fontSize: 16 }}>
        <WifiOff className="inline-icon" /> Offline access
      </h2>
      {!available ? (
        <p className="hint" style={{ fontSize: 13.5, color: 'var(--muted)' }}>
          Offline mode works in the production build (<code>npm run build</code> then <code>npm run preview</code>, or the deployed site). It is disabled in the development server so
          code changes are never hidden by a cache.
        </p>
      ) : (
        <>
          <p className="hint" style={{ fontSize: 13.5, color: 'var(--muted)' }}>
            Download every lesson, problem, diagram and tool so the site works without a connection (for example on a commute). You can also install the site as an app from your
            browser menu. Downloadable original files (.apkg, .graffle) are not included.
          </p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={download} disabled={status.state === 'downloading'}>
              <CloudDownload /> {status.state === 'ready' ? 'Update offline copy' : 'Download for offline use'}
            </button>
            {status.state === 'ready' && (
              <button className="btn btn-ghost" onClick={clear}>
                <Trash2 /> Remove offline copy
              </button>
            )}
          </div>
          <p className="faint" style={{ fontSize: 13 }} aria-live="polite">
            {status.state === 'downloading' && `Downloading… ${status.done}/${status.total || '…'} files`}
            {status.state === 'ready' && `Available offline: ${status.count} files${status.bytes ? ` (${(status.bytes / 1e6).toFixed(1)} MB)` : ''}${status.at ? `, updated ${new Date(status.at).toLocaleString()}` : ''}.`}
            {status.state === 'none' && 'Not downloaded yet.'}
            {status.state === 'error' && `Could not complete the download${status.message ? `: ${status.message}` : ''}.`}
          </p>
        </>
      )}
    </section>
  );
}
