import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { createIndexAsync, runSearch, catalogContext } from '../../services/search.js';
import { Search, CornerDownLeft, BookOpen, MessageSquare, Boxes, Brain, Library, Hash, X } from 'lucide-react';
import { loadSearchDocs, getItem, getModule, catalog } from '../../content/catalog.js';
import { useUi } from '../../context/UiContext.jsx';
import { DifficultyBadge } from '../common/ui.jsx';

const KIND = {
  lesson: { label: 'Lesson', icon: BookOpen },
  problem: { label: 'Interview problem', icon: MessageSquare },
  ood: { label: 'OOD problem', icon: Boxes },
  flashcard: { label: 'Flashcard', icon: Brain },
  resource: { label: 'Resource', icon: Library },
  term: { label: 'Definition', icon: Hash },
  estimation: { label: 'Estimation exercise', icon: Hash },
};

let indexPromise;
function getIndex() {
  if (!indexPromise)
    indexPromise = loadSearchDocs()
      .then((docs) => createIndexAsync(docs, catalogContext(catalog)))
      .catch((e) => {
        indexPromise = null; // allow a retry
        throw e;
      });
  return indexPromise;
}

/** Start loading and indexing in the background (called when the user shows intent to search). */
export function warmSearch() {
  getIndex().catch(() => {});
}

function snippet(text, terms) {
  if (!text) return null;
  const lower = text.toLowerCase();
  let pos = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (pos < 0 || i < pos)) pos = i;
  }
  const start = Math.max(0, pos - 60);
  const raw = (start > 0 ? '…' : '') + text.slice(start, start + 170) + (text.length > start + 170 ? '…' : '');
  if (!terms.length) return raw;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return raw.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

export default function SearchDialog({ onClose }) {
  const { searchQuery } = useUi();
  const [q, setQ] = useState(searchQuery || '');
  const [ms, setMs] = useState(null);
  const [indexError, setIndexError] = useState(false);
  const [active, setActive] = useState(0);
  const [kind, setKind] = useState('all');
  const navigate = useNavigate();
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    let alive = true;
    getIndex().then((index) => alive && setMs(index), () => alive && setIndexError(true));
    inputRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      alive = false;
      document.body.style.overflow = prev;
    };
  }, []);

  const results = useMemo(() => runSearch(ms, q, { kind }), [ms, q, kind]);

  useEffect(() => setActive(0), [q, kind]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const go = (r) => {
    if (!r) return;
    onClose();
    navigate(r.route);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(results[active]);
    } else if (e.key === 'Escape') {
      onClose();
    }
  };
  const terms = q.trim().split(/\s+/).filter((t) => t.length > 1);

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog search-dialog" role="dialog" aria-modal="true" aria-label="Search">
        <div className="search-box">
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search lessons, problems, definitions, flashcards, resources…"
            aria-label="Search"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="search-results"
            aria-activedescendant={results[active] ? `sr-${active}` : undefined}
          />
          <button className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close search">
            <X />
          </button>
        </div>
        <div className="chip-row search-kinds">
          {['all', 'lesson', 'problem', 'ood', 'term', 'flashcard', 'resource'].map((k) => (
            <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : KIND[k].label}
            </button>
          ))}
        </div>
        <ul className="search-results" id="search-results" role="listbox" ref={listRef}>
          {!ms && !indexError && <li className="search-empty">Building the search index…</li>}
          {indexError && <li className="search-empty">Search couldn’t load. Check your connection, then close and reopen search.</li>}
          {ms && q.trim().length < 2 && <li className="search-empty">Type at least two characters. Try "database replication", "cache-aside", "CAP" or "url shortener".</li>}
          {ms && q.trim().length >= 2 && !results.length && <li className="search-empty">No results for "{q}".</li>}
          {results.map((r, i) => {
            const K = KIND[r.kind] || KIND.lesson;
            const it = r.itemId ? getItem(r.itemId) : null;
            const mod = it ? getModule(it.moduleId) : null;
            return (
              <li
                key={r.id}
                id={`sr-${i}`}
                data-idx={i}
                role="option"
                aria-selected={i === active}
                className={`search-result${i === active ? ' active' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(r)}
              >
                <K.icon className="search-result-icon" aria-hidden="true" />
                <div className="search-result-body">
                  <div className="search-result-title">
                    {r.title}
                    {r.section && <span className="muted"> › {r.section}</span>}
                  </div>
                  <div className="search-result-snippet">{snippet(r.text, terms)}</div>
                  <div className="search-result-meta">
                    <span>{K.label}</span>
                    {mod && <span>· {mod.title}</span>}
                    {it?.difficulty && r.kind !== 'resource' && <DifficultyBadge level={it.difficulty} />}
                    {it?.supplementary && r.kind === 'lesson' && <span className="badge badge-supplementary">Supplementary</span>}
                  </div>
                </div>
                {i === active && <CornerDownLeft className="search-result-enter" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
        <div className="search-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navigate · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close
          </span>
          <span>{results.length ? `${results.length} results` : ''}</span>
        </div>
      </div>
    </div>
  );
}
