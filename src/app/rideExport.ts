import { zipSync } from 'fflate';
import type { RideHistory } from '../core/recording/rideHistory';

export interface ExportFile {
  name: string;
  data: Uint8Array;
}

/** One ride as a FIT file. */
export async function exportRideFit(history: RideHistory, id: number): Promise<ExportFile> {
  const stored = await history.get(id);
  if (!stored) throw new Error('Ride not found');
  const { ride, data } = stored;
  // The FIT SDK is large; load it only when something is exported.
  const { encodeRideFit, fitFileName } = await import('../core/recording/fit');
  return {
    name: fitFileName(ride.startedAt, ride.routeName),
    data: encodeRideFit({ startedAt: ride.startedAt, endedAt: ride.endedAt, samples: data.samples, laps: data.laps }),
  };
}

/** Every ride as FIT files in one zip (SPEC §9 "export all rides"). */
export async function exportAllRidesZip(history: RideHistory): Promise<ExportFile> {
  const files: Record<string, Uint8Array> = {};
  for (const ride of await history.list()) {
    const file = await exportRideFit(history, ride.id);
    let name = file.name;
    for (let n = 2; name in files; n++) name = file.name.replace(/\.fit$/, `_${n}.fit`);
    files[name] = file.data;
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return { name: `SBT_rides_${stamp}.zip`, data: zipSync(files, { level: 6 }) };
}
