import type { SbtDatabase, StoredSegment } from '../storage/db';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { decodePolyline } from './polyline';
import { ReadBudgetExhausted, type StravaReadBudget } from './readBudget';
import { messageOf, type StravaAccount } from './stravaAccount';
import { getActivityEfforts, getSegment, listStarredSegments, StravaError, type Fetch, type StarredSegment } from './stravaApi';

export interface SegmentSyncConfig {
  /** Segments per starred-list request (Strava allows up to 200). */
  starredPageSize: number;
  /** Fetch a segment's details (KOM) again after this many days. */
  komMaxAgeDays: number;
  /** While a ride runs, look again after this long whether the sync may continue. */
  retryWhileRidingS: number;
}

export interface SegmentSyncState {
  loaded: boolean;
  running: boolean;
  /** Waiting for the read budget (or the end of a ride) until this time, epoch ms. */
  waitingUntil: number | null;
  waitingForRide: boolean;
  starred: number;
  /** Starred segments with nothing left to fetch. */
  complete: number;
  /** Calls still queued. */
  pending: number;
  /** Calls made in the current update. */
  done: number;
  lastListAt: number | null;
  error: string | null;
}

type TaskKind = 'detail' | 'power';
interface Task {
  kind: TaskKind;
  segment: StoredSegment;
}

interface SyncMeta {
  athleteId: number | null;
  lastListAt: number | null;
}

const META_KEY = 'stravaSegmentSync';
const POWER_SCOPE = 'activity:read_all';
const DAY_MS = 24 * 60 * 60_000;

/**
 * Keeps a local copy of the athlete's starred segments (SPEC §9). "Update" fetches the starred
 * list, which already carries PR time and date; then only new segments (line, KOM), changed PRs
 * (PR power) and stale KOMs cost one call each. The queue is derived from the table, so an
 * update cut short by the read budget continues where it stopped.
 */
export class SegmentSync {
  private state: SegmentSyncState = {
    loaded: false,
    running: false,
    waitingUntil: null,
    waitingForRide: false,
    starred: 0,
    complete: 0,
    pending: 0,
    done: 0,
    lastListAt: null,
    error: null,
  };
  private meta: SyncMeta = { athleteId: null, lastListAt: null };
  private readonly changes = new Emitter<SegmentSyncState>();
  private cancelTimer: Unsubscribe | null = null;
  /** The drain started by the last timer, so tests (and callers) can wait for it. */
  private resumed: Promise<void> = Promise.resolve();
  private readonly fetch: Fetch;

  constructor(
    private readonly db: SbtDatabase,
    private readonly account: StravaAccount,
    private readonly budget: StravaReadBudget,
    fetch: Fetch,
    private readonly clock: Clock,
    private readonly config: SegmentSyncConfig,
    private readonly isRiding: () => boolean,
    /** Higher first, e.g. segments near the selected route. */
    private readonly priority: (segment: StoredSegment) => number = () => 0,
  ) {
    this.fetch = budget.fetchFor('background', fetch);
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): SegmentSyncState => this.state;

  /** Restores counts and continues an update that was cut short before the reload. */
  async load(): Promise<void> {
    this.meta = { ...this.meta, ...((await this.db.settings.get(META_KEY))?.value as Partial<SyncMeta> | undefined) };
    await this.publish({ loaded: true, lastListAt: this.meta.lastListAt });
    if (this.meta.lastListAt !== null && this.state.pending > 0 && this.account.getSnapshot().connected) this.schedule(0);
  }

