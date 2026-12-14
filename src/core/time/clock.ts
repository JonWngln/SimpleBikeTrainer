import type { Unsubscribe } from '../util/emitter';

/**
 * Source of time and timers. Injected everywhere so that domain logic
 * can be driven deterministically in tests (see ManualClock).
 */
export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** Calls `callback` every `intervalMs` until the returned function is called. */
  every(intervalMs: number, callback: () => void): Unsubscribe;
  /** Calls `callback` once after `delayMs`, unless cancelled first. */
  after(delayMs: number, callback: () => void): Unsubscribe;
}

export class RealClock implements Clock {
  now(): number {
    return Date.now();
  }

  every(intervalMs: number, callback: () => void): Unsubscribe {
    const id = setInterval(callback, intervalMs);
    return () => clearInterval(id);
  }

  after(delayMs: number, callback: () => void): Unsubscribe {
    const id = setTimeout(callback, delayMs);
    return () => clearTimeout(id);
  }
}

interface Timer {
  id: number;
  /** 0 for one-shot timers. */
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
    return this.add(intervalMs, this.current + intervalMs, callback);
  }

  after(delayMs: number, callback: () => void): Unsubscribe {
    return this.add(0, this.current + Math.max(0, delayMs), callback);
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
      if (due.intervalMs > 0) due.nextAt += due.intervalMs;
      else this.timers.delete(due.id);
      due.callback();
    }
    this.current = target;
  }

  /** Advances time timer by timer, letting pending promise callbacks run after each one. */
  async advanceAsync(ms: number): Promise<void> {
    const target = this.current + ms;
    await flushPromises();
    for (;;) {
      let next = Number.POSITIVE_INFINITY;
      for (const timer of this.timers.values()) next = Math.min(next, timer.nextAt);
      if (next > target) break;
      this.advance(next - this.current);
      await flushPromises();
    }
    this.current = target;
  }

  private add(intervalMs: number, nextAt: number, callback: () => void): Unsubscribe {
    const id = this.nextId++;
    this.timers.set(id, { id, intervalMs, nextAt, callback });
    return () => {
      this.timers.delete(id);
    };
  }
}

/** Resolves after all pending microtasks (including chains they queue) have run. */
export function flushPromises(): Promise<void> {
  // A macrotask runs only once the microtask queue is fully drained.
  return new Promise((resolve) => setTimeout(resolve, 0));
}
