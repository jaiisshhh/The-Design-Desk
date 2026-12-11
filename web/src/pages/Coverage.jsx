import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { loadCoverage } from '../content/catalog.js';
import { useAsync } from '../hooks/useContent.js';
import { Loading, Tabs, useDocumentTitle } from '../components/common/ui.jsx';

/** Development-only inspector for the mapping between the repository and the website. */
export default function Coverage() {
  useDocumentTitle('Coverage inspector');
  const { data } = useAsync(() => loadCoverage(), []);
  const [tab, setTab] = useState('summary');
  const [q, setQ] = useState('');
  const sections = useMemo(() => (data ? data.sections.filter((s) => !q || `${s.key} ${s.title} ${s.owner}`.toLowerCase().includes(q.toLowerCase())) : []), [data, q]);
  if (!data) return <Loading />;
  const byStatus = data.files.reduce((a, f) => ((a[f.status] = (a[f.status] || 0) + 1), a), {});
  const mapped = data.sections.filter((s) => s.owner).length;
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Development only</div>
        <h1>Content coverage inspector</h1>
        <p>
          Generated {new Date(data.generatedAt).toLocaleString()} by <code>npm run content</code>. The full report is <code>planning/coverage-report.md</code>.
        </p>
      </header>
      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <div className="stat">
          <span className="stat-value">
            {mapped}/{data.sections.length}
          </span>
          <span className="stat-label">Source sections mapped</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.files.length}</span>
          <span className="stat-label">Repository files classified</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.assets.filter((a) => a.publicUrl).length}/{data.assets.length}</span>
          <span className="stat-label">Images served locally</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.brokenLinks.length}</span>
          <span className="stat-label">Broken internal links</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.errors.length}</span>
          <span className="stat-label">Pipeline errors</span>
        </div>
        <div className="stat">
          <span className="stat-value">{data.externalLinkOccurrences}</span>
          <span className="stat-label">External link occurrences</span>
        </div>
      </div>
      <Tabs
        label="Coverage views"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'summary', label: 'Files' },
          { id: 'sections', label: 'Sections', count: data.sections.length },
          { id: 'assets', label: 'Images', count: data.assets.length },
          { id: 'issues', label: 'Issues', count: data.errors.length + data.brokenLinks.length + data.warnings.length },
        ]}
      />
      <div style={{ marginTop: 14 }}>
        {tab === 'summary' && (
          <>
            <p className="muted" style={{ fontSize: 13.5, marginBottom: 10 }}>
              {Object.entries(byStatus).map(([k, v]) => `${k}: ${v}`).join(' · ')}
            </p>
            <div className="table-scroll">
              <table className="data-table coverage-table">
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Destination / note</th>
                  </tr>
                </thead>
                <tbody>
                  {data.files.map((f) => (
                    <tr key={f.path}>
                      <td className="mono">{f.path}</td>
                      <td>{f.role}</td>
                      <td>{f.status}</td>
                      <td>
                        {f.destination?.startsWith('/') ? <Link to={f.destination.split('#')[0]}>{f.destination}</Link> : f.destination} {f.note && <span className="faint">— {f.note}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {tab === 'sections' && (
          <>
            <input className="input" style={{ maxWidth: 360, marginBottom: 10 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter sections…" aria-label="Filter sections" />
            <div className="table-scroll">
              <table className="data-table coverage-table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Source section</th>
                    <th>Owner</th>
                    <th>Destination</th>
                  </tr>
                </thead>
                <tbody>
                  {sections.map((s) => (
                    <tr key={s.key}>
                      <td className="tabular">{s.line}</td>
                      <td>
                        <div>{s.title}</div>
                        <div className="faint mono" style={{ fontSize: 11 }}>
                          {s.key}
                        </div>
                      </td>
                      <td>{s.owner || <strong style={{ color: 'var(--danger)' }}>UNMAPPED</strong>}</td>
                      <td>{s.destination && <Link to={s.destination}>{s.destination}</Link>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {tab === 'assets' && (
          <div className="table-scroll">
            <table className="data-table coverage-table">
              <thead>
                <tr>
                  <th>Image</th>
                  <th>Resolution</th>
                  <th>Uses</th>
                </tr>
              </thead>
              <tbody>
                {data.assets.map((a) => (
                  <tr key={a.key}>
                    <td className="mono" style={{ wordBreak: 'break-all' }}>
                      {a.publicUrl ? <a href={a.publicUrl}>{a.key}</a> : a.remoteUrl}
                    </td>
                    <td>{a.resolution}</td>
                    <td className="tabular">{a.uses}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === 'issues' && (
          <div className="grid" style={{ gap: 12 }}>
            <div className="card">
              <strong>Pipeline errors ({data.errors.length})</strong>
              <ul className="mini-list">{data.errors.length ? data.errors.map((e) => <li key={e}>{e}</li>) : <li>None</li>}</ul>
            </div>
            <div className="card">
              <strong>Broken internal links ({data.brokenLinks.length})</strong>
              <ul className="mini-list">{data.brokenLinks.length ? data.brokenLinks.map((b, i) => <li key={i}>{`${b.ownerId}: ${b.href} — ${b.reason}`}</li>) : <li>None</li>}</ul>
            </div>
            <div className="card">
              <strong>Warnings ({data.warnings.length})</strong>
              <ul className="mini-list">{data.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
            {data.changes && (
              <div className="card">
                <strong>Changes since previous ingest</strong>
                <p className="muted" style={{ fontSize: 13 }}>
                  added {data.changes.added.length} · modified {data.changes.modified.length} · removed {data.changes.removed.length}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
