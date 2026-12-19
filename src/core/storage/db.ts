import Dexie, { type EntityTable } from 'dexie';
import type { RideCheckpoint, RideData, RideRecord } from '../recording/types';
import type { LatLon } from '../route/geo';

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
  /** Imported from Strava: the route's `id_str`. */
  stravaRouteId?: string;
  /** Strava's `updated_at` of the imported version, to re-import edited routes. */
  stravaUpdatedAt?: string;
  /** The user who imported a Strava route; only they see it. Unset for built-in and GPX routes, which are shared. */
  ownerUserId?: number;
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

/** A starred Strava segment (SPEC §9 segment sync). Cheap list fields plus details fetched one by one. */
export interface StoredSegment {
  /** Strava segment id. */
  id: number;
  name: string;
  activityType: string;
  distanceM: number;
  averageGradePct: number;
  start: [number, number] | null;
  end: [number, number] | null;
  /** False once unstarred on Strava; kept so details don't have to be fetched again. Indexed as 0/1. */
  starred: 0 | 1;
  prElapsedS: number | null;
  prDate: string | null;
  prActivityId: number | null;
  effortCount: number | null;
  /** Decoded segment line; null until the details are fetched (or if Strava sent none). */
  polyline: LatLon[] | null;
  komS: number | null;
  /** When details (line and KOM) were fetched, epoch ms. */
  detailFetchedAt: number | null;
  prWatts: number | null;
  /** Whether the PR power came from a power meter (false: estimated by Strava). */
  prDeviceWatts: boolean | null;
  /** The PR date the power belongs to; differs from `prDate` when the PR changed since. */
  prWattsForDate: string | null;
}

/** A Terrarium elevation tile as downloaded (PNG bytes), keyed "z/x/y" (SPEC §7.1). */
export interface StoredTerrainTile {
  key: string;
  png: ArrayBuffer;
  fetchedAt: number;
}

export interface Setting {
  key: string;
  value: unknown;
}

/**
 * One user's data (SPEC §2.1). Routes and the Explore caches moved to the shared database in
 * version 7; the user registry copies them over before this schema drops them.
 */
export class SbtDatabase extends Dexie {
  settings!: EntityTable<Setting, 'key'>;
  /** Finished rides: metadata and summary only, so listing stays cheap. */
  rides!: EntityTable<RideRecord, 'id'>;
  /** Samples and laps per ride, keyed by the ride's id. */
  rideData!: EntityTable<RideData, 'rideId'>;
  /** The ride in progress, saved every few seconds (SPEC §9 crash safety). At most one row. */
  checkpoints!: EntityTable<RideCheckpoint, 'key'>;
  /** Imported and built-in `.zwo` workouts (SPEC §8). */
  workouts!: EntityTable<StoredWorkout, 'id'>;
  /** The athlete's starred Strava segments (SPEC §9). */
  stravaSegments!: EntityTable<StoredSegment, 'id'>;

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
    this.version(4).stores({
      routes: '++id, name, createdAt, stravaRouteId',
    });
    this.version(5).stores({
      stravaSegments: 'id, starred',
    });
    this.version(6).stores({
      exploreCells: 'key',
      terrainTiles: 'key',
    });
    this.version(7).stores({
      routes: null,
      exploreCells: null,
      terrainTiles: null,
    });
  }
}
