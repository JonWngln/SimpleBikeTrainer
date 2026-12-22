import Dexie, { type EntityTable } from 'dexie';
import type { CachedCell } from '../explore/roadNetwork';
import type { Setting, StoredRoute, StoredTerrainTile } from './db';

/** A local rider on this computer (SPEC §2.1). */
export interface StoredUser {
  id: number;
  name: string;
  /** IndexedDB database holding everything that belongs to this user. */
  dbName: string;
  createdAt: number;
}

export const SHARED_DB_NAME = 'sbt-shared';

/** A vector tile of the 3D world as downloaded, keyed "z/x/y". */
export interface StoredMapTile {
  key: string;
  data: ArrayBuffer;
  fetchedAt: number;
}

/** What all users on this computer share (SPEC §2.1): the user list, the route library and map caches. */
export class SharedDatabase extends Dexie {
  users!: EntityTable<StoredUser, 'id'>;
  /** Small shared values, e.g. the active user. */
  meta!: EntityTable<Setting, 'key'>;
  /** Built-in and GPX routes for everyone; Strava routes carry their owner's id. */
  routes!: EntityTable<StoredRoute, 'id'>;
  /** Explore roads per map cell, as fetched from Overpass (SPEC §7.1). */
  exploreCells!: EntityTable<CachedCell, 'key'>;
  /** Explore elevation tiles. */
  terrainTiles!: EntityTable<StoredTerrainTile, 'key'>;
  /** Woods, water and buildings of the 3D world. */
  mapTiles!: EntityTable<StoredMapTile, 'key'>;

  constructor(name = SHARED_DB_NAME) {
    super(name);
    this.version(1).stores({
      users: '++id, name',
      meta: 'key',
      routes: '++id, name, createdAt, ownerUserId, [ownerUserId+stravaRouteId]',
      exploreCells: 'key',
      terrainTiles: 'key',
    });
    this.version(2).stores({ mapTiles: 'key' });
  }
}
