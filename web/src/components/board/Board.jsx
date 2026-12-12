import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Monitor, Globe, Cloud, Split, Server, Cog, Workflow, Inbox, Waves, Zap, Database, Table2, Archive, Search, ChartBar, ExternalLink, Clock, Activity,
  Trash2, Link2, MousePointer2, Download, Eraser, PencilRuler, Undo2,
} from 'lucide-react';

export const NODE_TYPES = {
  client: { label: 'Client', icon: Monitor, tone: 'client' },
  dns: { label: 'DNS', icon: Globe, tone: 'edge' },
  cdn: { label: 'CDN', icon: Cloud, tone: 'edge' },
  lb: { label: 'Load balancer', icon: Split, tone: 'lb' },
  web: { label: 'Web server', icon: Server, tone: 'app' },
  service: { label: 'Service / API', icon: Cog, tone: 'app' },
  worker: { label: 'Worker', icon: Workflow, tone: 'app' },
  queue: { label: 'Queue', icon: Inbox, tone: 'async' },
  stream: { label: 'Stream / log', icon: Waves, tone: 'async' },
  cache: { label: 'Cache', icon: Zap, tone: 'cache' },
  sql: { label: 'SQL database', icon: Database, tone: 'data' },
  nosql: { label: 'NoSQL store', icon: Table2, tone: 'data' },
  'object-store': { label: 'Object store', icon: Archive, tone: 'data' },
  search: { label: 'Search index', icon: Search, tone: 'data' },
  analytics: { label: 'Analytics', icon: ChartBar, tone: 'data' },
  external: { label: 'External', icon: ExternalLink, tone: 'ext' },
  scheduler: { label: 'Scheduler', icon: Clock, tone: 'app' },
  monitor: { label: 'Monitoring', icon: Activity, tone: 'ext' },
};
const CELL_W = 150;
const CELL_H = 92;
const NODE_W = 124;
const NODE_H = 56;
export const GRID_COLS = 10;
export const GRID_ROWS = 8;

const center = (n) => ({ cx: n.x * CELL_W + CELL_W / 2, cy: n.y * CELL_H + CELL_H / 2 });

/** Point where the segment from a node's centre towards (tx, ty) leaves its rectangle. */
function edgePoint(n, tx, ty) {
  const { cx, cy } = center(n);
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = NODE_W / 2 / Math.abs(dx || 1e-9);
  const sy = NODE_H / 2 / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

function BoardSvg({ board, selected, onNodeDown, onNodeClick, onBackgroundClick, onEdgeClick, editable, connectFrom, svgRef }) {
  const nodes = board.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const cols = editable ? GRID_COLS : Math.max(...nodes.map((n) => n.x), 0) + 1;
  const rows = editable ? GRID_ROWS : Math.max(...nodes.map((n) => n.y), 0) + 1;
  // Read-only diagrams are cropped to the cells they use and kept at a legible scale
  // (the frame scrolls horizontally on narrow screens instead of shrinking the text).
  const minX = editable || !nodes.length ? 0 : Math.min(...nodes.map((n) => n.x));
  const minY = editable || !nodes.length ? 0 : Math.min(...nodes.map((n) => n.y));
  const W = (cols - minX) * CELL_W;
  const H = (rows - minY) * CELL_H;
  return (
    <svg
      ref={svgRef}
      viewBox={`${minX * CELL_W} ${minY * CELL_H} ${W} ${H}`}
      style={editable ? undefined : { minWidth: Math.min(W * 0.7, 980) }}
      className={`board-svg${editable ? ' editable' : ''}`}
      role="img"
      aria-label={`${board.title || 'Architecture diagram'}: ${nodes.map((n) => n.label).join(', ')}`}
      onPointerDown={(e) => e.target === e.currentTarget && onBackgroundClick?.(e)}
    >
      <defs>
        <marker id="board-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="board-arrowhead" />
        </marker>
      </defs>
      {editable && (
        <g className="board-grid" aria-hidden="true">
          {Array.from({ length: cols * rows }, (_, i) => (
            <circle key={i} cx={(i % cols) * CELL_W + CELL_W / 2} cy={Math.floor(i / cols) * CELL_H + CELL_H / 2} r="2" />
          ))}
        </g>
      )}
      {(board.edges || []).map((e, i) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) return null;
        const cb = center(b);
        const ca = center(a);
        const p1 = edgePoint(a, cb.cx, cb.cy);
        const p2 = edgePoint(b, ca.cx, ca.cy);
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        return (
          <g key={i} className={`board-edge${selected === `e${i}` ? ' selected' : ''}`} onPointerDown={(ev) => { ev.stopPropagation(); onEdgeClick?.(i); }}>
            <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="board-edge-hit" />
            <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} markerEnd="url(#board-arrow)" />
            {e.label && (
              <text x={mx} y={my - 6} textAnchor="middle" className="board-edge-label">
                {e.label}
              </text>
            )}
          </g>
        );
      })}
      {nodes.map((n) => {
        const t = NODE_TYPES[n.type] || NODE_TYPES.service;
        const Icon = t.icon;
        const x = n.x * CELL_W + (CELL_W - NODE_W) / 2;
        const y = n.y * CELL_H + (CELL_H - NODE_H) / 2;
        const isData = t.tone === 'data';
        return (
          <g
            key={n.id}
            className={`board-node tone-${t.tone}${selected === n.id ? ' selected' : ''}${connectFrom === n.id ? ' connecting' : ''}`}
            transform={`translate(${x}, ${y})`}
            onPointerDown={(ev) => {
              ev.stopPropagation();
              onNodeDown?.(ev, n);
            }}
            onClick={(ev) => {
              ev.stopPropagation();
              onNodeClick?.(n);
            }}
          >
            <rect width={NODE_W} height={NODE_H} rx={isData ? 16 : 8} />
            <Icon x={8} y={(NODE_H - 18) / 2} width={18} height={18} className="board-icon" />
            <foreignObject x={30} y={4} width={NODE_W - 34} height={NODE_H - 8}>
              <div className="board-label">{n.label}</div>
            </foreignObject>
          </g>
        );
      })}
    </svg>
  );
}

