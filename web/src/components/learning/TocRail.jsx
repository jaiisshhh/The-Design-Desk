import { useEffect, useState } from 'react';

/** Highlights the heading currently in view (scrollspy). */
export function useActiveHeading(ids) {
  const [active, setActive] = useState(ids[0] || null);
  useEffect(() => {
    if (!ids.length) return undefined;
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean);
    if (!els.length) return undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const offset = 90;
      let current = els[0].id;
      for (const el of els) {
        if (el.getBoundingClientRect().top - offset <= 0) current = el.id;
        else break;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure); // at most once per frame
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, [ids.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  return active;
}

export function TocList({ toc, active, onSelect }) {
  if (!toc.length) return <p className="muted" style={{ fontSize: 13 }}>This lesson has no sub-sections.</p>;
  const minLevel = Math.min(...toc.map((t) => t.level));
  return (
    <ul className="toc-list">
      {toc.map((t) => (
        <li key={t.id} style={{ paddingLeft: (t.level - minLevel) * 12 }}>
          <a href={`#${t.id}`} className={active === t.id ? 'active' : ''} aria-current={active === t.id ? 'location' : undefined} onClick={onSelect}>
            {t.title}
          </a>
        </li>
      ))}
    </ul>
  );
}
