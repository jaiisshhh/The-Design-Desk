import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Highlighter, StickyNote, Pin, Trash2, Volume2, Pause, Square, Printer, Play } from 'lucide-react';
import { items, getItem } from '../../content/catalog.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { StatusIcon } from '../common/ui.jsx';
import { statusOf } from '../../services/stats.js';

const supportsHighlights = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

/** Text nodes of the container (skipping buttons/toolbars) with their offsets in the joined text. */
function textIndex(container) {
  const nodes = [];
  let text = '';
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('button, .code-head, .diagram-zoom-hint, .heading-anchor, .sr-only') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push({ node: n, start: text.length });
    text += n.nodeValue;
  }
  return { nodes, text };
}
function offsetOf(index, node, offset) {
  const hit = index.nodes.find((x) => x.node === node);
  return hit ? hit.start + offset : -1;
}
function rangeFor(index, start, end) {
  const locate = (pos) => {
    for (let i = index.nodes.length - 1; i >= 0; i--) if (index.nodes[i].start <= pos) return { node: index.nodes[i].node, offset: Math.min(pos - index.nodes[i].start, index.nodes[i].node.nodeValue.length) };
    return null;
  };
  const a = locate(start);
  const b = locate(end);
  if (!a || !b) return null;
  const r = document.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}
/** Find a stored highlight again: prefer prefix+text+suffix, then text alone. */
function findHighlight(index, h) {
  const full = index.text;
  let at = full.indexOf(h.prefix + h.text + h.suffix);
  if (at >= 0) at += h.prefix.length;
  else at = full.indexOf(h.text);
  return at >= 0 ? rangeFor(index, at, at + h.text.length) : null;
}

/** Applies stored highlights to a rendered article and offers a selection toolbar. */
export function useHighlights(containerRef, itemId, ready) {
  const { progress, repo } = useProgress();
  const { toast } = useUi();
  const list = progress.highlights[itemId] || [];
  const [toolbar, setToolbar] = useState(null);

  useEffect(() => {
    if (!ready || !supportsHighlights || !containerRef.current) return undefined;
    const index = textIndex(containerRef.current);
    const plain = [];
    const noted = [];
    for (const h of list) {
      const r = findHighlight(index, h);
      if (r) (h.note ? noted : plain).push(r);
    }
    CSS.highlights.set('sda-highlight', new Highlight(...plain));
    CSS.highlights.set('sda-highlight-note', new Highlight(...noted));
    return () => {
      CSS.highlights.delete('sda-highlight');
      CSS.highlights.delete('sda-highlight-note');
    };
  }, [ready, list, containerRef]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !ready) return undefined;
    const onUp = () => {
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return setToolbar(null);
        const range = sel.getRangeAt(0);
        if (!el.contains(range.commonAncestorContainer)) return setToolbar(null);
        const index = textIndex(el);
        const start = offsetOf(index, range.startContainer, range.startOffset);
        const end = offsetOf(index, range.endContainer, range.endOffset);
        if (start < 0 || end <= start || end - start > 1200) return setToolbar(null);
        const text = index.text.slice(start, end);
        if (text.trim().length < 3) return setToolbar(null);
        const rect = range.getBoundingClientRect();
        let anchor = null;
        const headings = [...el.querySelectorAll('h2[id], h3[id], h4[id]')];
        for (const h of headings) if (h.getBoundingClientRect().top <= rect.top) anchor = h.id;
        setToolbar({ x: rect.left + rect.width / 2, y: rect.top - 8, text, prefix: index.text.slice(Math.max(0, start - 32), start), suffix: index.text.slice(end, end + 32), anchor });
      }, 0);
    };
    const onDown = (e) => !e.target.closest?.('.selection-toolbar') && setToolbar(null);
    const onScroll = () => setToolbar(null);
    el.addEventListener('mouseup', onUp);
    el.addEventListener('keyup', onUp);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('mouseup', onUp);
      el.removeEventListener('keyup', onUp);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll);
    };
  }, [containerRef, ready]);

  const act = (kind) => {
    const t = toolbar;
    if (!t) return;
    const base = { text: t.text, prefix: t.prefix, suffix: t.suffix, anchor: t.anchor };
    if (kind === 'pin') {
      const it = getItem(itemId);
      repo.togglePin({ id: `quote:${itemId}:${Date.now()}`, kind: 'quote', title: it?.title || itemId, text: t.text, itemId, anchor: t.anchor });
      toast('Pinned to your cheat sheet');
    } else {
      const note = kind === 'note' ? window.prompt('Note for this highlight:') || '' : '';
      repo.addHighlight(itemId, { ...base, note });
      toast(note ? 'Highlight with note saved' : 'Highlight saved');
    }
    window.getSelection()?.removeAllRanges();
    setToolbar(null);
  };

  const element = toolbar ? (
    <div className="selection-toolbar no-print" style={{ left: toolbar.x, top: toolbar.y }} role="toolbar" aria-label="Selection actions">
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => act('highlight')}>
        <Highlighter /> Highlight
      </button>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => act('note')}>
        <StickyNote /> Add note
      </button>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => act('pin')}>
        <Pin /> Pin
      </button>
    </div>
  ) : null;
  return { toolbar: element, highlights: list, supported: supportsHighlights };
}