/** Read-only diagram rendered from a ```diagram block. */
export function ArchDiagram({ board }) {
  const navigate = useNavigate();
  return (
    <figure className="arch-figure">
      <div className="arch-frame" tabIndex={0} role="region" aria-label={`Diagram: ${board.title || 'architecture'}`}>
        <BoardSvg board={board} />
      </div>
      <figcaption>
        <span>{board.title || 'Architecture diagram'}</span>
        <span className="faint"> · supplementary diagram ·</span>{' '}
        <button
          type="button"
          className="linklike"
          onClick={() => {
            try {
              localStorage.setItem('sda.board.import', JSON.stringify({ ...board, nodes: board.nodes.map((n) => ({ ...n })) }));
            } catch { /* ignore */ }
            navigate('/toolkit/board?import=1');
          }}
        >
          open in drawing board
        </button>
      </figcaption>
    </figure>
  );
}

function freeCell(nodes) {
  for (let y = 0; y < GRID_ROWS; y++) for (let x = 0; x < GRID_COLS; x++) if (!nodes.some((n) => n.x === x && n.y === y)) return { x, y };
  return { x: 0, y: 0 };
}

/** Editable drawing board. value: {title, nodes, edges}; onChange(board). */
export function BoardEditor({ value, onChange, title = 'My design', height }) {
  const board = value && value.nodes ? value : { title, nodes: [], edges: [] };
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('select'); // select | connect
  const [connectFrom, setConnectFrom] = useState(null);
  const [history, setHistory] = useState([]);
  const svgRef = useRef(null);
  const drag = useRef(null);
  const commit = (next) => {
    setHistory((h) => [...h.slice(-30), board]);
    onChange({ ...next, title: next.title || title });
  };
  const sel = board.nodes.find((n) => n.id === selected);
  const selEdgeIdx = typeof selected === 'string' && selected.startsWith('e') && !sel ? Number(selected.slice(1)) : null;

  const toCell = (ev) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: Math.max(0, Math.min(GRID_COLS - 1, Math.floor(p.x / CELL_W))), y: Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(p.y / CELL_H))) };
  };

  useEffect(() => {
    const move = (ev) => {
      if (!drag.current) return;
      const c = toCell(ev);
      drag.current.cell = c;
      drag.current.moved = true;
      const g = svgRef.current?.querySelector(`[data-dragging]`);
      void g;
      setDragPos(c);
    };
    const up = () => {
      const d = drag.current;
      drag.current = null;
      setDragPos(null);
      if (d?.moved && d.cell && !board.nodes.some((n) => n.id !== d.id && n.x === d.cell.x && n.y === d.cell.y)) {
        commit({ ...board, nodes: board.nodes.map((n) => (n.id === d.id ? { ...n, ...d.cell } : n)) });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  });
  const [dragPos, setDragPos] = useState(null);
  const shown = useMemo(() => {
    if (!dragPos || !drag.current) return board;
    return { ...board, nodes: board.nodes.map((n) => (n.id === drag.current.id ? { ...n, ...dragPos } : n)) };
  }, [board, dragPos]);

  const addNode = (type) => {
    const cell = freeCell(board.nodes);
    const id = `${type}-${Date.now().toString(36)}`;
    commit({ ...board, nodes: [...board.nodes, { id, type, label: NODE_TYPES[type].label, ...cell }] });
    setSelected(id);
  };
  const removeSelected = () => {
    if (sel) commit({ ...board, nodes: board.nodes.filter((n) => n.id !== sel.id), edges: board.edges.filter((e) => e.from !== sel.id && e.to !== sel.id) });
    else if (selEdgeIdx !== null) commit({ ...board, edges: board.edges.filter((_, i) => i !== selEdgeIdx) });
    setSelected(null);
  };
  const onNodeClick = (n) => {
    if (mode === 'connect') {
      if (!connectFrom) setConnectFrom(n.id);
      else if (connectFrom !== n.id) {
        if (!board.edges.some((e) => e.from === connectFrom && e.to === n.id)) commit({ ...board, edges: [...board.edges, { from: connectFrom, to: n.id }] });
        setConnectFrom(null);
      }
    } else setSelected(n.id);
  };
  const exportSvg = () => {
    const svg = svgRef.current.cloneNode(true);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const blob = new Blob([`<?xml version="1.0"?>\n${svg.outerHTML}`], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(board.title || 'design').replace(/\W+/g, '-').toLowerCase()}.svg`;
    a.click();
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ title: board.title, nodes: board.nodes, edges: board.edges }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(board.title || 'design').replace(/\W+/g, '-').toLowerCase()}.json`;
    a.click();
  };

  return (
    <div className="board-editor">
      <div className="board-toolbar" role="toolbar" aria-label="Drawing board tools">
        <div className="board-palette">
          {Object.entries(NODE_TYPES).map(([type, t]) => (
            <button key={type} type="button" className={`board-pal tone-${t.tone}`} onClick={() => addNode(type)} title={`Add ${t.label}`}>
              <t.icon aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <div className="btn-row">
          <button type="button" className={`btn btn-sm ${mode === 'select' ? 'is-active' : ''}`} onClick={() => (setMode('select'), setConnectFrom(null))} aria-pressed={mode === 'select'}>
            <MousePointer2 /> Move / select
          </button>
          <button type="button" className={`btn btn-sm ${mode === 'connect' ? 'is-active' : ''}`} onClick={() => (setMode('connect'), setSelected(null))} aria-pressed={mode === 'connect'}>
            <Link2 /> Connect
          </button>
          <button type="button" className="btn btn-sm" disabled={!history.length} onClick={() => {
            const prev = history[history.length - 1];
            setHistory((h) => h.slice(0, -1));
            onChange(prev);
          }}>
            <Undo2 /> Undo
          </button>
          <button type="button" className="btn btn-sm" disabled={!sel && selEdgeIdx === null} onClick={removeSelected}>
            <Trash2 /> Delete
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!board.nodes.length} onClick={() => commit({ ...board, nodes: [], edges: [] })}>
            <Eraser /> Clear
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!board.nodes.length} onClick={exportSvg}>
            <Download /> SVG
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!board.nodes.length} onClick={exportJson}>
            <Download /> JSON
          </button>
        </div>
        {mode === 'connect' && <p className="faint board-hint">{connectFrom ? 'Now click the target component.' : 'Click the source component, then the target.'}</p>}
        {sel && (
          <div className="board-props">
            <label>
              Label{' '}
              <input className="input input-sm" value={sel.label} maxLength={22} onChange={(e) => onChange({ ...board, nodes: board.nodes.map((n) => (n.id === sel.id ? { ...n, label: e.target.value } : n)) })} />
            </label>
            <label>
              Type{' '}
              <select className="select select-sm" value={sel.type} onChange={(e) => commit({ ...board, nodes: board.nodes.map((n) => (n.id === sel.id ? { ...n, type: e.target.value } : n)) })}>
                {Object.entries(NODE_TYPES).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {selEdgeIdx !== null && board.edges[selEdgeIdx] && (
          <div className="board-props">
            <label>
              Connection label{' '}
              <input className="input input-sm" value={board.edges[selEdgeIdx].label || ''} maxLength={18} onChange={(e) => onChange({ ...board, edges: board.edges.map((ed, i) => (i === selEdgeIdx ? { ...ed, label: e.target.value } : ed)) })} />
            </label>
          </div>
        )}
      </div>
      <div className="board-canvas" tabIndex={0} role="region" aria-label="Drawing board canvas" style={height ? { maxHeight: height } : undefined}>
        {!board.nodes.length && (
          <div className="board-empty">
            <PencilRuler aria-hidden="true" /> Add components from the palette, drag them onto the grid, then use <strong>Connect</strong> to draw arrows.
          </div>
        )}
        <BoardSvg
          svgRef={svgRef}
          board={shown}
          editable
          selected={selected}
          connectFrom={connectFrom}
          onBackgroundClick={() => (setSelected(null), setConnectFrom(null))}
          onEdgeClick={(i) => mode === 'select' && setSelected(`e${i}`)}
          onNodeDown={(ev, n) => {
            if (mode !== 'select') return;
            setSelected(n.id);
            drag.current = { id: n.id, moved: false };
            ev.currentTarget.ownerSVGElement?.setPointerCapture?.(ev.pointerId);
          }}
          onNodeClick={onNodeClick}
        />
      </div>
    </div>
  );
}
