import { useState } from 'react';
import { Link } from 'react-router';
import { Bookmark, NotebookPen, Repeat, Flag, Trash2 } from 'lucide-react';
import { getItem } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { EmptyState, StatusIcon, Tabs, DifficultyBadge, useDocumentTitle } from '../components/common/ui.jsx';
import { statusOf } from '../services/stats.js';

export default function Bookmarks() {
  useDocumentTitle('Bookmarks & notes');
  const { progress, repo } = useProgress();
  const [tab, setTab] = useState('bookmarks');
  const bookmarks = repo.getBookmarks().map((b) => ({ ...b, it: getItem(b.id) })).filter((b) => b.it);
  const notes = Object.entries(progress.notes)
    .map(([key, n]) => ({ key, it: getItem(key.replace(/^practice:/, '')), practice: key.startsWith('practice:'), ...n }))
    .filter((n) => n.it)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const revision = Object.entries(progress.revisionTopics).map(([id, at]) => ({ it: getItem(id), at })).filter((x) => x.it);
  const revisit = Object.entries(progress.interview).filter(([, v]) => v.revisit).map(([id]) => getItem(id)).filter(Boolean);
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">Saved</div>
        <h1>Bookmarks & notes</h1>
        <p>Your saved lessons, interview questions, personal notes and revision list. Stored locally in this browser — export them from Settings.</p>
      </header>
      <Tabs
        label="Saved items"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'bookmarks', label: 'Bookmarks', icon: Bookmark, count: bookmarks.length },
          { id: 'notes', label: 'Notes', icon: NotebookPen, count: notes.length },
          { id: 'revision', label: 'For revision', icon: Repeat, count: revision.length },
          { id: 'revisit', label: 'Problems to revisit', icon: Flag, count: revisit.length },
        ]}
      />
      <div style={{ marginTop: 16 }} role="tabpanel">
        {tab === 'bookmarks' &&
          (bookmarks.length ? (
            <ul className="item-list">
              {bookmarks.map(({ it, createdAt }) => (
                <li key={it.id} className="item-row">
                  <StatusIcon status={statusOf(progress, it.id)} size={18} />
                  <div className="item-row-main">
                    <Link className="item-row-title" to={it.route}>
                      {it.title}
                    </Link>
                    <div className="item-row-meta">
                      <span>{it.type === 'lesson' ? 'Lesson' : it.type === 'problem' ? 'System design problem' : 'OOD problem'}</span>
                      <span>Saved {new Date(createdAt).toLocaleDateString()}</span>
                    </div>
                  </div>
                  <DifficultyBadge level={it.difficulty} />
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => repo.removeBookmark(it.id)} aria-label={`Remove bookmark ${it.title}`}>
                    <Trash2 />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Bookmark} title="No bookmarks yet">
              Use the Bookmark button on any lesson or interview question to save it here.
            </EmptyState>
          ))}
        {tab === 'notes' &&
          (notes.length ? (
            <div className="grid" style={{ gap: 12 }}>
              {notes.map((n) => (
                <article key={n.key} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <Link to={n.practice ? `${n.it.route}/practice` : n.it.route} style={{ fontWeight: 650 }}>
                      {n.it.title}
                      {n.practice ? ' — practice notes' : ''}
                    </Link>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {new Date(n.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  <p style={{ whiteSpace: 'pre-wrap', fontSize: 14, marginTop: 8, color: 'var(--text-2)' }}>{n.text}</p>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState icon={NotebookPen} title="No notes yet">
              Every lesson and problem has a notes box at the bottom. Notes save automatically.
            </EmptyState>
          ))}
        {tab === 'revision' &&
          (revision.length ? (
            <ul className="item-list">
              {revision.map(({ it }) => (
                <li key={it.id} className="item-row">
                  <StatusIcon status={statusOf(progress, it.id)} size={18} />
                  <div className="item-row-main">
                    <Link className="item-row-title" to={it.route}>
                      {it.title}
                    </Link>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => repo.toggleRevisionTopic(it.id)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Repeat} title="Nothing marked for revision">
              Use “Mark for revision” on a lesson header to build a personal revision list.
            </EmptyState>
          ))}
        {tab === 'revisit' &&
          (revisit.length ? (
            <ul className="item-list">
              {revisit.map((it) => (
                <li key={it.id} className="item-row">
                  <Flag className="inline-icon" />
                  <div className="item-row-main">
                    <Link className="item-row-title" to={`${it.route}/practice`}>
                      {it.title}
                    </Link>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => repo.updateInterview(it.id, { revisit: false })}>
                    Done
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Flag} title="No problems flagged">
              Use “Revisit later” on an interview question to queue it here.
            </EmptyState>
          ))}
      </div>
    </div>
  );
}
