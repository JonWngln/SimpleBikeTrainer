import { describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import type { ResistanceCommand, Trainer } from '../devices/types';
import type { ShiftingMode } from '../settings/riderSettings';
import type { RideSnapshot } from '../engine/rideEngine';
import { buildDrivetrain } from '../physics/drivetrain';
import { ManualClock } from '../time/clock';
import { Emitter } from '../util/emitter';
import type { ManualShiftingConfig } from './manualShifting';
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

const manualConfig: ManualShiftingConfig = {
  defaultDifficultyPct: 100,
  difficultyLimitsPct: [0, 150],
  minGradePct: -10,
  maxGradePct: 24,
  minGradeChangePct: 0.1,
  minIntervalMs: 1000,
};

class FakeSettings {
  private snapshot: { shiftingMode: ShiftingMode; manualDifficultyPct: number } = { shiftingMode: 'virtual', manualDifficultyPct: 100 };
  private readonly changes = new Emitter<void>();
  subscribe = (listener: () => void) => this.changes.on(listener);
  getSnapshot = () => this.snapshot;
  set(patch: Partial<typeof this.snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.changes.emit();
  }
}

/** A trainer that records commands: ERG watts, `null` for released, the grade for simulation. */
function recordingTrainer(targets: (number | null)[], commands: ResistanceCommand[] = []): Trainer {
  return {
    setResistance: async (command: ResistanceCommand) => {
      commands.push(command);
      targets.push(command.kind === 'erg' ? command.watts : command.kind === 'released' ? null : command.simulation.gradePct);
    },
  } as unknown as Trainer;
}

function setup() {
  const clock = new ManualClock(1_000);
  const ride = new FakeRide();
  const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 200);
  const drivetrain = buildDrivetrain({ id: 'v', name: 'Virtual', kind: 'virtual', count: 9, minRatio: 1, maxRatio: 3 });
  const shifting = new VirtualShifting(shiftingConfig, testPhysics, drivetrain);
  const settings = new FakeSettings();
  const control = new TrainerControl({
    clock,
    config: { minChangeW: 3 },
    ride,
    wattLock,
    shifting,
    massKg: () => 83,
    manual: { config: manualConfig, settings, road: () => ({ crr: 0.004, cdaM2: 0.32, airDensityKgM3: 1.225 }) },
  });
  const targets: (number | null)[] = [];
  const commands: ResistanceCommand[] = [];
  control.setTrainer(recordingTrainer(targets, commands));
  /** One engine tick, one second later. */
  const tick = (patch: Partial<RideSnapshot> = {}) => {
    clock.advance(1000);
    ride.set(patch);
  };
  return { clock, ride, wattLock, shifting, settings, control, targets, commands, tick };
}

