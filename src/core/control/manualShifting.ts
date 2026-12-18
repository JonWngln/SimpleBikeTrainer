import type { TrainerSimulation } from '../devices/types';

export interface ManualShiftingConfig {
  /** Difficulty a new rider starts with (rider setting, SPEC §3.1). */
  defaultDifficultyPct: number;
  /** Range the rider setting is clamped to. */
  difficultyLimitsPct: [number, number];
  /** The grade sent to the trainer is clamped to this range (Direto XR: max 24 %). */
  minGradePct: number;
  maxGradePct: number;
  /** Grade changes smaller than this are not re-sent… */
  minGradeChangePct: number;
  /** …and simulation commands are at most this often. */
  minIntervalMs: number;
}

export interface RoadParameters {
  crr: number;
  cdaM2: number;
  airDensityKgM3: number;
}

/**
 * The road the trainer simulates in manual shifting: the route grade scaled by the rider's
 * difficulty and clamped to the trainer's range, with the same rolling and air resistance as
 * SBT's own road model, so the resistance matches the speed shown.
 */
export function manualSimulation(
  routeGradePct: number,
  difficultyPct: number,
  road: RoadParameters,
  config: ManualShiftingConfig,
): TrainerSimulation {
  const scaled = (routeGradePct * difficultyPct) / 100;
  const gradePct = Math.min(config.maxGradePct, Math.max(config.minGradePct, scaled));
  return {
    windSpeedMps: 0,
    gradePct: Math.round(gradePct * 100) / 100,
    crr: road.crr,
    cwKgPerM: 0.5 * road.airDensityKgM3 * road.cdaM2,
  };
}

/** Whether a new simulated grade is worth sending (SPEC §3.1: noticeable change, about 1 Hz). */
export function shouldResendGrade(
  previous: { gradePct: number; sentAtMs: number } | null,
  gradePct: number,
  nowMs: number,
  config: Pick<ManualShiftingConfig, 'minGradeChangePct' | 'minIntervalMs'>,
): boolean {
  if (previous === null) return true;
  if (nowMs - previous.sentAtMs < config.minIntervalMs) return false;
  return Math.abs(gradePct - previous.gradePct) >= config.minGradeChangePct;
}
