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

/** Upload of a ride to Strava (milestone 7). */
export interface RideStravaUpload {
  state: 'uploading' | 'processing' | 'done' | 'error';
  uploadId: number | null;
  activityId: number | null;
  error: string | null;
  updatedAt: number;
}

/** A Strava segment ridden during the ride (SPEC §9 milestone 12). Virtual time, for comparison only. */
export interface SegmentEffortResult {
  segmentId: number;
  name: string;
  /** Epoch ms of the (interpolated) start. */
  startedAt: number;
  elapsedS: number;
  distanceM: number;
  avgPowerW: number;
  /** The athlete's Strava PR and the KOM at the time of the ride, if known. */
  prS: number | null;
  komS: number | null;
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
  /** Absent until the ride is uploaded for the first time. */
  strava?: RideStravaUpload;
  /** Strava segments ridden; absent when none were. */
  segmentEfforts?: SegmentEffortResult[];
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
