import Dexie from 'dexie';
import type { StoredRoute, StoredTerrainTile } from '../storage/db';
import type { SharedDatabase, StoredUser } from '../storage/sharedDb';
import type { CachedCell } from '../explore/roadNetwork';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { FIRST_PHASE, ONBOARDING_KEY } from '../onboarding/onboarding';

export type User = StoredUser;

export interface UsersConfig {
  /** Name of the first user, who takes over the data from before users existed. */
  firstUserName: string;
  maxNameLength: number;
}

export interface UsersState {
  users: User[];
  /** Id of the user whose data the app shows; 0 until `init` ran. */
  activeId: number;
}

/** The single-user database before milestone 17; it becomes the first user's database. */
export const LEGACY_DB_NAME = 'sbt';
const USER_DB_PREFIX = 'sbt-user-';
const ACTIVE_KEY = 'activeUserId';

export class UserNameError extends Error {}

/** Trims a user name and checks it against the length limit and the other users' names. */
export function validateUserName(name: string, others: readonly User[], maxLength: number): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed === '') throw new UserNameError('Enter a name.');
  if (trimmed.length > maxLength) throw new UserNameError(`Use at most ${maxLength} characters.`);
  const lower = trimmed.toLocaleLowerCase();
  if (others.some((u) => u.name.toLocaleLowerCase() === lower)) throw new UserNameError(`"${trimmed}" already exists.`);
  return trimmed;
}

/** Up to two letters for the avatar: first letters of the first two words, or the first two of one word. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? [...words[0]!].slice(0, 2) : words.slice(0, 2).map((w) => [...w][0]!);
  return letters.join('').toLocaleUpperCase();
}

/** Whether the "Who's riding?" picker comes first: only with several users and no choice yet in this tab. */
export function needsUserPicker(userCount: number, chosenInThisTab: boolean): boolean {
  return userCount > 1 && !chosenInThisTab;
}

/** The local users and which one is active (SPEC §2.1). Framework-free store. */
export class UserRegistry {
  private state: UsersState = { users: [], activeId: 0 };
  private readonly changes = new Emitter<UsersState>();

  constructor(
    private readonly shared: SharedDatabase,
    private readonly config: UsersConfig,
    private readonly now: () => number = Date.now,
    private readonly legacyDbName: string = LEGACY_DB_NAME,
  ) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): UsersState => this.state;

  /** The active user. Only valid after `init`. */
  get active(): User {
    const user = this.state.users.find((u) => u.id === this.state.activeId);
    if (!user) throw new Error('No active user; call init() first');
    return user;
  }

  /** Creates the first user on first start, taking over the single-user database, and loads the list. */
  async init(): Promise<void> {
    if ((await this.shared.users.count()) === 0) await this.createFirstUser();
    await this.reload();
  }

  async create(name: string): Promise<User> {
    const valid = validateUserName(name, this.state.users, this.config.maxNameLength);
    const createdAt = this.now();
    // The database name needs the id, which only the insert assigns.
    const user = await this.shared.transaction('rw', this.shared.users, async () => {
      const id = await this.shared.users.add({ name: valid, dbName: '', createdAt } as StoredUser);
      const dbName = `${USER_DB_PREFIX}${id}`;
      await this.shared.users.update(id, { dbName });
      return { id, name: valid, dbName, createdAt };
    });
    await this.reload();
    return user;
  }

  async rename(id: number, name: string): Promise<void> {
    const valid = validateUserName(
      name,
      this.state.users.filter((u) => u.id !== id),
      this.config.maxNameLength,
    );
    await this.shared.users.update(id, { name: valid });
    await this.reload();
  }

  /** Deletes a user with all their data and Strava routes. The active user cannot be deleted. */
  async remove(id: number): Promise<void> {
    if (id === this.state.activeId) throw new Error('Switch to another user before deleting this one.');
    const user = await this.shared.users.get(id);
    if (!user) return;
    await Dexie.delete(user.dbName);
    await this.shared.transaction('rw', this.shared.users, this.shared.routes, async () => {
      await this.shared.routes.where('ownerUserId').equals(id).delete();
      await this.shared.users.delete(id);
    });
    await this.reload();
  }

  async setActive(id: number): Promise<void> {
    if (!(await this.shared.users.get(id))) throw new Error(`Unknown user ${id}`);
    await this.shared.meta.put({ key: ACTIVE_KEY, value: id });
    await this.reload();
  }

  private async reload(): Promise<void> {
    const users = await this.shared.users.orderBy('id').toArray();
    const stored = (await this.shared.meta.get(ACTIVE_KEY))?.value;
    const activeId = users.find((u) => u.id === stored)?.id ?? users[0]?.id ?? 0;
    this.state = { users, activeId };
    this.changes.emit(this.state);
  }

  /**
   * The first user keeps the single-user database as their own. Its routes and Explore caches
   * move to the shared database (route ids kept, so ride history still points at them; Strava
   * routes become this user's). All shared writes happen in one transaction, so an interrupted
   * migration runs again on the next start. The per-user schema drops the old tables afterwards.
   * A fresh install (no single-user database) starts the first-start tutorial (SPEC §2.2).
   */
  private async createFirstUser(): Promise<void> {
    const legacy = await readLegacyTables(this.legacyDbName);
    const { shared } = this;
    await shared.transaction('rw', [shared.users, shared.meta, shared.routes, shared.exploreCells, shared.terrainTiles], async () => {
      if ((await shared.users.count()) > 0) return;
      const id = await shared.users.add({ name: this.config.firstUserName, dbName: this.legacyDbName, createdAt: this.now() } as StoredUser);
      await shared.routes.bulkPut(legacy.routes.map((r) => (r.stravaRouteId ? { ...r, ownerUserId: id } : r)));
      await shared.exploreCells.bulkPut(legacy.exploreCells);
      await shared.terrainTiles.bulkPut(legacy.terrainTiles);
      await shared.meta.put({ key: ACTIVE_KEY, value: id });
      if (!legacy.exists) await shared.meta.put({ key: ONBOARDING_KEY, value: FIRST_PHASE });
    });
  }
}

interface LegacyTables {
  exists: boolean;
  routes: StoredRoute[];
  exploreCells: CachedCell[];
  terrainTiles: StoredTerrainTile[];
}

/** Reads the tables that moved to the shared database, from a single-user database as it is on disk. */
async function readLegacyTables(name: string): Promise<LegacyTables> {
  const empty: LegacyTables = { exists: false, routes: [], exploreCells: [], terrainTiles: [] };
  if (!(await Dexie.exists(name))) return empty;
  // Opened without a schema, so the version on disk stays as it is (no upgrade runs here).
  const db = new Dexie(name);
  try {
    await db.open();
    const names = new Set(db.tables.map((t) => t.name));
    const read = async <T>(table: string): Promise<T[]> => (names.has(table) ? ((await db.table(table).toArray()) as T[]) : []);
    return {
      exists: true,
      routes: await read<StoredRoute>('routes'),
      exploreCells: await read<CachedCell>('exploreCells'),
      terrainTiles: await read<StoredTerrainTile>('terrainTiles'),
    };
  } finally {
    db.close();
  }
}
