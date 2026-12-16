import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import type { RideSample } from '../core/engine/rideEngine';
import { RideHistory } from '../core/recording/rideHistory';
import { SbtDatabase } from '../core/storage/db';
import { exportAllRidesZip, exportRideFit } from './rideExport';

const db = new SbtDatabase('export-test');
afterEach(async () => {
  await db.rides.clear();
  await db.rideData.clear();
});

const sample = (t: number): RideSample => ({
  timestamp: t,
  movingTimeS: 1,
  powerW: 150,
  cadenceRpm: 85,
  heartRateBpm: 120,
  speedMps: 8,
  distanceM: 8,
  lat: 47,
  lon: 8,
  altitudeM: 400,
});

async function addRide(history: RideHistory, startedAt: number) {
  return history.add({ name: 'Ride', routeName: 'Loop', startedAt, endedAt: startedAt + 2000, samples: [sample(startedAt + 1000)], laps: [] });
}

describe('ride export', () => {
  it('exports one ride as FIT', async () => {
    const history = new RideHistory(db);
    const ride = await addRide(history, Date.UTC(2026, 11, 16, 12));
    const file = await exportRideFit(history, ride.id);
    expect(file.name).toMatch(/^SBT_2026-12-16_\d{4}_Loop\.fit$/);
    expect(String.fromCharCode(...file.data.slice(8, 12))).toBe('.FIT');
  });

  it('zips all rides with unique names', async () => {
    const history = new RideHistory(db);
    const start = Date.UTC(2026, 11, 16, 12);
    await addRide(history, start);
    await addRide(history, start + 10_000); // same minute: same base name
    const zip = await exportAllRidesZip(history);
    const names = Object.keys(unzipSync(zip.data)).sort();
    expect(names).toHaveLength(2);
    expect(names[1]).toMatch(/_2\.fit$/);
  });
});
