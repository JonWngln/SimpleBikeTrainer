import Dexie, { type EntityTable } from 'dexie';
import type { RideCheckpoint, RideData, RideRecord } from '../recording/types';

export interface StoredRoute {
  id: number;
  name: string;
  /** Original GPX text. Routes are rebuilt from it on load, so changes to route config apply to old imports. */
  gpx: string;
  createdAt: number;
  totalDistanceM: number;
  elevationGainM: number;
  isLoop: boolean;
  /** Simplified outline for list thumbnails: [x, y] in 0..1, y pointing down. */
  preview: [number, number][];
  /** Shipped with the app rather than imported by the user. */
  builtIn: boolean;
}

export interface StoredWorkout {
  id: number;
  name: string;
  description: string;
  /** Original `.zwo` text; parsed again on load. */
  zwo: string;
  createdAt: number;
  totalDurationS: number;
  builtIn: boolean;
}

export interface Setting {
  key: string;
  value: unknown;
}

export class SbtDatabase extends Dexie {
  routes!: EntityTable<StoredRoute, 'id'>;
  settings!: EntityTable<Setting, 'key'>;
  /** Finished rides: metadata and summary only, so listing stays cheap. */
  rides!: EntityTable<RideRecord, 'id'>;
  /** Samples and laps per ride, keyed by the ride's id. */
  rideData!: EntityTable<RideData, 'rideId'>;
  /** The ride in progress, saved every few seconds (SPEC §9 crash safety). At most one row. */
  checkpoints!: EntityTable<RideCheckpoint, 'key'>;
  /** Imported and built-in `.zwo` workouts (SPEC §8). */
  workouts!: EntityTable<StoredWorkout, 'id'>;

  constructor(name = 'sbt') {
    super(name);
    this.version(1).stores({
      routes: '++id, name, createdAt',
      settings: 'key',
    });
    this.version(2).stores({
      rides: '++id, startedAt',
      rideData: 'rideId',
      checkpoints: 'key',
    });
    this.version(3).stores({
      workouts: '++id, name, createdAt',
    });
  }
}
