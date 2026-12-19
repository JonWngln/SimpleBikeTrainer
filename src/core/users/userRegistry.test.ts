import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { SbtDatabase } from '../storage/db';
import { SharedDatabase } from '../storage/sharedDb';
import { initialsOf, needsUserPicker, UserNameError, UserRegistry, validateUserName, type User } from './userRegistry';

const config = { firstUserName: 'Rider 1', maxNameLength: 12 };

let counter = 0;
const toDelete: string[] = [];

afterEach(async () => {
  for (const name of toDelete.splice(0)) await Dexie.delete(name);
});

function names() {
  const n = counter++;
  const shared = `shared-test-${n}`;
  const legacy = `legacy-test-${n}`;
  toDelete.push(shared, legacy);
  return { shared, legacy };
}

async function registry(sharedName: string, legacyName: string) {
  const shared = new SharedDatabase(sharedName);
  const users = new UserRegistry(shared, config, () => 1_000, legacyName);
  await users.init();
  return { shared, users };
}

/** A single-user database as milestone 16 left it (schema version 6). */
async function writeLegacy(name: string) {
  const db = new Dexie(name);
  db.version(6).stores({
    routes: '++id, name, createdAt, stravaRouteId',
    settings: 'key',
    rides: '++id, startedAt',
    rideData: 'rideId',
    checkpoints: 'key',
    workouts: '++id, name, createdAt',
    stravaSegments: 'id, starred',
    exploreCells: 'key',
    terrainTiles: 'key',
  });
  await db.table('routes').bulkAdd([
    { id: 3, name: 'Hill loop', createdAt: 1, gpx: '<gpx/>', builtIn: false },
    { id: 7, name: 'Strava ride', createdAt: 2, gpx: '<gpx/>', builtIn: false, stravaRouteId: '42' },
  ]);
  await db.table('settings').put({ key: 'rider', value: { ftpW: 250 } });
  await db.table('exploreCells').put({ key: 'c1', ways: [] });
  await db.table('terrainTiles').put({ key: '12/1/2', png: new ArrayBuffer(4), fetchedAt: 5 });
  db.close();
}

describe('UserRegistry', () => {
  it('creates the first user on a fresh install', async () => {
    const n = names();
    const { users } = await registry(n.shared, n.legacy);
    const { users: list, activeId } = users.getSnapshot();
    expect(list).toEqual([{ id: activeId, name: 'Rider 1', dbName: n.legacy, createdAt: 1_000 }]);
    expect(users.active.name).toBe('Rider 1');
  });

  it('starts the first-start tutorial on a fresh install only', async () => {
    const fresh = names();
    const { shared } = await registry(fresh.shared, fresh.legacy);
    expect((await shared.meta.get('onboarding'))?.value).toBe('welcome');

    const migrated = names();
    await writeLegacy(migrated.legacy);
    const { shared: migratedShared, users } = await registry(migrated.shared, migrated.legacy);
    expect(await migratedShared.meta.get('onboarding')).toBeUndefined();
    await users.create('Anna');
    expect(await migratedShared.meta.get('onboarding')).toBeUndefined();
  });

  it('moves routes and caches of the single-user database to the shared one', async () => {
    const n = names();
    await writeLegacy(n.legacy);
    const { shared, users } = await registry(n.shared, n.legacy);
    const first = users.active;
    expect(first.dbName).toBe(n.legacy);

    const routes = await shared.routes.orderBy('id').toArray();
    expect(routes.map((r) => [r.id, r.name, r.ownerUserId])).toEqual([
      [3, 'Hill loop', undefined],
      [7, 'Strava ride', first.id],
    ]);
    expect(await shared.exploreCells.count()).toBe(1);
    expect(await shared.terrainTiles.count()).toBe(1);

    // The user's own database keeps its data; the moved tables are dropped on upgrade.
    const own = new SbtDatabase(first.dbName);
    expect((await own.settings.get('rider'))?.value).toEqual({ ftpW: 250 });
    expect(own.tables.map((t) => t.name)).not.toContain('routes');
    own.close();
  });

  it('does not migrate twice', async () => {
    const n = names();
    await writeLegacy(n.legacy);
    await registry(n.shared, n.legacy);
    const { shared, users } = await registry(n.shared, n.legacy);
    expect(users.getSnapshot().users).toHaveLength(1);
    expect(await shared.routes.count()).toBe(2);
  });

  it('creates, renames and switches users', async () => {
    const n = names();
    const { users } = await registry(n.shared, n.legacy);
    const anna = await users.create('  Anna  ');
    expect(anna).toMatchObject({ name: 'Anna', dbName: `sbt-user-${anna.id}` });
    await expect(users.create('anna')).rejects.toBeInstanceOf(UserNameError);

    await users.setActive(anna.id);
    expect(users.active.id).toBe(anna.id);
    await users.rename(anna.id, 'Anna B');
    expect(users.active.name).toBe('Anna B');

    // The active user survives a restart.
    const again = await registry(n.shared, n.legacy);
    expect(again.users.active.id).toBe(anna.id);
  });

  it('deletes a user with their database and Strava routes, but not the active user', async () => {
    const n = names();
    const { shared, users } = await registry(n.shared, n.legacy);
    const ben = await users.create('Ben');
    toDelete.push(ben.dbName);
    const own = new SbtDatabase(ben.dbName);
    await own.settings.put({ key: 'rider', value: {} });
    own.close();
    await shared.routes.bulkAdd([
      { name: 'Ben Strava', createdAt: 1, gpx: '', builtIn: false, stravaRouteId: '9', ownerUserId: ben.id },
      { name: 'Shared GPX', createdAt: 1, gpx: '', builtIn: false },
    ] as never);

    await expect(users.remove(users.active.id)).rejects.toThrow();
    await users.remove(ben.id);
    expect(users.getSnapshot().users.map((u) => u.name)).toEqual(['Rider 1']);
    expect((await shared.routes.toArray()).map((r) => r.name)).toEqual(['Shared GPX']);
    expect(await Dexie.exists(ben.dbName)).toBe(false);
  });
});

describe('validateUserName', () => {
  const others = [{ id: 1, name: 'Jonas', dbName: 'sbt', createdAt: 0 }] satisfies User[];

  it('trims and collapses spaces', () => {
    expect(validateUserName('  Anna   Lena ', others, 12)).toBe('Anna Lena');
  });

  it('rejects empty, long and duplicate names', () => {
    expect(() => validateUserName('   ', others, 12)).toThrow(UserNameError);
    expect(() => validateUserName('A'.repeat(13), others, 12)).toThrow(UserNameError);
    expect(() => validateUserName('JONAS', others, 12)).toThrow(UserNameError);
  });
});

describe('initialsOf', () => {
  it.each([
    ['Jonas', 'JO'],
    ['anna lena', 'AL'],
    ['Rider 1', 'R1'],
    ['Ä', 'Ä'],
    ['', '?'],
  ])('%s → %s', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });
});

describe('needsUserPicker', () => {
  it('asks only with several users and no choice in this tab', () => {
    expect(needsUserPicker(1, false)).toBe(false);
    expect(needsUserPicker(2, false)).toBe(true);
    expect(needsUserPicker(2, true)).toBe(false);
  });
});
