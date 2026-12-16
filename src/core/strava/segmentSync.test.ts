import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeStrava } from '../../../test/fakeStrava';
import { SbtDatabase } from '../storage/db';
import { ManualClock } from '../time/clock';
import { ReadBudgetExhausted, StravaReadBudget, type ReadBudgetConfig } from './readBudget';
import { SegmentSync, type SegmentSyncConfig } from './segmentSync';
import { StravaAccount, type StravaConfig } from './stravaAccount';
import { getSegment, listStarredSegments, parseDuration } from './stravaApi';

const stravaConfig: StravaConfig = { refreshMarginS: 300, pollIntervalMs: 2000, pollTimeoutMs: 10_000, routeListSize: 10, routeFetchSize: 30, routeListTtlMin: 10 };
const smallBudget: ReadBudgetConfig = { readLimit15Min: 10, readLimitDay: 40, reserveCalls: 2 };
const roomyBudget: ReadBudgetConfig = { readLimit15Min: 100, readLimitDay: 1000, reserveCalls: 2 };
const syncConfig: SegmentSyncConfig = { starredPageSize: 2, komMaxAgeDays: 14, retryWhileRidingS: 60 };
/** 15-min window start, so window arithmetic in the tests is easy to follow. */
const NOW = 1_900_000_800_000 - (1_900_000_800_000 % (15 * 60_000));
const WINDOW = 15 * 60_000;
const DAY = 24 * 60 * 60_000;
const FULL_SCOPE = 'read,read_all,activity:read_all,activity:write';

let counter = 0;
const dbs: SbtDatabase[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

function starred(id: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `Segment ${id}`,
    activity_type: 'Ride',
    distance: 1200,
    average_grade: 5.2,
    start_latlng: [47.8, 11.5],
    end_latlng: [47.81, 11.51],
    private: false,
    athlete_pr_effort: { pr_activity_id: 500 + id, pr_elapsed_time: 300, pr_date: '2026-06-01', effort_count: 4 },
    ...extra,
  };
}

async function setup({ scope = FULL_SCOPE, riding = false, budgetConfig = roomyBudget } = {}) {
  const db = new SbtDatabase(`segment-sync-test-${counter++}`);
  dbs.push(db);
  const strava = new FakeStrava();
  const clock = new ManualClock(NOW);
  const account = new StravaAccount(db, strava.fetch, clock, stravaConfig, () => 'state-1');
  await account.load();
  await account.setApp('12345', 'a'.repeat(40));
  await account.beginConnect('http://localhost:5173/');
  await account.completeConnect(new URLSearchParams({ state: 'state-1', code: 'the-code', scope }));
  const budget = new StravaReadBudget(db, clock, budgetConfig);
  await budget.load();
  const ride = { riding };
  const sync = new SegmentSync(db, account, budget, strava.fetch, clock, syncConfig, () => ride.riding);
  await sync.load();
  return { db, strava, clock, account, budget, budgetConfig, sync, ride };
}

/** Serves segment details and PR activities for these ids. */
function serve(strava: FakeStrava, ids: number[]) {
  for (const id of ids) {
    strava.segmentDetails.set(id, { ...starred(id), map: { polyline: '_p~iF~ps|U_ulLnnqC' }, xoms: { kom: '4:12', qom: '5:01' } });
    strava.activities.set(500 + id, {
      segment_efforts: [
        { elapsed_time: 320, average_watts: 250, device_watts: true, segment: { id } },
        { elapsed_time: 300, average_watts: 280, device_watts: true, segment: { id } },
        { elapsed_time: 60, average_watts: 400, device_watts: true, segment: { id: 99999 } },
      ],
    });
  }
}

const reads = (strava: FakeStrava) => strava.requests.filter((r) => r.url.startsWith('https://www.strava.com/api/v3/')).map((r) => r.url.replace('https://www.strava.com/api/v3', ''));

describe('Strava segment parsing', () => {
  it('reads KOM strings', () => {
    expect(parseDuration('4:12')).toBe(252);
    expect(parseDuration('1:02:03')).toBe(3723);
    expect(parseDuration('52s')).toBe(52);
    expect(parseDuration('52')).toBe(52);
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('n/a')).toBeNull();
    expect(parseDuration(null)).toBeNull();
  });

  it('takes the PR from either athlete_segment_stats or athlete_pr_effort', async () => {
    const strava = new FakeStrava();
    strava.starred = [
      { ...starred(1), athlete_pr_effort: undefined, athlete_segment_stats: { pr_elapsed_time: 200, pr_date: '2026-01-02', effort_count: 3 } },
      starred(2),
    ];
    const [a, b] = await listStarredSegments(strava.fetch, 't', 1, 10);
    expect(a).toMatchObject({ prElapsedS: 200, prDate: '2026-01-02', prActivityId: null, effortCount: 3 });
    expect(b).toMatchObject({ prElapsedS: 300, prDate: '2026-06-01', prActivityId: 502, start: [47.8, 11.5] });
  });

  it('reads the KOM from xoms and tolerates its absence', async () => {
    const strava = new FakeStrava();
    strava.segmentDetails.set(1, { ...starred(1), xoms: { kom: '4:12' }, map: { polyline: 'abc' } });
    strava.segmentDetails.set(2, starred(2));
    expect(await getSegment(strava.fetch, 't', 1)).toMatchObject({ komS: 252, polyline: 'abc' });
    expect(await getSegment(strava.fetch, 't', 2)).toMatchObject({ komS: null, polyline: null });
  });
});