  /** Starred segments, by name. */
  async segments(): Promise<StoredSegment[]> {
    const rows = await this.db.stravaSegments.where('starred').equals(1).toArray();
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The "Update" button: fetch the starred list, then work through what changed. */
  async update(): Promise<void> {
    if (this.state.running) return;
    if (this.isRiding()) {
      await this.publish({ error: 'Segments are updated outside a ride.' });
      return;
    }
    this.clearTimer();
    await this.publish({ running: true, done: 0, error: null, waitingUntil: null, waitingForRide: false });
    try {
      await this.syncList();
    } catch (error) {
      await this.stopWith(error);
      return;
    }
    await this.drain();
  }

  /** Resolves when a continuation started by a timer has finished its run. */
  whenIdle(): Promise<void> {
    return this.resumed;
  }

  /** Stops waiting; the next update starts again from the starred list. */
  dispose(): void {
    this.clearTimer();
  }

  private async syncList(): Promise<void> {
    const athleteId = this.account.getSnapshot().athlete?.id ?? null;
    if (athleteId !== this.meta.athleteId) {
      // Another athlete: their PRs are not ours.
      await this.db.stravaSegments.clear();
    }
    const token = await this.account.accessToken();
    const listed: StarredSegment[] = [];
    for (let page = 1; ; page++) {
      const batch = await listStarredSegments(this.fetch, token, page, this.config.starredPageSize);
      await this.publish({ done: this.state.done + 1 });
      // Running and other segments can't be ridden here.
      listed.push(...batch.filter((s) => s.activityType === '' || s.activityType === 'Ride'));
      if (batch.length < this.config.starredPageSize) break;
    }
    const ids = new Set(listed.map((s) => s.id));
    await this.db.transaction('rw', this.db.stravaSegments, async () => {
      for (const s of listed) {
        const existing = await this.db.stravaSegments.get(s.id);
        await this.db.stravaSegments.put({ ...(existing ?? blank(s.id)), ...listFields(s), starred: 1 });
      }
      const gone = await this.db.stravaSegments.where('starred').equals(1).filter((row) => !ids.has(row.id)).toArray();
      for (const row of gone) await this.db.stravaSegments.put({ ...row, starred: 0 });
    });
    this.meta = { athleteId, lastListAt: this.clock.now() };
    await this.db.settings.put({ key: META_KEY, value: this.meta });
    await this.publish({ lastListAt: this.meta.lastListAt });
  }

  private async drain(): Promise<void> {
    this.cancelTimer = null;
    if (!this.account.getSnapshot().connected) {
      await this.publish({ running: false, waitingUntil: null, waitingForRide: false });
      return;
    }
    await this.publish({ running: true, waitingUntil: null, waitingForRide: false });
    for (;;) {
      if (this.isRiding()) {
        this.schedule(this.config.retryWhileRidingS * 1000);
        await this.publish({ running: false, waitingForRide: true });
        return;
      }
      const task = (await this.tasks())[0];
      if (!task) {
        await this.publish({ running: false });
        return;
      }
      if (this.budget.remaining('background') <= 0) {
        await this.waitForBudget();
        return;
      }
      try {
        await this.run(task);
        await this.publish({ done: this.state.done + 1 });
      } catch (error) {
        if (error instanceof ReadBudgetExhausted) {
          await this.waitForBudget();
          return;
        }
        if (error instanceof StravaError && (error.status === 404 || error.status === 403)) {
          // Deleted or not visible to us: note it so it isn't asked for again.
          await this.skip(task);
          continue;
        }
        await this.stopWith(error);
        return;
      }
    }
  }

  private async run({ kind, segment }: Task): Promise<void> {
    const token = await this.account.accessToken();
    if (kind === 'detail') {
      const detail = await getSegment(this.fetch, token, segment.id);
      await this.db.stravaSegments.update(segment.id, {
        polyline: detail.polyline ? decodePolyline(detail.polyline) : null,
        komS: detail.komS,
        detailFetchedAt: this.clock.now(),
      });
      return;
    }
    const efforts = await getActivityEfforts(this.fetch, token, segment.prActivityId!);
    // The PR effort is the fastest effort on this segment in that activity.
    const pr = efforts.filter((e) => e.segmentId === segment.id).sort((a, b) => a.elapsedS - b.elapsedS)[0];
    await this.db.stravaSegments.update(segment.id, {
      prWatts: pr?.averageWatts ?? null,
      prDeviceWatts: pr ? pr.deviceWatts : null,
      prWattsForDate: segment.prDate,
    });
  }

  private async skip({ kind, segment }: Task): Promise<void> {
    await this.db.stravaSegments.update(
      segment.id,
      kind === 'detail' ? { detailFetchedAt: this.clock.now() } : { prWatts: null, prDeviceWatts: null, prWattsForDate: segment.prDate },
    );
  }

  /** Outstanding calls, most important first. */
  private async tasks(): Promise<Task[]> {
    const now = this.clock.now();
    const canReadActivities = this.account.getSnapshot().scopes.includes(POWER_SCOPE);
    const rank = (t: Task) => (t.kind === 'detail' && t.segment.detailFetchedAt === null ? 0 : t.kind === 'power' ? 1 : 2);
    const tasks: Task[] = [];
    for (const segment of await this.db.stravaSegments.where('starred').equals(1).toArray()) {
      const stale = segment.detailFetchedAt === null || now - segment.detailFetchedAt > this.config.komMaxAgeDays * DAY_MS;
      if (stale) tasks.push({ kind: 'detail', segment });
      if (canReadActivities && segment.prActivityId !== null && segment.prDate !== null && segment.prWattsForDate !== segment.prDate) {
        tasks.push({ kind: 'power', segment });
      }
    }
    return tasks.sort((a, b) => this.priority(b.segment) - this.priority(a.segment) || rank(a) - rank(b));
  }

  private async waitForBudget(): Promise<void> {
    const at = this.budget.nextAvailableAt('background');
    this.schedule(Math.max(0, at - this.clock.now()) + 1000);
    await this.publish({ running: false, waitingUntil: at });
  }

  private async stopWith(error: unknown): Promise<void> {
    await this.publish({ running: false, waitingUntil: null, waitingForRide: false, error: messageOf(error) });
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    this.cancelTimer = this.clock.after(delayMs, () => {
      this.resumed = this.drain();
    });
  }

  private clearTimer(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private async publish(patch: Partial<SegmentSyncState>): Promise<void> {
    const rows = await this.db.stravaSegments.where('starred').equals(1).toArray();
    const tasks = await this.tasks();
    const open = new Set(tasks.map((t) => t.segment.id));
    this.state = { ...this.state, ...patch, starred: rows.length, pending: tasks.length, complete: rows.filter((r) => !open.has(r.id)).length };
    this.changes.emit(this.state);
  }
}

function blank(id: number): StoredSegment {
  return {
    id,
    name: '',
    activityType: '',
    distanceM: 0,
    averageGradePct: 0,
    start: null,
    end: null,
    starred: 1,
    prElapsedS: null,
    prDate: null,
    prActivityId: null,
    effortCount: null,
    polyline: null,
    komS: null,
    detailFetchedAt: null,
    prWatts: null,
    prDeviceWatts: null,
    prWattsForDate: null,
  };
}

function listFields(s: StarredSegment) {
  return {
    name: s.name,
    activityType: s.activityType,
    distanceM: s.distanceM,
    averageGradePct: s.averageGradePct,
    start: s.start,
    end: s.end,
    prElapsedS: s.prElapsedS,
    prDate: s.prDate,
    prActivityId: s.prActivityId,
    effortCount: s.effortCount,
  };
}
