import type { RouteDirection } from '../route/route';
import { mod } from './roadLine';

export interface MotionConfig {
  /** The picture runs this far behind the engine, so there is always a next position to move to. */
  delayMs: number;
  /** A larger step between two updates is a jump (new ride), not riding. */
  maxJumpM: number;
}

export interface MotionTrack {
  totalM: number;
  isLoop: boolean;
}

/**
 * Turns the engine's 1 Hz positions into smooth movement by replaying them slightly delayed.
 * It never extrapolates: every shown position lies between two positions of the engine.
 *
 * Internally a position is a phase that only grows: one round of a loop, or there and back.
 */
export class RideMotion {
  private readonly periodM: number;
  private samples: { atMs: number; travelledM: number }[] = [];
  private lastPhase = 0;

  constructor(
    private readonly track: MotionTrack,
    private readonly config: MotionConfig,
  ) {
    this.periodM = track.isLoop ? track.totalM : 2 * track.totalM;
  }

  push(atMs: number, distanceM: number, direction: RouteDirection): void {
    const phase = this.track.isLoop || direction === 'forward' ? distanceM : this.periodM - distanceM;
    const last = this.samples.at(-1);
    const step = mod(phase - this.lastPhase, this.periodM);
    this.lastPhase = phase;
    if (!last || step > this.config.maxJumpM) {
      this.samples = [{ atMs, travelledM: phase }];
      return;
    }
    this.samples.push({ atMs, travelledM: last.travelledM + step });
    // Keep one sample older than the replay position.
    while (this.samples.length > 2 && this.samples[1]!.atMs <= atMs - 2 * this.config.delayMs) this.samples.shift();
  }

  /** Where to draw the rider at `nowMs`; null before the first position. */
  sample(nowMs: number): { distanceM: number; direction: RouteDirection; speedMps: number } | null {
    const first = this.samples[0];
    if (!first) return null;
    const at = nowMs - this.config.delayMs;
    let travelledM = first.travelledM;
    let speedMps = 0;
    for (let i = 1; i < this.samples.length; i++) {
      const a = this.samples[i - 1]!;
      const b = this.samples[i]!;
      if (at < a.atMs) break;
      if (at >= b.atMs) {
        travelledM = b.travelledM;
        continue;
      }
      const span = b.atMs - a.atMs;
      travelledM = a.travelledM + ((b.travelledM - a.travelledM) * (at - a.atMs)) / span;
      speedMps = ((b.travelledM - a.travelledM) / span) * 1000;
      break;
    }
    const phase = mod(travelledM, this.periodM);
    const forward = this.track.isLoop || phase < this.track.totalM;
    return { distanceM: forward ? phase : this.periodM - phase, direction: forward ? 'forward' : 'reverse', speedMps };
  }
}