describe('StravaReadBudget', () => {
  it('keeps a reserve for the foreground and resets with the window', async () => {
    const { budget, strava } = await setup({ budgetConfig: smallBudget });
    const background = budget.fetchFor('background', strava.fetch);
    const foreground = budget.fetchFor('foreground', strava.fetch);
    for (let i = 0; i < 8; i++) await background('https://www.strava.com/api/v3/segments/starred?page=1&per_page=2');
    expect(budget.remaining('background')).toBe(0);
    await expect(background('https://www.strava.com/api/v3/segments/1')).rejects.toBeInstanceOf(ReadBudgetExhausted);
    expect(budget.nextAvailableAt()).toBe(NOW + WINDOW);
    await foreground('https://www.strava.com/api/v3/segments/1');
    await foreground('https://www.strava.com/api/v3/segments/1');
    await expect(foreground('https://www.strava.com/api/v3/segments/1')).rejects.toThrow(/read limit/);
  });

  it('enforces the daily limit until midnight UTC and survives a reload', async () => {
    const { db, budget, strava, clock } = await setup({ budgetConfig: smallBudget });
    const background = budget.fetchFor('background', strava.fetch);
    for (const calls of [8, 8, 8, 8, 6]) {
      for (let i = 0; i < calls; i++) await background('https://www.strava.com/api/v3/segments/1');
      if (calls === 8) clock.advance(WINDOW);
    }
    // 38 calls: the day is used up for the background (reserve 2), not yet for the foreground.
    expect(budget.remaining('background')).toBe(0);
    expect(budget.remaining('foreground')).toBe(2);
    const midnight = Math.floor(clock.now() / DAY) * DAY + DAY;
    expect(budget.nextAvailableAt()).toBe(midnight);

    const reloaded = new StravaReadBudget(db, clock, smallBudget);
    await reloaded.load();
    expect(reloaded.remaining('foreground')).toBe(2);
    clock.advance(midnight - clock.now());
    expect(reloaded.remaining('background')).toBe(8);
  });

  it('follows Strava usage headers and blocks after a 429', async () => {
    const { budget, strava } = await setup({ budgetConfig: smallBudget });
    const fetch = budget.fetchFor('foreground', strava.fetch);
    strava.readUsage = '7,30';
    await fetch('https://www.strava.com/api/v3/segments/1');
    expect(budget.remaining('foreground')).toBe(3);
    strava.readUsage = null;
    strava.rateLimitNext = 1;
    expect((await fetch('https://www.strava.com/api/v3/segments/1')).status).toBe(429);
    expect(budget.remaining('foreground')).toBe(0);
    expect(budget.nextAvailableAt('foreground')).toBe(NOW + WINDOW);
  });
});

