import { describe, expect, it } from 'vitest';
import energyJson from '../../config/energy.json';
import type { RideSample, RideSnapshot } from '../engine/rideEngine';
import { Emitter } from '../util/emitter';
import { carbShare, EnergySums, EnergyTracker, validateEnergyConfig, workToKcal, type EnergyConfig } from './energy';

const config = validateEnergyConfig(energyJson as unknown as EnergyConfig);
const table = config.carbShareByIntensity;

describe('carbShare', () => {
  it('is flat below and above the table', () => {
    expect(carbShare(0, table)).toBe(0.35);
    expect(carbShare(0.5, table)).toBe(0.35);
    expect(carbShare(1.05, table)).toBe(0.95);
    expect(carbShare(2, table)).toBe(0.95);
  });

  it('hits the table points and interpolates linearly between them', () => {
    expect(carbShare(0.75, table)).toBeCloseTo(0.6);
    expect(carbShare(0.8, table)).toBeCloseTo(0.675);
    expect(carbShare(0.575, table)).toBeCloseTo(0.425);
  });
});

describe('validateEnergyConfig', () => {
  it('rejects a table that is not ascending or has shares outside 0–1', () => {
    expect(() => validateEnergyConfig({ ...config, carbShareByIntensity: [[0.8, 0.5], [0.7, 0.6]] })).toThrow();
    expect(() => validateEnergyConfig({ ...config, carbShareByIntensity: [[0.8, 1.2]] })).toThrow();
    expect(() => validateEnergyConfig({ ...config, carbShareByIntensity: [] })).toThrow();
  });
});

describe('EnergySums', () => {
  it('turns work into kcal through the gross efficiency (1 kJ ≈ 1 kcal at 24 %)', () => {
    expect(workToKcal(1000, config)).toBeCloseTo(0.996, 3);
  });

  it('estimates one hour at 200 W with FTP 250', () => {
    const sums = new EnergySums(config);
    for (let i = 0; i < 3600; i++) sums.add(200, 1, 250);
    const state = sums.state(3600);
    // 720 kJ / 0.24 / 4.184 ≈ 717 kcal; intensity 0.8 → 67.5 % carbs.
    expect(state.energyKcal).toBeCloseTo(717.1, 0);
    expect(state.carbsG).toBeCloseTo((717.1 * 0.675) / 4, 0);
    expect(state.fatG).toBeCloseTo((717.1 * 0.325) / 9, 0);
    expect(state.carbsPerHourG).toBeCloseTo(state.carbsG, 6);
  });

  it('adds nothing while coasting and uses the smoothed power for the split', () => {
    const sums = new EnergySums(config);
    for (let i = 0; i < 30; i++) sums.add(0, 1, 250);
    expect(sums.state(30).energyKcal).toBe(0);
    // One hard second after 29 s of coasting in the window: low intensity, mostly fat.
    sums.add(300, 1, 250);
    const state = sums.state(31);
    expect(state.carbsG * config.carbKcalPerG).toBeCloseTo(state.energyKcal * 0.35, 6);
  });

  it('shows carbs per hour only after ratesAfterS', () => {
    const sums = new EnergySums(config);
    sums.add(200, 1, 250);
    expect(sums.state(config.ratesAfterS - 1).carbsPerHourG).toBeNull();
    expect(sums.state(config.ratesAfterS).carbsPerHourG).not.toBeNull();
  });
});

describe('EnergyTracker', () => {
  function harness() {
    const changes = new Emitter<void>();
    let snapshot = { status: 'idle', startedAt: null, movingTimeS: 0 } as unknown as RideSnapshot;
    let samples: RideSample[] = [];
    const engine = { subscribe: (l: () => void) => changes.on(l), getSnapshot: () => snapshot, getSamples: () => samples };
    const tracker = new EnergyTracker(engine, config, () => 250);
    tracker.start();
    const sample = (movingTimeS: number, powerW: number): RideSample => ({
      timestamp: 1_000_000 + movingTimeS * 1000, movingTimeS, powerW, cadenceRpm: 90, heartRateBpm: null, speedMps: 8, distanceM: movingTimeS * 8, lat: null, lon: null, altitudeM: null,
    });
    return {
      tracker,
      start(startedAt = 1_000_000) {
        samples = [];
        snapshot = { ...snapshot, status: 'riding', startedAt, movingTimeS: 0 };
        changes.emit();
      },
      ride(seconds: number, powerW: number) {
        for (let i = 0; i < seconds; i++) {
          const movingTimeS = snapshot.movingTimeS + 1;
          samples = [...samples, sample(movingTimeS, powerW)];
          snapshot = { ...snapshot, movingTimeS };
          changes.emit();
        }
      },
      restore(saved: RideSample[], startedAt: number) {
        samples = saved;
        snapshot = { ...snapshot, status: 'paused', startedAt, movingTimeS: saved.at(-1)?.movingTimeS ?? 0 };
        changes.emit();
      },
      reset() {
        samples = [];
        snapshot = { ...snapshot, status: 'idle', startedAt: null, movingTimeS: 0 };
        changes.emit();
      },
      samples: () => samples,
    };
  }

  it('is empty before the ride and adds up while riding', () => {
    const h = harness();
    expect(h.tracker.getSnapshot().energyKcal).toBe(0);
    h.start();
    h.ride(60, 200);
    expect(h.tracker.getSnapshot().energyKcal).toBeCloseTo(workToKcal(200 * 60, config), 6);
  });

  it('rebuilds a restored ride to the same numbers', () => {
    const h = harness();
    h.start();
    h.ride(400, 220);
    const live = h.tracker.getSnapshot();
    const saved = [...h.samples()];
    h.reset();
    expect(h.tracker.getSnapshot().energyKcal).toBe(0);
    h.restore(saved, 1_000_000);
    expect(h.tracker.getSnapshot()).toEqual(live);
  });

  it('starts over for a new ride', () => {
    const h = harness();
    h.start();
    h.ride(30, 200);
    h.start(2_000_000);
    expect(h.tracker.getSnapshot().energyKcal).toBe(0);
  });
});
