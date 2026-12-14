import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, ZoomIn, ZoomOut, RotateCcw, X, ExternalLink, ImageOff } from 'lucide-react';
import { GITHUB_URL } from '../../content/catalog.js';

/**
 * Original diagram with click-to-enlarge viewer (zoom, pan, fullscreen, keyboard).
 * Remote-only images fall back to a link to the original if they fail to load.
 */
export function Diagram({ img, caption, inline = false }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = img.src;
  const alt = img.alt || 'Diagram';
  const repoPath = img.dataRepoPath;
  const original = img.dataOriginalUrl || img.dataRemote || (repoPath ? `${GITHUB_URL}/blob/master/${repoPath}` : src);

  if (img.dataMissing === 'upstream') {
    return (
      <figure className="diagram">
        <div className="diagram-fallback" role="note">
          <ImageOff width={20} height={20} style={{ margin: '0 auto' }} aria-hidden="true" />
          <span>The source repository references this diagram, but the file does not exist there, so there is nothing to show.</span>
        </div>
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
    );
  }

  if (failed) {
    return (
      <figure className="diagram">
        <div className="diagram-fallback">
          <ImageOff width={20} height={20} style={{ margin: '0 auto' }} aria-hidden="true" />
          <span>This image is hosted remotely and could not be loaded.</span>
          <a href={original} target="_blank" rel="noopener noreferrer">
            Open the original image <ExternalLink className="inline-icon" />
          </a>
        </div>
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
    );
  }

  // Reserve the image's box before it loads (prevents layout shift): the frame gets the width the
  // image will have (capped by the 560px max height and the column width) and the image keeps its
  // aspect ratio. Frame padding (2 x 10px) + border (2 x 1px) = 22px.
  const w = Number(img.width);
  const h = Number(img.height);
  const sized = w > 0 && h > 0;
  const displayW = sized ? Math.min(w, Math.round((560 * w) / h)) : 0;
  const frame = (
    <button type="button" className="diagram-frame" style={sized ? { width: `min(100%, ${displayW + 22}px)` } : undefined} onClick={() => setOpen(true)} aria-label={`Enlarge diagram: ${alt}`}>
      <img src={src} alt={alt} width={img.width} height={img.height} style={sized ? { width: '100%', height: 'auto', aspectRatio: `${w} / ${h}` } : undefined} loading="lazy" decoding="async" onError={() => setFailed(true)} />
      <span className="diagram-zoom-hint">
        <Maximize2 width={12} height={12} aria-hidden="true" /> Enlarge
      </span>
    </button>
  );

  return (
    <>
      {inline && !caption ? (
        <span className="diagram" style={{ display: 'block' }}>
          {frame}
        </span>
      ) : (
        <figure className="diagram">
          {frame}
          {caption && <figcaption>{caption}</figcaption>}
        </figure>
      )}
      {open && <DiagramViewer src={src} alt={alt} caption={caption} original={original} repoPath={repoPath} onClose={() => setOpen(false)} />}
    </>
  );
}

export function DiagramViewer({ src, alt, caption, original, repoPath, onClose }) {
  const stageRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [fit, setFit] = useState(1);
  const drag = useRef(null);

  const onLoad = (e) => {
    const stage = stageRef.current.getBoundingClientRect();
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    const f = Math.min(1, (stage.width - 40) / w, (stage.height - 40) / h);
    setFit(f);
    setScale(f);
  };
  const zoom = useCallback((factor) => setScale((s) => Math.min(6, Math.max(0.1, s * factor))), []);
  const reset = () => {
    setScale(fit);
    setPos({ x: 0, y: 0 });
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') zoom(1.25);
      if (e.key === '-') zoom(0.8);
      if (e.key === '0') reset();
      const step = 60;
      if (e.key === 'ArrowLeft') setPos((p) => ({ ...p, x: p.x + step }));
      if (e.key === 'ArrowRight') setPos((p) => ({ ...p, x: p.x - step }));
      if (e.key === 'ArrowUp') setPos((p) => ({ ...p, y: p.y + step }));
      if (e.key === 'ArrowDown') setPos((p) => ({ ...p, y: p.y - step }));
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, zoom, fit]);

  const onWheel = (e) => zoom(e.deltaY < 0 ? 1.12 : 0.89);
  const onPointerDown = (e) => {
    drag.current = { x: e.clientX, y: e.clientY, start: pos };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    setPos({ x: drag.current.start.x + (e.clientX - drag.current.x), y: drag.current.start.y + (e.clientY - drag.current.y) });
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const fullscreen = () => {
    const el = stageRef.current?.parentElement;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el?.requestFullscreen?.();
  };

  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`Diagram viewer: ${alt}`}>
      <div className="viewer-bar">
        <span className="title">{alt}</span>
        <span className="tabular" style={{ minWidth: 44, textAlign: 'right' }}>
          {Math.round(scale * 100)}%
        </span>
        <button className="btn btn-sm btn-icon" onClick={() => zoom(0.8)} aria-label="Zoom out">
          <ZoomOut />
        </button>
        <button className="btn btn-sm btn-icon" onClick={() => zoom(1.25)} aria-label="Zoom in">
          <ZoomIn />
        </button>
        <button className="btn btn-sm btn-icon" onClick={reset} aria-label="Reset zoom">
          <RotateCcw />
        </button>
        <button className="btn btn-sm btn-icon" onClick={fullscreen} aria-label="Toggle fullscreen">
          <Maximize2 />
        </button>
        <a className="btn btn-sm" href={src} target="_blank" rel="noopener noreferrer">
          <ExternalLink /> Open image
        </a>
        <button className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close viewer" autoFocus>
          <X />
        </button>
      </div>
      <div className="viewer-stage" ref={stageRef} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onDoubleClick={() => zoom(1.6)}>
        <img src={src} alt={alt} onLoad={onLoad} draggable={false} style={{ transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px)) scale(${scale})` }} />
      </div>
      <div className="viewer-foot">
        {caption && <div>{caption}</div>}
        <div>
          Original diagram from the System Design Primer
          {repoPath && (
            <>
              {' '}
              · <code>{repoPath}</code> ·{' '}
              <a href={original} target="_blank" rel="noopener noreferrer">
                view on GitHub
              </a>
            </>
          )}{' '}
          · Drag to pan, scroll or +/− to zoom, 0 to reset, Esc to close.
        </div>
      </div>
    </div>,
    document.body,
  );
}