describe('SegmentSync', () => {
  it('syncs list, details and PR power, skipping non-ride segments', async () => {
    const { strava, sync } = await setup();
    strava.starred = [starred(1), starred(2), starred(3, { activity_type: 'Run' })];
    serve(strava, [1, 2]);
    await sync.update();

    expect(reads(strava)).toEqual([
      '/segments/starred?page=1&per_page=2',
      '/segments/starred?page=2&per_page=2',
      // New segments' details first, then PR power.
      '/segments/1',
      '/segments/2',
      '/activities/501?include_all_efforts=true',
      '/activities/502?include_all_efforts=true',
    ]);
    const [one] = await sync.segments();
    expect(one).toMatchObject({ id: 1, komS: 252, prElapsedS: 300, prWatts: 280, prDeviceWatts: true, prWattsForDate: '2026-06-01' });
    expect(one!.polyline).toHaveLength(2);
    expect(sync.getSnapshot()).toMatchObject({ running: false, starred: 2, complete: 2, pending: 0, done: 6, error: null });
  });

  it('only fetches what changed on the next update', async () => {
    const { strava, sync, clock } = await setup();
    strava.starred = [starred(1), starred(2)];
    serve(strava, [1, 2]);
    await sync.update();
    strava.requests.length = 0;

    await sync.update();
    expect(reads(strava)).toEqual(['/segments/starred?page=1&per_page=2', '/segments/starred?page=2&per_page=2']);

    // A new PR on segment 2: only its power is fetched.
    strava.requests.length = 0;
    strava.starred = [starred(1), starred(2, { athlete_pr_effort: { pr_activity_id: 602, pr_elapsed_time: 280, pr_date: '2026-12-01' } })];
    strava.activities.set(602, { segment_efforts: [{ elapsed_time: 280, average_watts: 300, device_watts: false, segment: { id: 2 } }] });
    await sync.update();
    expect(reads(strava).slice(2)).toEqual(['/activities/602?include_all_efforts=true']);
    expect((await sync.segments())[1]).toMatchObject({ prElapsedS: 280, prWatts: 300, prDeviceWatts: false });

    // KOMs go stale after komMaxAgeDays.
    clock.advance(15 * DAY);
    strava.requests.length = 0;
    await sync.update();
    expect(reads(strava).slice(2)).toEqual(['/segments/1', '/segments/2']);
  });

  it('keeps unstarred segments out of the list without fetching them again when starred again', async () => {
    const { strava, sync } = await setup();
    strava.starred = [starred(1), starred(2)];
    serve(strava, [1, 2]);
    await sync.update();
    strava.starred = [starred(1)];
    await sync.update();
    expect((await sync.segments()).map((s) => s.id)).toEqual([1]);
    expect(sync.getSnapshot().starred).toBe(1);

    strava.requests.length = 0;
    strava.starred = [starred(1), starred(2)];
    await sync.update();
    expect(reads(strava)).toEqual(['/segments/starred?page=1&per_page=2', '/segments/starred?page=2&per_page=2']);
  });

  it('stops at the read budget and continues after the window resets, also after a reload', async () => {
    const { db, strava, sync, clock, account, budget, ride } = await setup({ budgetConfig: smallBudget });
    strava.starred = [1, 2, 3, 4, 5].map((id) => starred(id));
    serve(strava, [1, 2, 3, 4, 5]);
    await sync.update();
    // 3 list calls + 5 of 10 per-segment calls fit into the 8 background reads.
    expect(sync.getSnapshot()).toMatchObject({ running: false, waitingUntil: NOW + WINDOW, pending: 5 });

    // A reload before the window ends: the new instance picks the work up.
    sync.dispose();
    const again = new SegmentSync(db, account, budget, strava.fetch, clock, syncConfig, () => ride.riding);
    await again.load();
    expect(again.getSnapshot().pending).toBe(5);
    await clock.advanceAsync(1000);
    await again.whenIdle();
    expect(again.getSnapshot()).toMatchObject({ waitingUntil: NOW + WINDOW, pending: 5 });

    await clock.advanceAsync(WINDOW);
    await again.whenIdle();
    expect(again.getSnapshot()).toMatchObject({ running: false, waitingUntil: null, pending: 0, complete: 5 });
  });

  it('waits for the end of a ride', async () => {
    const { strava, sync, clock, ride } = await setup({ budgetConfig: smallBudget });
    strava.starred = [1, 2, 3, 4, 5].map((id) => starred(id));
    serve(strava, [1, 2, 3, 4, 5]);
    await sync.update();
    ride.riding = true;
    await clock.advanceAsync(WINDOW + 1000);
    await sync.whenIdle();
    expect(sync.getSnapshot()).toMatchObject({ waitingForRide: true, pending: 5 });

    ride.riding = false;
    await clock.advanceAsync(syncConfig.retryWhileRidingS * 1000);
    await sync.whenIdle();
    expect(sync.getSnapshot()).toMatchObject({ waitingForRide: false, pending: 0 });
  });

  it('refuses to start during a ride', async () => {
    const { strava, sync } = await setup({ riding: true });
    strava.starred = [starred(1)];
    await sync.update();
    expect(sync.getSnapshot().error).toMatch(/outside a ride/);
    expect(reads(strava)).toEqual([]);
  });

  it('skips PR power without activity permission and gives up on missing records', async () => {
    const { strava, sync } = await setup({ scope: 'read,activity:write' });
    strava.starred = [starred(1), starred(2)];
    serve(strava, [1]);
    await sync.update();
    expect(reads(strava).slice(2)).toEqual(['/segments/1', '/segments/2']);
    expect(sync.getSnapshot()).toMatchObject({ pending: 0, complete: 2, error: null });
    expect((await sync.segments())[1]).toMatchObject({ id: 2, komS: null, polyline: null });
  });

  it('starts over when another athlete connects', async () => {
    const { db, strava, sync, account, budget, clock } = await setup();
    strava.starred = [starred(1)];
    serve(strava, [1]);
    await sync.update();
    const meta = await db.settings.get('stravaSegmentSync');
    await db.settings.put({ key: 'stravaSegmentSync', value: { ...(meta!.value as object), athleteId: 7 } });
    const fresh = new SegmentSync(db, account, budget, strava.fetch, clock, syncConfig, () => false);
    await fresh.load();
    strava.starred = [];
    await fresh.update();
    expect(await fresh.segments()).toEqual([]);
  });
});
