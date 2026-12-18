import { describe, expect, it } from 'vitest';
import { manualSimulation, shouldResendGrade, type ManualShiftingConfig } from './manualShifting';

const config: ManualShiftingConfig = {
  defaultDifficultyPct: 100,
  difficultyLimitsPct: [0, 150],
  minGradePct: -10,
  maxGradePct: 24,
  minGradeChangePct: 0.1,
  minIntervalMs: 1000,
};
const road = { crr: 0.004, cdaM2: 0.32, airDensityKgM3: 1.225 };

describe('manualSimulation', () => {
  it('sends the route grade with the road model resistance at 100 %', () => {
    expect(manualSimulation(4.237, 100, road, config)).toEqual({ windSpeedMps: 0, gradePct: 4.24, crr: 0.004, cwKgPerM: 0.5 * 1.225 * 0.32 });
  });

  it('scales the grade by difficulty, uphill and downhill', () => {
    expect(manualSimulation(8, 50, road, config).gradePct).toBe(4);
    expect(manualSimulation(-6, 50, road, config).gradePct).toBe(-3);
    expect(manualSimulation(8, 0, road, config).gradePct).toBe(0);
  });

  it("clamps to the trainer's range", () => {
    expect(manualSimulation(20, 150, road, config).gradePct).toBe(24);
    expect(manualSimulation(-15, 100, road, config).gradePct).toBe(-10);
  });
});

describe('shouldResendGrade', () => {
  it('always sends the first grade', () => {
    expect(shouldResendGrade(null, 3, 0, config)).toBe(true);
  });

  it('waits for the minimum interval and a noticeable change', () => {
    const previous = { gradePct: 3, sentAtMs: 10_000 };
    expect(shouldResendGrade(previous, 5, 10_500, config)).toBe(false);
    expect(shouldResendGrade(previous, 3.05, 11_000, config)).toBe(false);
    expect(shouldResendGrade(previous, 3.1, 11_000, config)).toBe(true);
  });
});
