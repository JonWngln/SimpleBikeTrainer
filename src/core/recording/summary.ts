import type { RideSample } from '../engine/rideEngine';
import type { RideSummary } from './types';

const average = (values: number[]) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);

/**
 * Totals and averages over recorded samples. `previous` is the sample before the first one
 * (for laps), so moving time and distance are differences, not absolute values.
 */
export function summarize(samples: readonly RideSample[], elapsedTimeS: number, previous?: RideSample): RideSummary {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) {
    return {
      elapsedTimeS,
      movingTimeS: 0,
      distanceM: 0,
      elevationGainM: 0,
      avgSpeedMps: 0,
      maxSpeedMps: 0,
      avgPowerW: 0,
      maxPowerW: 0,
      avgCadenceRpm: 0,
      avgHeartRateBpm: null,
      maxHeartRateBpm: null,
    };
  }
  const movingTimeS = last.movingTimeS - (previous?.movingTimeS ?? 0);
  const distanceM = last.distanceM - (previous?.distanceM ?? 0);

  let elevationGainM = 0;
  let lastAltitude = previous?.altitudeM ?? null;
  for (const sample of samples) {
    if (sample.altitudeM === null) continue;
    if (lastAltitude !== null && sample.altitudeM > lastAltitude) elevationGainM += sample.altitudeM - lastAltitude;
    lastAltitude = sample.altitudeM;
  }

  const heartRates = samples.map((s) => s.heartRateBpm).filter((bpm): bpm is number => bpm !== null);
  const pedaling = samples.filter((s) => s.cadenceRpm > 0).map((s) => s.cadenceRpm);
  return {
    elapsedTimeS,
    movingTimeS,
    distanceM,
    elevationGainM,
    avgSpeedMps: movingTimeS > 0 ? distanceM / movingTimeS : 0,
    maxSpeedMps: Math.max(...samples.map((s) => s.speedMps)),
    avgPowerW: average(samples.map((s) => s.powerW)),
    maxPowerW: Math.max(...samples.map((s) => s.powerW)),
    // Like bike computers: average cadence while pedaling.
    avgCadenceRpm: average(pedaling),
    avgHeartRateBpm: heartRates.length > 0 ? average(heartRates) : null,
    maxHeartRateBpm: heartRates.length > 0 ? Math.max(...heartRates) : null,
  };
}
