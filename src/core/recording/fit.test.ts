import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, it } from 'vitest';
import type { LapMark, RideSample } from '../engine/rideEngine';
import { encodeRideFit, fitFileName } from './fit';

const START = Date.UTC(2026, 11, 16, 17, 0, 0);

/** 1 Hz samples riding north at 10 m/s, with a pause between 60 and 90 s. */
function samples(): RideSample[] {
  const result: RideSample[] = [];
  let moving = 0;
  for (let t = 1; t <= 120; t++) {
    if (t > 60 && t <= 90) continue;
    moving++;
    result.push({
      timestamp: START + t * 1000,
      movingTimeS: moving,
      powerW: 200 + (t % 2) * 20,
      cadenceRpm: 90,
      heartRateBpm: t < 10 ? null : 140,
      speedMps: 10,
      distanceM: moving * 10,
      lat: 47 + moving * 0.0001,
      lon: 8.5,
      altitudeM: 400 + moving * 0.1,
    });
  }
  return result;
}

function decode(bytes: Uint8Array) {
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  expect(decoder.isFIT()).toBe(true);
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  return messages;
}

describe('encodeRideFit', () => {
  const laps: LapMark[] = [{ timestamp: START + 30_000, distanceM: 300, movingTimeS: 30 }];
  const ride = { startedAt: START, endedAt: START + 121_000, samples: samples(), laps };

  it('writes a valid cycling / virtual activity file', () => {
    const messages = decode(encodeRideFit(ride));
    expect(messages.fileIdMesgs?.[0]).toMatchObject({ type: 'activity', manufacturer: 'development' });
    expect(messages.sessionMesgs).toHaveLength(1);
    expect(messages.sessionMesgs?.[0]).toMatchObject({ sport: 'cycling', subSport: 'virtualActivity', numLaps: 2 });
    expect(messages.activityMesgs?.[0]).toMatchObject({ numSessions: 1 });
  });

  it('keeps every sample as a record with position, power, heart rate', () => {
    const records = decode(encodeRideFit(ride)).recordMesgs ?? [];
    expect(records).toHaveLength(90);
    const r = records[20]!;
    expect((r.positionLat as number) * (180 / 2 ** 31)).toBeCloseTo(47 + 21 * 0.0001, 6);
    expect((r.positionLong as number) * (180 / 2 ** 31)).toBeCloseTo(8.5, 6);
    expect(r).toMatchObject({ power: 220, cadence: 90, heartRate: 140, speed: 10, distance: 210 });
    expect(Math.abs((r.altitude as number) - 402.1)).toBeLessThanOrEqual(0.2); // FIT altitude resolution is 0.2 m
    expect(records[0]!.heartRate).toBeUndefined();
  });

  it('stops the timer over pauses and totals the moving time', () => {
    const messages = decode(encodeRideFit(ride));
    const timer = (messages.eventMesgs ?? []).filter((e) => e.event === 'timer').map((e) => e.eventType);
    expect(timer).toEqual(['start', 'stopAll', 'start', 'stopAll']);
    const session = messages.sessionMesgs![0]!;
    expect(session.totalTimerTime).toBeCloseTo(90);
    expect(session.totalElapsedTime).toBeCloseTo(121);
    expect(session.totalDistance).toBeCloseTo(900);
    expect(session.avgPower).toBe(210);
    expect(session.maxPower).toBe(220);
    expect(session.avgHeartRate).toBe(140);
  });

  it('splits laps at the manual marks', () => {
    const lapMesgs = decode(encodeRideFit(ride)).lapMesgs ?? [];
    expect(lapMesgs.map((l) => l.lapTrigger)).toEqual(['manual', 'sessionEnd']);
    expect(lapMesgs[0]!.totalDistance).toBeCloseTo(300);
    expect(lapMesgs[0]!.totalTimerTime).toBeCloseTo(30);
    expect(lapMesgs[1]!.totalDistance).toBeCloseTo(600);
    expect(lapMesgs[1]!.totalTimerTime).toBeCloseTo(60);
  });

  it('refuses an empty ride', () => {
    expect(() => encodeRideFit({ startedAt: START, endedAt: START, samples: [], laps: [] })).toThrow();
  });
});

describe('fitFileName', () => {
  it('uses the local start time and a safe route name', () => {
    const name = fitFileName(new Date(2026, 11, 16, 18, 5).getTime(), 'Zürich – Uetliberg / loop!');
    expect(name).toBe('SBT_2026-12-16_1805_Zürich_Uetliberg_loop.fit');
    expect(fitFileName(new Date(2026, 0, 2, 7, 0).getTime(), null)).toBe('SBT_2026-01-02_0700.fit');
  });
});
