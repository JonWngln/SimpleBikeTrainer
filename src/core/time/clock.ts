import type { Unsubscribe } from '../util/emitter';

/**
 * Source of time and periodic callbacks. Injected everywhere so that domain logic
 * can be driven deterministically in tests (see ManualClock).
 */
export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** Calls `callback` every `intervalMs` until the returned function is called. */
  every(intervalMs: number, callback: () => void): Unsubscribe;
}

export class RealClock implements Clock {
  now(): number {
    return Date.now();
  }

  every(intervalMs: number, callback: () => void): Unsubscribe {
    const id = setInterval(callback, intervalMs);
    return () => clearInterval(id);
  }
}

interface Timer {
  id: number;
  intervalMs: number;
  nextAt: number;
  callback: () => void;
}

/** Clock that only moves when `advance` is called. Timers fire in chronological order. */
export class ManualClock implements Clock {
  private current: number;
  private nextId = 0;
  private readonly timers = new Map<number, Timer>();

  constructor(startMs = 0) {
    this.current = startMs;
  }

  now(): number {
    return this.current;
  }

  every(intervalMs: number, callback: () => void): Unsubscribe {
    if (intervalMs <= 0) throw new Error('intervalMs must be positive');
    const id = this.nextId++;
    this.timers.set(id, { id, intervalMs, nextAt: this.current + intervalMs, callback });
    return () => {
      this.timers.delete(id);
    };
  }

  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      let due: Timer | undefined;
      for (const timer of this.timers.values()) {
        if (timer.nextAt <= target && (due === undefined || timer.nextAt < due.nextAt)) due = timer;
      }
      if (due === undefined) break;
      this.current = due.nextAt;
      due.nextAt += due.intervalMs;
      due.callback();
    }
    this.current = target;
  }
}
