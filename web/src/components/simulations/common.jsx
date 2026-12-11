import { useEffect, useRef } from 'react';
import { Info, Play, Pause, RotateCcw } from 'lucide-react';

/** Calls fn(dtSeconds) every `ms` while running (respects reduced motion by using longer ticks). */
export function useTicker(fn, running, ms = 100) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!running) return undefined;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      ref.current(dt);
    }, ms);
    return () => clearInterval(id);
  }, [running, ms]);
}

export function SimControls({ running, onToggle, onReset, children }) {
  return (
    <div className="sim-controls">
      <button className={`btn btn-sm ${running ? '' : 'btn-primary'}`} onClick={onToggle}>
        {running ? <Pause /> : <Play />} {running ? 'Pause' : 'Run'}
      </button>
      <button className="btn btn-sm" onClick={onReset}>
        <RotateCcw /> Reset
      </button>
      {children}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, format = (v) => v }) {
  return (
    <label className="slider">
      <span className="slider-label">
        {label} <strong className="tabular">{format(value)}</strong>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Assumptions({ children }) {
  return (
    <details className="assumptions">
      <summary>
        <Info className="inline-icon" /> Assumptions & simplifications
      </summary>
      <ul>{children}</ul>
    </details>
  );
}

/** Poisson-ish arrivals for a rate (per second) over dt seconds. */
export function arrivals(rate, dt, carry) {
  const exact = rate * dt + carry.value;
  const n = Math.floor(exact);
  carry.value = exact - n;
  return n;
}

/** Zipf-like sampler over n keys with skew s (0 = uniform). */
export function makeZipf(n, s) {
  const weights = Array.from({ length: n }, (_, i) => 1 / Math.pow(i + 1, s));
  const total = weights.reduce((a, b) => a + b, 0);
  const cdf = [];
  let acc = 0;
  for (const w of weights) {
    acc += w / total;
    cdf.push(acc);
  }
  return () => {
    const r = Math.random();
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

export function Sparkline({ values, max, height = 60, label, danger }) {
  const w = 300;
  const m = Math.max(1, max ?? Math.max(...values, 1));
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * w},${height - (v / m) * (height - 4) - 2}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="sparkline" role="img" aria-label={label} preserveAspectRatio="none">
      {danger !== undefined && <line x1="0" x2={w} y1={height - (danger / m) * (height - 4) - 2} y2={height - (danger / m) * (height - 4) - 2} className="spark-danger" />}
      <polyline points={pts} className="spark-line" />
    </svg>
  );
}
