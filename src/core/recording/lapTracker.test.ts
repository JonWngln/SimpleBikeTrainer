import { describe, expect, it } from 'vitest';
import type { LapMark, RideSample, RideSnapshot, RideStatus } from '../engine/rideEngine';
import { Emitter } from '../util/emitter';
import { LapTracker } from './lapTracker';

/** A scripted engine: one moving tick per `ride` call, laps marked at the current time. */
function harness() {
  const changes = new Emitter<void>();
  let snapshot = { status: 'idle', startedAt: null, movingTimeS: 0 } as unknown as RideSnapshot;
  let samples: RideSample[] = [];
  let marks: LapMark[] = [];
  let now = 1_000_000;
  const engine = {
    subscribe: (l: () => void) => changes.on(l),
    getSnapshot: () => snapshot,
    getSamples: () => samples,
    getLapMarks: () => marks,
  };
  const tracker = new LapTracker(engine);
  tracker.start();
  const set = (patch: Partial<RideSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    changes.emit();
  };

  return {
    tracker,
    start() {
      samples = [];
      marks = [];
      set({ status: 'riding', startedAt: now, movingTimeS: 0 });
    },
    /** `seconds` moving ticks at the given power and heart rate. */
    ride(seconds: number, powerW: number, heartRateBpm: number | null = null) {
      for (let i = 0; i < seconds; i++) {
        now += 1000;
        const movingTimeS = snapshot.movingTimeS + 1;
        samples = [...samples, { timestamp: now, movingTimeS, powerW, cadenceRpm: 90, heartRateBpm, speedMps: 8, distanceM: movingTimeS * 8, lat: null, lon: null, altitudeM: null }];
        set({ movingTimeS });
      }
    },
    /** Ticks without a sample (paused or auto-paused). */
    pause(seconds: number, status: RideStatus = 'paused') {
      for (let i = 0; i < seconds; i++) {
        now += 1000;
        set({ status });
      }
      set({ status: 'riding' });
    },
    lap() {
      marks = [...marks, { timestamp: now, distanceM: snapshot.movingTimeS * 8, movingTimeS: snapshot.movingTimeS }];
      set({});
    },
    stop: () => set({ status: 'finished' }),
    reset() {
      samples = [];
      marks = [];
      set({ status: 'idle', startedAt: null, movingTimeS: 0 });
    },
    restore(saved: { samples: RideSample[]; marks: LapMark[]; movingTimeS: number; startedAt: number }) {
      samples = saved.samples;
      marks = saved.marks;
      set({ status: 'paused', startedAt: saved.startedAt, movingTimeS: saved.movingTimeS });
    },
    get saved() {
      return { samples, marks, movingTimeS: snapshot.movingTimeS, startedAt: snapshot.startedAt! };
    },
  };
}

describe('LapTracker', () => {
  it('is empty before a ride and tracks the first lap from the start', () => {
    const h = harness();
    expect(h.tracker.getSnapshot()).toEqual({ current: null, completed: [] });
    h.start();
    h.ride(10, 200, 140);
    expect(h.tracker.getSnapshot()).toEqual({
      current: { lap: 1, movingTimeS: 10, avgPowerW: 200, avgHeartRateBpm: 140 },
      completed: [],
    });
  });

  it('ends the lap at the mark and lists finished laps newest first', () => {
    const h = harness();
    h.start();
    h.ride(10, 100, 120);
    h.lap();
    expect(h.tracker.getSnapshot().current).toEqual({ lap: 2, movingTimeS: 0, avgPowerW: null, avgHeartRateBpm: null });
    h.ride(5, 300, 160);
    h.lap();
    h.ride(3, 200, 150);
    const { current, completed } = h.tracker.getSnapshot();
    expect(current).toEqual({ lap: 3, movingTimeS: 3, avgPowerW: 200, avgHeartRateBpm: 150 });
    expect(completed).toEqual([
      { lap: 2, movingTimeS: 5, avgPowerW: 300, avgHeartRateBpm: 160 },
      { lap: 1, movingTimeS: 10, avgPowerW: 100, avgHeartRateBpm: 120 },
    ]);
  });

  it('averages power over moving time, with coasting as 0 W', () => {
    const h = harness();
    h.start();
    h.ride(3, 300);
    h.ride(1, 0);
    expect(h.tracker.getSnapshot().current!.avgPowerW).toBe(225);
  });

  it('leaves pauses out of the lap time', () => {
    const h = harness();
    h.start();
    h.ride(4, 200);
    h.pause(30);
    h.pause(20, 'riding');
    h.ride(6, 200);
    h.lap();
    expect(h.tracker.getSnapshot().completed[0]!.movingTimeS).toBe(10);
  });

  it('keeps heart rate null when there is no heart-rate monitor, and averages only the readings there are', () => {
    const h = harness();
    h.start();
    h.ride(5, 200, null);
    expect(h.tracker.getSnapshot().current!.avgHeartRateBpm).toBeNull();
    h.ride(2, 200, 150);
    expect(h.tracker.getSnapshot().current!.avgHeartRateBpm).toBe(150);
  });

  it('keeps an empty lap from two marks in a row, so the numbers match the lap toast', () => {
    const h = harness();
    h.start();
    h.ride(5, 200);
    h.lap();
    h.lap();
    const { current, completed } = h.tracker.getSnapshot();
    expect(current!.lap).toBe(3);
    expect(completed[0]).toEqual({ lap: 2, movingTimeS: 0, avgPowerW: null, avgHeartRateBpm: null });
  });

  it('keeps the laps after the ride is stopped and clears them on reset and for a new ride', () => {
    const h = harness();
    h.start();
    h.ride(5, 200);
    h.lap();
    h.stop();
    expect(h.tracker.getSnapshot().completed).toHaveLength(1);
    h.reset();
    expect(h.tracker.getSnapshot()).toEqual({ current: null, completed: [] });
    h.start();
    h.ride(2, 150);
    expect(h.tracker.getSnapshot()).toEqual({ current: { lap: 1, movingTimeS: 2, avgPowerW: 150, avgHeartRateBpm: null }, completed: [] });
  });

  it('rebuilds the laps of a restored ride', () => {
    const recorded = harness();
    recorded.start();
    recorded.ride(4, 100, 110);
    recorded.lap();
    recorded.ride(6, 250, 155);
    const expected = recorded.tracker.getSnapshot();

    const resumed = harness();
    resumed.restore(recorded.saved);
    expect(resumed.tracker.getSnapshot()).toEqual(expected);
  });

  it('does not notify while paused with nothing new', () => {
    const h = harness();
    h.start();
    h.ride(3, 200);
    let calls = 0;
    h.tracker.subscribe(() => calls++);
    h.pause(5);
    expect(calls).toBe(0);
  });
});