describe('TrainerControl', () => {
  it('releases ERG outside a ride', () => {
    const { control, targets } = setup();
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null, gradePct: null });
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
    expect(control.getSnapshot()).toEqual({ mode: 'wattLock', targetW: 250, gradePct: null });
    tick(); // engine ticks don't disturb the lock
    wattLock.step(1);
    expect(targets.slice(-2)).toEqual([250, 255]);
    wattLock.disable();
    expect(control.getSnapshot().mode).toBe('shifting');
  });

  it('keeps the watt lock outside a ride and releases ERG on pause', () => {
    const { control, tick, wattLock } = setup();
    wattLock.enable(200);
    expect(control.getSnapshot()).toEqual({ mode: 'wattLock', targetW: 200, gradePct: null });
    wattLock.disable();
    tick({ status: 'riding' });
    tick({ status: 'paused' });
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null, gradePct: null });
  });

  it('releases the trainer while auto-paused and drives it again on resume (SPEC §9.1)', () => {
    const { control, tick, settings } = setup();
    tick({ status: 'riding' });
    expect(control.getSnapshot().mode).toBe('shifting');
    tick({ autoPaused: true });
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null, gradePct: null });
    tick({ autoPaused: false });
    expect(control.getSnapshot().mode).toBe('shifting');

    settings.set({ shiftingMode: 'manual' });
    tick({ route: route(3) });
    expect(control.getSnapshot().mode).toBe('manual');
    tick({ autoPaused: true });
    expect(control.getSnapshot().mode).toBe('off');
    tick({ autoPaused: false });
    expect(control.getSnapshot()).toMatchObject({ mode: 'manual', gradePct: 3 });
  });

  it('drops the workout ERG target while auto-paused but keeps the watt lock', () => {
    const clock = new ManualClock(1_000);
    const ride = new FakeRide();
    const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 200);
    const drivetrain = buildDrivetrain({ id: 'v', name: 'Virtual', kind: 'virtual', count: 9, minRatio: 1, maxRatio: 3 });
    const workout = { subscribe: () => () => {}, getSnapshot: () => ({ status: 'running', targetW: 250, ergEnabled: true }) };
    const control = new TrainerControl({
      clock,
      config: { minChangeW: 3 },
      ride,
      wattLock,
      shifting: new VirtualShifting(shiftingConfig, testPhysics, drivetrain),
      massKg: () => 83,
      workout,
    });
    ride.set({ status: 'riding' });
    expect(control.getSnapshot()).toMatchObject({ mode: 'workout', targetW: 250 });
    ride.set({ autoPaused: true });
    expect(control.getSnapshot().mode).toBe('off');
    ride.set({ autoPaused: false });
    expect(control.getSnapshot()).toMatchObject({ mode: 'workout', targetW: 250 });

    wattLock.enable(180);
    ride.set({ autoPaused: true });
    expect(control.getSnapshot()).toMatchObject({ mode: 'wattLock', targetW: 180 });
  });

  it('sends the current target to a newly attached trainer', () => {
    const { control, wattLock } = setup();
    wattLock.enable(220);
    const targets: (number | null)[] = [];
    control.setTrainer(recordingTrainer(targets));
    expect(targets).toEqual([220]);
  });

  const route = (gradePct: number) => ({ gradePct }) as RideSnapshot['route'];

  it('simulates the road in manual shifting, scaled by difficulty', () => {
    const { control, commands, tick, settings } = setup();
    settings.set({ shiftingMode: 'manual', manualDifficultyPct: 50 });
    tick({ status: 'riding', route: route(6) });
    expect(control.getSnapshot()).toEqual({ mode: 'manual', targetW: null, gradePct: 3 });
    expect(commands.at(-1)).toEqual({
      kind: 'simulation',
      simulation: { windSpeedMps: 0, gradePct: 3, crr: 0.004, cwKgPerM: 0.5 * 1.225 * 0.32 },
    });
  });

  it('re-sends the grade only when it changed noticeably, at most once per second', () => {
    const { clock, ride, targets, tick, settings } = setup();
    settings.set({ shiftingMode: 'manual' });
    tick({ status: 'riding', route: route(2) });
    clock.advance(500);
    ride.set({ route: route(5) }); // too soon
    tick({ route: route(5.05) }); // a second after the first command
    tick({ route: route(5.1) }); // change too small
    expect(targets).toEqual([null, 2, 5.05]);
  });

  it('switches between virtual and manual shifting while riding', () => {
    const { control, commands, tick, settings } = setup();
    tick({ status: 'riding', route: route(4) });
    expect(control.getSnapshot().mode).toBe('shifting');
    settings.set({ shiftingMode: 'manual' });
    expect(control.getSnapshot()).toMatchObject({ mode: 'manual', gradePct: 4 });
    settings.set({ shiftingMode: 'virtual' });
    expect(control.getSnapshot().mode).toBe('shifting');
    expect(commands.map((c) => c.kind)).toEqual(['released', 'erg', 'simulation', 'erg']);
  });

  it('lets the watt lock take over from manual shifting and releases on pause', () => {
    const { control, tick, settings, wattLock } = setup();
    settings.set({ shiftingMode: 'manual' });
    tick({ status: 'riding', route: route(4) });
    wattLock.enable(230);
    expect(control.getSnapshot()).toEqual({ mode: 'wattLock', targetW: 230, gradePct: null });
    wattLock.disable();
    expect(control.getSnapshot().mode).toBe('manual');
    tick({ status: 'paused' });
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null, gradePct: null });
  });

  it('sends the simulation to a trainer attached mid-ride', () => {
    const { tick, settings, control } = setup();
    settings.set({ shiftingMode: 'manual' });
    tick({ status: 'riding', route: route(7) });
    const commands: ResistanceCommand[] = [];
    control.setTrainer(recordingTrainer([], commands));
    expect(commands).toEqual([expect.objectContaining({ kind: 'simulation', simulation: expect.objectContaining({ gradePct: 7 }) })]);
  });
});
