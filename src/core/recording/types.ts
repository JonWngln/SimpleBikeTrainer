import type { LapMark, RideSample, RideSnapshot } from '../engine/rideEngine';

export interface RideSummary {
  elapsedTimeS: number;
  movingTimeS: number;
  distanceM: number;
  elevationGainM: number;
  avgSpeedMps: number;
  maxSpeedMps: number;
  avgPowerW: number;
  maxPowerW: number;
  avgCadenceRpm: number;
  avgHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
}

/** A finished ride in the history. Samples live in RideData. */
export interface RideRecord {
  id: number;
  name: string;
  routeName: string | null;
  startedAt: number;
  endedAt: number;
  summary: RideSummary;
  sampleCount: number;
}

export interface RideData {
  rideId: number;
  samples: RideSample[];
  laps: LapMark[];
}

/** Everything needed to save or resume a ride after a crash. */
export interface RideCheckpoint {
  key: 'current';
  savedAt: number;
  startedAt: number;
  routeId: number | null;
  routeName: string | null;
  snapshot: RideSnapshot;
  samples: RideSample[];
  laps: LapMark[];
}
