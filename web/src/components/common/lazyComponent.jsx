import { useEffect, useReducer } from 'react';
import { Loading } from './ui.jsx';

/**
 * A code-split component without React.lazy/Suspense.
 *
 * React keeps a Suspense fallback on screen for at least ~300 ms once it has appeared, so a
 * lazily loaded component that takes 10 ms to fetch still shows a spinner for 300 ms. This
 * wrapper instead renders the component directly once its code is present, and exposes
 * `preload()` so callers (route loaders, hover prefetching) can fetch it ahead of time.
 *
 *   const Chart = lazyComponent(() => import('./Chart.jsx'));
 *   Chart.preload();          // e.g. on hover
 *   <Chart data={...} />      // renders immediately if preloaded, else a loading line
 */
export function lazyComponent(importer, { pick = (m) => m.default, fallback = <Loading /> } = {}) {
  let promise = null;
  let Loaded = null;
  const preload = () =>
    (promise ||= importer()
      .then((m) => (Loaded = pick(m)))
      .catch((e) => {
        promise = null; // allow a retry on the next attempt
        throw e;
      }));

  function LazyComponent(props) {
    const [, rerender] = useReducer((n) => n + 1, 0);
    useEffect(() => {
      if (Loaded) return undefined;
      let alive = true;
      preload().then(
        () => alive && rerender(),
        () => alive && rerender(),
      );
      return () => {
        alive = false;
      };
    }, []);
    return Loaded ? <Loaded {...props} /> : fallback;
  }
  LazyComponent.preload = preload;
  return LazyComponent;
}
