import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

/** Load lazily imported content; returns { data, error, loading }. */
export function useAsync(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((error) => alive && setState({ data: null, error, loading: false }));
    return () => {
      alive = false;
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

/** Scroll to the URL hash once content is rendered. Returns true if a hash was handled. */
export function useHashScroll(ready) {
  const { hash } = useLocation();
  const done = useRef(null);
  useEffect(() => {
    if (!ready || !hash || done.current === hash) return;
    const id = decodeURIComponent(hash.slice(1));
    const tryScroll = (attempt = 0) => {
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ block: 'start' });
        done.current = hash;
      } else if (attempt < 10) setTimeout(() => tryScroll(attempt + 1), 60);
    };
    requestAnimationFrame(() => tryScroll());
  }, [ready, hash]);
  return Boolean(hash);
}

/** Fraction of the page scrolled (0..1). */
export function useScrollRatio() {
  const [ratio, setRatio] = useState(0);
  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setRatio(max > 0 ? Math.min(1, window.scrollY / max) : 0);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);
  return ratio;
}
