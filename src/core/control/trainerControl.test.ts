import { describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import type { Trainer } from '../devices/types';
import type { RideSnapshot } from '../engine/rideEngine';
import { buildDrivetrain } from '../physics/drivetrain';
import { ManualClock } from '../time/clock';
import { Emitter } from '../util/emitter';
import { TrainerControl } from './trainerControl';
import { VirtualShifting, type VirtualShiftingConfig } from './virtualShifting';
import { WattLock } from './wattLock';

const shiftingConfig: VirtualShiftingConfig = {
  wheelCircumferenceM: 2.1,
  startRatio: 2,
  longPressGears: 3,
  targetSmoothingS: 0,
  maxTargetW: 800,
  floorW: 30,
  lowCadenceRpm: 40,
  gradeScale: 1,
  freewheelMarginPct: 3,
};

const baseRide: RideSnapshot = {
  status: 'idle',
  autoPaused: false,
  startedAt: null,
  elapsedTimeS: 0,
  movingTimeS: 0,
  distanceM: 0,
  speedMps: 0,
  powerW: 0,
  powerAvgW: 0,
  averagePowerW: 0,
  averageSpeedMps: 0,
  elevationGainM: 0,
  cadenceRpm: 90,
  heartRateBpm: null,
  sampleCount: 0,
  manualLap: 1,
  route: null,
};

class FakeRide {
  private snapshot = baseRide;
  private readonly changes = new Emitter<RideSnapshot>();
  subscribe = (listener: () => void) => this.changes.on(listener);
  getSnapshot = () => this.snapshot;
  set(patch: Partial<RideSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.changes.emit(this.snapshot);
  }
}

function setup() {
  const clock = new ManualClock(1_000);
  const ride = new FakeRide();
  const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 200);
  const drivetrain = buildDrivetrain({ id: 'v', name: 'Virtual', kind: 'virtual', count: 9, minRatio: 1, maxRatio: 3 });
  const shifting = new VirtualShifting(shiftingConfig, testPhysics, drivetrain);
  const control = new TrainerControl({ clock, config: { minChangeW: 3 }, ride, wattLock, shifting, massKg: () => 83 });
  const targets: (number | null)[] = [];
  const trainer = { setErgTarget: async (w: number | null) => void targets.push(w) } as unknown as Trainer;
  control.setTrainer(trainer);
  /** One engine tick, one second later. */
  const tick = (patch: Partial<RideSnapshot> = {}) => {
    clock.advance(1000);
    ride.set(patch);
  };
  return { clock, ride, wattLock, shifting, control, targets, tick };
}

describe('TrainerControl', () => {
  it('releases ERG outside a ride', () => {
    const { control, targets } = setup();
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null });
    expect(targets).toEqual([null]);
  });

  it('drives virtual shifting targets while riding', () => {
    const { control, targets, tick, shifting } = setup();
    tick({ status: 'riding' });
    const flat = control.getSnapshot().targetW!;
    expect(control.getSnapshot().mode).toBe('shifting');
    expect(flat).toBe(shifting.target({ cadenceRpm: 90, gradePct: 0, speedMps: 0, massKg: 83, dtS: 0 }));
    shifting.shift(2);
    tick();
    expect(control.getSnapshot().targetW!).toBeGreaterThan(flat);
    expect(targets).toEqual([null, flat, control.getSnapshot().targetW]);
  });

  it('does not resend tiny changes', () => {
    const { control, targets, tick } = setup();
    tick({ status: 'riding', cadenceRpm: 90 });
    tick({ cadenceRpm: 90.2 });
    expect(targets).toHaveLength(2);
    expect(control.getSnapshot().targetW).toBe(targets[1]);
  });

  it('lets the watt lock take over and hands back to shifting', () => {
    const { control, targets, tick, wattLock } = setup();
    tick({ status: 'riding' });
    wattLock.enable(250);
    expect(control.getSnapshot()).toEqual({ mode: 'wattLock', targetW: 250 });
    tick(); // engine ticks don't disturb the lock
    wattLock.step(1);
    expect(targets.slice(-2)).toEqual([250, 255]);
    wattLock.disable();
    expect(control.getSnapshot().mode).toBe('shifting');
  });

  it('keeps the watt lock outside a ride and releases ERG on pause', () => {
    const { control, tick, wattLock } = setup();
    wattLock.enable(200);
    expect(control.getSnapshot()).toEqual({ mode: 'wattLock', targetW: 200 });
    wattLock.disable();
    tick({ status: 'riding' });
    tick({ status: 'paused' });
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null });
  });

  it('sends the current target to a newly attached trainer', () => {
    const { control, wattLock } = setup();
    wattLock.enable(220);
    const targets: (number | null)[] = [];
    control.setTrainer({ setErgTarget: async (w: number | null) => void targets.push(w) } as unknown as Trainer);
    expect(targets).toEqual([220]);
  });
});
