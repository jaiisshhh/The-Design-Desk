import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useLocation } from 'react-router';

// Settled results per promise. The content loaders return one cached promise per item, so a
// page revisited (or prefetched on hover) renders with its data on the very first frame.
const settled = new WeakMap();
function track(promise) {
  if (promise && typeof promise.then === 'function' && !settled.has(promise)) {
    settled.set(promise, null);
    promise.then(
      (value) => settled.set(promise, { value }),
      (error) => settled.set(promise, { error }),
    );
  }
  return promise;
}

/**
 * Load lazily imported content; returns { data, error, loading }.
 * Already-loaded data is returned synchronously (no loading flash), and when `deps` change the
 * previous data is never shown under the new page.
 */
export function useAsync(fn, deps) {
  const promise = useMemo(() => track(fn()), deps); // eslint-disable-line react-hooks/exhaustive-deps
  const [, rerender] = useReducer((n) => n + 1, 0);
  const result = settled.get(promise);
  const renderedLoading = !result;
  useEffect(() => {
    // The promise may have settled between render and this effect (e.g. it was already loaded
    // by another component): re-render if what we showed is now out of date.
    if (settled.get(promise)) {
      if (renderedLoading) rerender();
      return undefined;
    }
    let alive = true;
    // Wait for track()'s own handler to record the result before re-rendering.
    const done = () => Promise.resolve().then(() => alive && rerender());
    promise.then(done, done);
    return () => {
      alive = false;
    };
  }, [promise, renderedLoading]);
  if (!result) return { data: null, error: null, loading: true };
  return { data: result.error ? null : result.value, error: result.error || null, loading: false };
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

/** Current fraction of the page scrolled (0..1), read directly from the layout. */
export function readScrollRatio() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  return max > 0 ? Math.min(1, window.scrollY / max) : 0;
}

/**
 * Fraction of the page scrolled (0..1). Updates at most once per animation frame and only when
 * the value changes by 0.5% or more, so components using it don't re-render on every scroll event.
 * Use it in small leaf components (progress bars), not in whole pages.
 */
export function useScrollRatio() {
  const [ratio, setRatio] = useState(0);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = Math.round(readScrollRatio() * 200) / 200;
      setRatio((prev) => (prev === r ? prev : r));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);
  return ratio;
}