export function HighlightsPanel({ itemId, containerRef }) {
  const { progress, repo } = useProgress();
  const list = progress.highlights[itemId] || [];
  const jump = (h) => {
    const el = containerRef.current;
    if (!el) return;
    const r = findHighlight(textIndex(el), h);
    if (r) window.scrollTo({ top: window.scrollY + r.getBoundingClientRect().top - 120, behavior: 'smooth' });
  };
  return (
    <div>
      <div className="rail-label">
        <Highlighter className="inline-icon" /> My highlights ({list.length})
      </div>
      {!list.length ? (
        <p className="faint" style={{ fontSize: 12.5 }}>
          Select text in the lesson to highlight it, add a note or pin it to your cheat sheet.
        </p>
      ) : (
        <ul className="hl-list">
          {list.map((h) => (
            <li key={h.id} className={`hl-item${h.note ? ' has-note' : ''}`}>
              <span className="hl-text" role="button" tabIndex={0} onClick={() => jump(h)} onKeyDown={(e) => e.key === 'Enter' && jump(h)} title="Jump to highlight">
                “{h.text}”
              </span>
              {h.note && <div className="hl-note">{h.note}</div>}
              <div className="hl-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => repo.updateHighlight(itemId, h.id, { note: window.prompt('Note:', h.note || '') ?? h.note })}>
                  <StickyNote /> Note
                </button>
                <button className="btn btn-ghost btn-icon btn-sm" onClick={() => repo.removeHighlight(itemId, h.id)} aria-label="Delete highlight">
                  <Trash2 />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Read the article aloud with the browser's built-in speech synthesis (no network). */
export function ReadAloud({ containerRef }) {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [state, setState] = useState('idle'); // idle | playing | paused
  const [rate, setRate] = useState(1);
  const queue = useRef([]);
  const pos = useRef(0);
  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    queue.current = [];
    pos.current = 0;
    setState('idle');
    if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('sda-reading');
  }, [supported]);
  useEffect(() => stop, [stop]);
  if (!supported) return null;
  const speakNext = () => {
    const el = queue.current[pos.current];
    if (!el) return stop();
    const u = new SpeechSynthesisUtterance(el.innerText);
    u.rate = rate;
    u.onend = () => {
      pos.current += 1;
      if (queue.current.length) speakNext();
    };
    if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
      const r = document.createRange();
      r.selectNodeContents(el);
      CSS.highlights.set('sda-reading', new Highlight(r));
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    window.speechSynthesis.speak(u);
  };
  const play = () => {
    if (state === 'paused') {
      window.speechSynthesis.resume();
      return setState('playing');
    }
    const root = containerRef.current;
    if (!root) return;
    queue.current = [...root.querySelectorAll('h2, h3, h4, p, li, td, th, figcaption, blockquote')].filter((el) => !el.closest('pre, .code-block, li li') && el.innerText.trim());
    pos.current = 0;
    window.speechSynthesis.cancel();
    setState('playing');
    speakNext();
  };
  return (
    <div className="reader-bar no-print" aria-label="Read aloud">
      {state === 'playing' ? (
        <button className="btn btn-sm" onClick={() => (window.speechSynthesis.pause(), setState('paused'))}>
          <Pause /> Pause
        </button>
      ) : (
        <button className="btn btn-sm" onClick={play}>
          {state === 'paused' ? <Play /> : <Volume2 />} {state === 'paused' ? 'Resume' : 'Read aloud'}
        </button>
      )}
      {state !== 'idle' && (
        <button className="btn btn-sm btn-ghost" onClick={stop}>
          <Square /> Stop
        </button>
      )}
      <select className="select select-sm" style={{ width: 'auto' }} value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Reading speed">
        {[0.8, 1, 1.2, 1.5].map((r) => (
          <option key={r} value={r}>
            {r}×
          </option>
        ))}
      </select>
    </div>
  );
}

export function PrintButton({ label = 'Print / PDF' }) {
  return (
    <button className="btn btn-sm no-print" onClick={() => window.print()}>
      <Printer /> {label}
    </button>
  );
}

/** Interview problems that use this lesson (as a linked concept or a prerequisite). */
export function WhereUsed({ itemId }) {
  const { progress } = useProgress();
  const used = useMemo(() => items.filter((i) => i.type === 'problem' && ((i.concepts || []).includes(itemId) || (i.prerequisites || []).includes(itemId))), [itemId]);
  if (!used.length) return null;
  return (
    <div className="where-used">
      <div className="rail-label">Used in {used.length} interview problem{used.length > 1 ? 's' : ''}</div>
      <ul className="plain-list">
        {used.slice(0, 8).map((p) => (
          <li key={p.id}>
            <Link to={p.route} className="item-link">
              <StatusIcon status={statusOf(progress, p.id)} size={14} />
              <span>{p.title}</span>
            </Link>
          </li>
        ))}
      </ul>
      {used.length > 8 && <p className="faint" style={{ fontSize: 12 }}>+{used.length - 8} more</p>}
    </div>
  );
}

export function PinButton({ pin, label = true }) {
  const { progress, repo } = useProgress();
  const on = progress.pins.some((p) => p.id === pin.id);
  return (
    <button className={`btn btn-ghost btn-sm pin-btn${on ? ' is-active' : ''}`} aria-pressed={on} onClick={() => repo.togglePin(pin)} title={on ? 'Unpin from cheat sheet' : 'Pin to cheat sheet'}>
      <Pin /> {label && (on ? 'Pinned' : 'Pin')}
    </button>
  );
}
