// Rate limiting algorithms with an injected clock (seconds), used by the simulator and tests.
// Each limiter exposes allow(now) -> true | false (or 'queued' for the leaky bucket).

export class FixedWindow {
  constructor(limit, windowSec) {
    Object.assign(this, { limit, windowSec, window: null, count: 0 });
  }
  allow(now) {
    const w = Math.floor(now / this.windowSec);
    if (w !== this.window) {
      this.window = w;
      this.count = 0;
    }
    if (this.count < this.limit) {
      this.count++;
      return true;
    }
    return false;
  }
}

export class SlidingWindowLog {
  constructor(limit, windowSec) {
    Object.assign(this, { limit, windowSec, log: [] });
  }
  allow(now) {
    while (this.log.length && this.log[0] <= now - this.windowSec) this.log.shift();
    if (this.log.length < this.limit) {
      this.log.push(now);
      return true;
    }
    return false;
  }
}

export class SlidingWindowCounter {
  constructor(limit, windowSec) {
    Object.assign(this, { limit, windowSec, window: null, current: 0, previous: 0 });
  }
  allow(now) {
    const w = Math.floor(now / this.windowSec);
    if (this.window === null) this.window = w;
    if (w !== this.window) {
      this.previous = w === this.window + 1 ? this.current : 0;
      this.current = 0;
      this.window = w;
    }
    const elapsed = now / this.windowSec - w; // fraction of the current window elapsed
    const estimate = this.current + this.previous * (1 - elapsed);
    if (estimate < this.limit) {
      this.current++;
      return true;
    }
    return false;
  }
}

export class TokenBucket {
  constructor(ratePerSec, capacity) {
    Object.assign(this, { rate: ratePerSec, capacity, tokens: capacity, updated: null });
  }
  allow(now) {
    if (this.updated === null) this.updated = now;
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.updated) * this.rate);
    this.updated = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }
}

/** Leaky bucket as a queue: accepted requests wait and leave at a constant rate. */
export class LeakyBucket {
  constructor(ratePerSec, capacity) {
    Object.assign(this, { rate: ratePerSec, capacity, level: 0, updated: null });
  }
  drain(now) {
    if (this.updated === null) this.updated = now;
    this.level = Math.max(0, this.level - (now - this.updated) * this.rate);
    this.updated = now;
  }
  allow(now) {
    this.drain(now);
    if (this.level + 1 <= this.capacity) {
      this.level += 1;
      return 'queued';
    }
    return false;
  }
  /** Seconds the newest accepted request waits before leaving the bucket. */
  delay() {
    return this.level / this.rate;
  }
}

export function makeLimiters({ limit, windowSec, burst }) {
  const rate = limit / windowSec;
  return {
    fixed: new FixedWindow(limit, windowSec),
    log: new SlidingWindowLog(limit, windowSec),
    counter: new SlidingWindowCounter(limit, windowSec),
    token: new TokenBucket(rate, burst),
    leaky: new LeakyBucket(rate, burst),
  };
}

/** Bloom filter sizing (see the probabilistic data structures lesson). */
export function bloomSize(n, p) {
  const m = Math.ceil((-n * Math.log(p)) / Math.LN2 ** 2);
  const k = Math.max(1, Math.round((m / n) * Math.LN2));
  return { m, k, bitsPerItem: m / n, bytes: Math.ceil(m / 8) };
}
export function bloomFalsePositiveRate(n, m, k) {
  return (1 - Math.exp((-k * n) / m)) ** k;
}
