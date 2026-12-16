import { Encoder, Profile, Utils } from '@garmin/fitsdk';
import type { LapMark, RideSample } from '../engine/rideEngine';
import { summarize } from './summary';
import type { RideSummary } from './types';

/** Samples further apart than this are treated as a pause (timer stopped) in the FIT file. */
const PAUSE_GAP_MS = 2000;

const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

export interface FitRide {
  startedAt: number;
  endedAt: number;
  samples: readonly RideSample[];
  laps: readonly LapMark[];
}

const toSemicircles = (degrees: number) => Math.round(degrees * SEMICIRCLES_PER_DEGREE);
const date = (ms: number) => new Date(ms);

function totals(summary: RideSummary) {
  const result: Record<string, number> = {
    totalElapsedTime: summary.elapsedTimeS,
    totalTimerTime: summary.movingTimeS,
    totalDistance: summary.distanceM,
    avgSpeed: summary.avgSpeedMps,
    maxSpeed: summary.maxSpeedMps,
    avgPower: Math.round(summary.avgPowerW),
    maxPower: Math.round(summary.maxPowerW),
    avgCadence: Math.round(summary.avgCadenceRpm),
    totalAscent: Math.round(summary.elevationGainM),
  };
  if (summary.avgHeartRateBpm !== null) result.avgHeartRate = Math.round(summary.avgHeartRateBpm);
  if (summary.maxHeartRateBpm !== null) result.maxHeartRate = Math.round(summary.maxHeartRateBpm);
  return result;
}

function startPosition(sample: RideSample | undefined) {
  return sample && sample.lat !== null && sample.lon !== null
    ? { startPositionLat: toSemicircles(sample.lat), startPositionLong: toSemicircles(sample.lon) }
    : {};
}

/** Splits samples at the manual lap marks. Empty laps (two marks in a row) are dropped. */
function splitLaps(samples: readonly RideSample[], laps: readonly LapMark[]): RideSample[][] {
  const result: RideSample[][] = [];
  let current: RideSample[] = [];
  let next = 0;
  for (const sample of samples) {
    while (next < laps.length && sample.timestamp > laps[next]!.timestamp) {
      if (current.length > 0) result.push(current);
      current = [];
      next++;
    }
    current.push(sample);
  }
  if (current.length > 0) result.push(current);
  return result;
}

/**
 * Encodes a ride as a FIT activity: cycling / virtual activity with the GPS track of the route
 * (SPEC §9). Uses Garmin's FIT JavaScript SDK.
 */
export function encodeRideFit(ride: FitRide): Uint8Array {
  const { samples } = ride;
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) throw new Error('A ride without samples cannot be exported');

  const encoder = new Encoder();
  const write = (mesgNum: number | undefined, mesg: Record<string, unknown>) => {
    if (mesgNum === undefined) throw new Error('Unknown FIT message');
    encoder.onMesg(mesgNum, mesg);
  };
  const { MesgNum } = Profile;

  write(MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'development',
    product: 0,
    serialNumber: Math.floor(ride.startedAt / 1000) % 0xffffffff,
    timeCreated: date(ride.startedAt),
  });
  write(MesgNum.EVENT, { timestamp: date(first.timestamp), event: 'timer', eventType: 'start', eventGroup: 0 });

  let previous: RideSample | undefined;
  for (const sample of samples) {
    if (previous && sample.timestamp - previous.timestamp > PAUSE_GAP_MS) {
      write(MesgNum.EVENT, { timestamp: date(previous.timestamp), event: 'timer', eventType: 'stopAll', eventGroup: 0 });
      write(MesgNum.EVENT, { timestamp: date(sample.timestamp), event: 'timer', eventType: 'start', eventGroup: 0 });
    }
    const record: Record<string, unknown> = {
      timestamp: date(sample.timestamp),
      distance: sample.distanceM,
      speed: sample.speedMps,
      power: Math.round(sample.powerW),
      cadence: Math.round(sample.cadenceRpm),
    };
    if (sample.lat !== null && sample.lon !== null) {
      record.positionLat = toSemicircles(sample.lat);
      record.positionLong = toSemicircles(sample.lon);
    }
    if (sample.altitudeM !== null) record.altitude = sample.altitudeM;
    if (sample.heartRateBpm !== null) record.heartRate = Math.round(sample.heartRateBpm);
    write(MesgNum.RECORD, record);
    previous = sample;
  }
  write(MesgNum.EVENT, { timestamp: date(last.timestamp), event: 'timer', eventType: 'stopAll', eventGroup: 0 });

  const laps = splitLaps(samples, ride.laps);
  let before: RideSample | undefined;
  laps.forEach((lapSamples, index) => {
    const lapFirst = lapSamples[0]!;
    const lapLast = lapSamples.at(-1)!;
    const lapStart = before?.timestamp ?? ride.startedAt;
    const summary = summarize(lapSamples, (lapLast.timestamp - lapStart) / 1000, before);
    write(MesgNum.LAP, {
      timestamp: date(lapLast.timestamp),
      startTime: date(lapStart),
      ...startPosition(lapFirst),
      ...totals(summary),
      event: 'lap',
      eventType: 'stop',
      lapTrigger: index === laps.length - 1 ? 'sessionEnd' : 'manual',
      sport: 'cycling',
      subSport: 'virtualActivity',
    });
    before = lapLast;
  });

  const summary = summarize(samples, (ride.endedAt - ride.startedAt) / 1000);
  write(MesgNum.SESSION, {
    timestamp: date(ride.endedAt),
    startTime: date(ride.startedAt),
    ...startPosition(first),
    ...totals(summary),
    sport: 'cycling',
    subSport: 'virtualActivity',
    firstLapIndex: 0,
    numLaps: laps.length,
    event: 'session',
    eventType: 'stop',
    trigger: 'activityEnd',
  });

  const end = date(ride.endedAt);
  write(MesgNum.ACTIVITY, {
    timestamp: end,
    totalTimerTime: summary.movingTimeS,
    numSessions: 1,
    type: 'manual',
    event: 'activity',
    eventType: 'stop',
    localTimestamp: Utils.convertDateToDateTime(end) - end.getTimezoneOffset() * 60,
  });

  return encoder.close();
}

/** e.g. "SBT_2026-12-16_1830_Test_loop.fit" (local time). */
export function fitFileName(startedAt: number, routeName: string | null): string {
  const d = new Date(startedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const route = routeName ? `_${routeName.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 40)}` : '';
  return `SBT_${stamp}${route}.fit`;
}
