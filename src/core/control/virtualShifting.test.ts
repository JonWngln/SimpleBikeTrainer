import { describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import { buildDrivetrain, gearSpeedMps } from '../physics/drivetrain';
import { requiredPower } from '../physics/speedModel';
import { VirtualShifting, type ShiftingInput, type VirtualShiftingConfig } from './virtualShifting';

const config: VirtualShiftingConfig = {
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

const virtual = buildDrivetrain({ id: 'v', name: 'Virtual', kind: 'virtual', count: 9, minRatio: 1, maxRatio: 4 });
const compact = buildDrivetrain({ id: 'c', name: 'Compact', kind: 'chainrings', chainrings: [50, 34], cassette: [11, 13, 15, 17, 21, 25, 30] });

const input = (overrides: Partial<ShiftingInput> = {}): ShiftingInput => ({
  cadenceRpm: 90,
  gradePct: 0,
  speedMps: 0,
  massKg: 83,
  dtS: 1,
  ...overrides,
});

function shifting(overrides: Partial<VirtualShiftingConfig> = {}) {
  return new VirtualShifting({ ...config, ...overrides }, testPhysics, virtual);
}

describe('VirtualShifting gears', () => {
  it('starts in the gear closest to the start ratio', () => {
    const state = shifting().getSnapshot();
    expect(state.ratio).toBeCloseTo(2);
    expect(state.easierRatio).toBeCloseTo(Math.pow(4, 3 / 8));
    expect(state.harderRatio).toBeCloseTo(Math.pow(4, 5 / 8));
  });

  it('shifts within the available gears and notifies', () => {
    const s = shifting();
    let calls = 0;
    s.subscribe(() => calls++);
    s.shift(1);
    s.shiftMany(1);
    expect(s.getSnapshot().ratio).toBeCloseTo(4);
    expect(s.getSnapshot().harderRatio).toBeNull();
    s.shift(1); // already in the hardest gear
    s.shiftMany(-1);
    s.shift(-10);
    expect(s.getSnapshot().ratio).toBeCloseTo(1);
    expect(s.getSnapshot().easierRatio).toBeNull();
    expect(calls).toBe(4);
  });

  it('keeps the closest ratio when the drivetrain changes', () => {
    const s = shifting();
    s.setDrivetrain(compact);
    expect(s.getSnapshot()).toMatchObject({ drivetrainId: 'c', label: '34×17', chainrings: [34, 50], cassette: [11, 13, 15, 17, 21, 25, 30] });
  });

  it('picks chainring and cog freely on screen', () => {
    const s = new VirtualShifting(config, testPhysics, compact);
    s.selectChainring(50);
    expect(s.getSnapshot()).toMatchObject({ chainring: 50, cog: 17, label: '50×17' }); // starts in 34×17, keeps the cog
    expect(s.getSnapshot().ratio).toBeCloseTo(50 / 17);
    s.selectCog(30); // big-big: allowed, not in the shift sequence
    expect(s.getSnapshot().label).toBe('50×30');
    s.selectCog(12); // not on this cassette
    s.selectChainring(39);
    expect(s.getSnapshot().label).toBe('50×30');
  });

  it('shift buttons move the cog and change rings only at the end of the cassette', () => {
    const s = new VirtualShifting(config, testPhysics, compact); // 34×17
    s.selectChainring(50);
    s.shift(1);
    expect(s.getSnapshot().label).toBe('50×15'); // stays on the big ring
    s.shift(-1);
    s.shift(-1);
    expect(s.getSnapshot().label).toBe('50×21');
    s.shift(-2);
    expect(s.getSnapshot().label).toBe('50×30');
    s.shift(-1); // end of the cassette: the small ring's closest easier gear, 34×21 (1.62 < 1.67)
    expect(s.getSnapshot().label).toBe('34×21');
    s.shift(-10);
    expect(s.getSnapshot().label).toBe('34×30'); // easiest gear, nothing beyond
    s.selectCog(11);
    s.shift(1); // 34×11 (3.09) → big ring, closest harder: 50×15 (3.33)
    expect(s.getSnapshot().label).toBe('50×15');
  });

  it('ignores chainring and cog picks on virtual drivetrains', () => {
    const s = shifting();
    s.selectChainring(50);
    s.selectCog(11);
    expect(s.getSnapshot()).toMatchObject({ chainring: null, cog: null, chainrings: [], cassette: [] });
  });
});

describe('VirtualShifting target', () => {
  it('asks for the power needed to ride the gear speed', () => {
    const s = shifting();
    const speed = gearSpeedMps(90, 2, config.wheelCircumferenceM);
    expect(s.rawTarget(input())).toBeCloseTo(requiredPower(speed, 0, 83, testPhysics), 6);
  });

  it('gets harder in a harder gear and on a climb', () => {
    const s = shifting();
    const flat = s.rawTarget(input());
    expect(s.rawTarget(input({ gradePct: 5 }))).toBeGreaterThan(flat + 100);
    s.shift(2);
    expect(s.rawTarget(input())).toBeGreaterThan(flat);
  });

  it("uses the rider's CdA when given", () => {
    const s = shifting();
    const speed = gearSpeedMps(90, 2, config.wheelCircumferenceM);
    expect(s.rawTarget(input({ cdaM2: 0.4 }))).toBeCloseTo(requiredPower(speed, 0, 83, testPhysics, 0.4), 6);
    expect(s.rawTarget(input({ cdaM2: 0.4 }))).toBeGreaterThan(s.rawTarget(input()));
  });

  it('scales the grade for resistance', () => {
    const half = shifting({ gradeScale: 0.5 });
    const full = shifting();
    expect(half.rawTarget(input({ gradePct: 8 }))).toBeCloseTo(full.rawTarget(input({ gradePct: 4 })), 6);
  });

  it('caps the target and keeps a floor on descents', () => {
    const s = shifting();
    s.shift(10);
    expect(s.rawTarget(input({ gradePct: 15 }))).toBe(800);
    expect(s.rawTarget(input({ gradePct: -10 }))).toBe(30);
  });

  it('freewheels at the floor while the bike is faster than the gear', () => {
    const s = shifting();
    const gearSpeed = gearSpeedMps(90, 2, config.wheelCircumferenceM);
    expect(s.rawTarget(input({ speedMps: gearSpeed * 1.2 }))).toBe(30);
    expect(s.rawTarget(input({ speedMps: gearSpeed * 1.01 }))).toBeGreaterThan(30);
  });

  it('backs off below the low-cadence threshold', () => {
    const s = shifting();
    s.shift(4);
    const ratio = s.getSnapshot().ratio;
    const needed = (rpm: number) => requiredPower(gearSpeedMps(rpm, ratio, config.wheelCircumferenceM), 6, 83, testPhysics);
    expect(s.rawTarget(input({ cadenceRpm: 40, gradePct: 6 }))).toBeCloseTo(needed(40), 6);
    expect(s.rawTarget(input({ cadenceRpm: 20, gradePct: 6 }))).toBeCloseTo(needed(20) / 2, 6);
    expect(s.rawTarget(input({ cadenceRpm: 0, gradePct: 6 }))).toBe(30);
  });

  it('smooths changes over time', () => {
    const s = shifting({ targetSmoothingS: 2 });
    const flat = s.target(input());
    const climbRaw = s.rawTarget(input({ gradePct: 6 }));
    const next = s.target(input({ gradePct: 6 }));
    expect(next).toBeGreaterThan(flat);
    expect(next).toBeLessThan(climbRaw);
    s.resetTarget();
    expect(s.target(input({ gradePct: 6 }))).toBe(Math.round(climbRaw));
  });
});
