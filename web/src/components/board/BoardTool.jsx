import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useProgress } from '../../context/ProgressContext.jsx';
import { BoardEditor } from './Board.jsx';

/** Standalone drawing board (toolkit). Supports several named boards. */
export default function BoardTool() {
  const { progress, repo } = useProgress();
  const [params, setParams] = useSearchParams();
  const names = Object.keys(progress.boards).filter((k) => k.startsWith('scratch:'));
  const [current, setCurrent] = useState(names[0] || 'scratch:My design');

  useEffect(() => {
    if (params.get('import') !== '1') return;
    try {
      const raw = localStorage.getItem('sda.board.import');
      if (raw) {
        const b = JSON.parse(raw);
        const key = `scratch:${b.title || 'Imported diagram'}`;
        repo.saveBoard(key, b);
        setCurrent(key);
        localStorage.removeItem('sda.board.import');
      }
    } catch { /* ignore */ }
    setParams({}, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const board = progress.boards[current];
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="toolbar">
        <select className="select" style={{ width: 'auto' }} value={current} onChange={(e) => setCurrent(e.target.value)} aria-label="Board">
          {[...new Set([...names, current])].map((k) => (
            <option key={k} value={k}>
              {k.slice(8)}
            </option>
          ))}
        </select>
        <button
          className="btn btn-sm"
          onClick={() => {
            const name = window.prompt('Name for the new board:');
            if (name) setCurrent(`scratch:${name.slice(0, 40)}`);
          }}
        >
          New board
        </button>
        {board && (
          <button className="btn btn-sm btn-ghost" onClick={() => repo.saveBoard(current, null)}>
            Delete board
          </button>
        )}
      </div>
      <BoardEditor value={board} onChange={(b) => repo.saveBoard(current, b)} title={current.slice(8)} />
      <p className="faint" style={{ fontSize: 12.5 }}>
        Boards are saved in this browser. Export them as SVG (for slides or notes) or JSON. Practice-mode and mock-interview designs are saved with the problem or session.
      </p>
    </div>
  );
}
