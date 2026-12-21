import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeStrava } from '../../../test/fakeStrava';
import type { RideSample } from '../engine/rideEngine';
import { RideHistory } from '../recording/rideHistory';
import { SbtDatabase } from '../storage/db';
import { ManualClock } from '../time/clock';
import { StravaAccount, type StravaConfig } from './stravaAccount';
import { activityUrl, authorizeUrl, duplicateActivityId } from './stravaApi';
import { StravaUploader } from './stravaUploader';

const config: StravaConfig = { refreshMarginS: 300, pollIntervalMs: 2000, pollTimeoutMs: 10_000, routeListSize: 10, routeFetchSize: 30, routeListTtlMin: 10 };
const NOW = 1_900_000_000_000;

let counter = 0;
const dbs: SbtDatabase[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

async function setup() {
  const db = new SbtDatabase(`strava-test-${counter++}`);
  dbs.push(db);
  const strava = new FakeStrava();
  const clock = new ManualClock(NOW);
  const account = new StravaAccount(db, strava.fetch, clock, config, () => 'state-1');
  await account.load();
  return { db, strava, clock, account };
}

async function connected() {
  const ctx = await setup();
  await ctx.account.setApp('12345', 'a'.repeat(40));
  await ctx.account.beginConnect('http://localhost:5173/');
  await ctx.account.completeConnect(new URLSearchParams({ state: 'state-1', code: 'the-code', scope: 'read,activity:write' }));
  return ctx;
}

describe('Strava API helpers', () => {
  it('builds the authorize URL with the upload scope', () => {
    const url = new URL(authorizeUrl('12345', 'http://localhost:5173/', 'xyz'));
    expect(url.origin + url.pathname).toBe('https://www.strava.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: '12345',
      redirect_uri: 'http://localhost:5173/',
      response_type: 'code',
      scope: 'read,read_all,activity:read_all,activity:write',
      state: 'xyz',
    });
  });

  it('recognises duplicate uploads', () => {
    expect(duplicateActivityId('ride.fit duplicate of <a href="/activities/123456">Morning Ride</a>')).toBe(123456);
    expect(duplicateActivityId('Time information is missing')).toBeNull();
    expect(activityUrl(7)).toBe('https://www.strava.com/activities/7');
  });
});

describe('StravaAccount', () => {
  it('connects through the OAuth redirect and keeps the connection in IndexedDB', async () => {
    const { db, strava, clock } = await connected();
    const tokenRequest = strava.requests.find((r) => r.url.endsWith('/oauth/token'))!;
    expect(Object.fromEntries(tokenRequest.body as URLSearchParams)).toEqual({
      client_id: '12345',
      client_secret: 'a'.repeat(40),
      code: 'the-code',
      grant_type: 'authorization_code',
    });
    const again = new StravaAccount(db, strava.fetch, clock, config);
    await again.load();
    expect(again.getSnapshot()).toMatchObject({ configured: true, connected: true, athlete: { id: 42, name: 'Test Rider' } });
  });

  it('ignores redirects with a foreign state and rejects a missing upload permission', async () => {
    const { account } = await setup();
    await account.setApp('12345', 'a'.repeat(40));
    await account.beginConnect('http://localhost:5173/');
    expect(await account.completeConnect(new URLSearchParams({ state: 'other', code: 'c' }))).toBe(false);
    expect(await account.completeConnect(new URLSearchParams({ state: 'state-1', code: 'c', scope: 'read' }))).toBe(true);
    expect(account.getSnapshot().connected).toBe(false);
    expect(account.getSnapshot().error).toMatch(/upload your activities/);
  });

  it('validates the API application', async () => {
    const { account } = await setup();
    await expect(account.setApp('abc', 'a'.repeat(40))).rejects.toThrow(/number/);
  });

  it('refreshes an expiring token once, even for parallel callers', async () => {
    const { account, strava, clock } = await connected();
    expect(await account.accessToken()).toBe('access-1');
    clock.advance(2_000_000_000_000 - NOW - 60_000); // one minute before expiry
    strava.expiresAt += 21_600;
    const tokens = await Promise.all([account.accessToken(), account.accessToken()]);
    expect(tokens).toEqual(['access-2', 'access-2']);
    const refresh = strava.requests.filter((r) => (r.body as URLSearchParams | null)?.get?.('grant_type') === 'refresh_token');
    expect(refresh).toHaveLength(1);
    expect(refresh[0]!.body!.get('refresh_token')).toBe('refresh-1');
  });

  it('drops the connection when the refresh token is rejected', async () => {
    const { account, strava, clock } = await connected();
    clock.advance(2_000_000_000_000 - NOW);
    strava.tokenStatus = 400;
    await expect(account.accessToken()).rejects.toThrow();
    expect(account.getSnapshot().connected).toBe(false);
  });

  it('disconnects and revokes access', async () => {
    const { account, strava } = await connected();
    await account.disconnect();
    expect(account.getSnapshot()).toMatchObject({ configured: true, connected: false, athlete: null });
    expect(strava.requests.at(-1)).toMatchObject({ url: 'https://www.strava.com/oauth/deauthorize', auth: 'Bearer access-1' });
  });
});

/** Advances the clock in poll steps, letting IndexedDB writes finish, until `promise` settles. */
async function drive<T>(promise: Promise<T>, clock: ManualClock): Promise<T> {
  let settled = false;
  void promise.finally(() => (settled = true));
  for (let i = 0; i < 200 && !settled; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    await clock.advanceAsync(config.pollIntervalMs);
  }
  return promise;
}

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

describe('StravaUploader', () => {
  async function withRide() {
    const ctx = await connected();
    const history = new RideHistory(ctx.db);
    const ride = await history.add({ name: 'Virtual ride: Loop', routeName: 'Loop', startedAt: NOW, endedAt: NOW + 2000, samples: [sample(NOW + 1000)], laps: [] });
    const encode = async () => ({ name: 'ride.fit', data: new Uint8Array([1, 2, 3]) });
    const uploader = new StravaUploader(ctx.account, history, encode, ctx.strava.fetch, ctx.clock, config);
    return { ...ctx, history, ride, uploader };
  }

  it('uploads the FIT file and follows it until Strava made an activity', async () => {
    const { uploader, ride, strava, clock, history } = await withRide();
    strava.processingPolls = 2;
    const done = uploader.upload(ride.id, { name: 'Evening loop', description: 'Felt good' });
    expect(await drive(done, clock)).toMatchObject({ state: 'done', uploadId: 100, activityId: 9100, error: null });

    const post = strava.requests.find((r) => r.method === 'POST' && r.url.endsWith('/uploads'))!;
    const form = post.body as FormData;
    expect(post.auth).toBe('Bearer access-1');
    expect(form.get('data_type')).toBe('fit');
    expect(form.get('name')).toBe('Evening loop');
    expect(form.get('description')).toBe('Felt good');
    // Strava hides the map of trainer activities; the FIT file alone makes it a Virtual Ride.
    expect(form.has('trainer')).toBe(false);
    expect(form.get('external_id')).toBe(`sbt-${NOW}`);
    expect((form.get('file') as File).name).toBe('ride.fit');
    const stored = (await history.get(ride.id))!.ride;
    expect(stored.name).toBe('Evening loop');
    expect(stored.strava).toMatchObject({ state: 'done', activityId: 9100 });
  });

  it('treats a duplicate as already uploaded', async () => {
    const { uploader, ride, strava } = await withRide();
    strava.uploadError = 'ride.fit duplicate of <a href="/activities/555">Virtual ride</a>';
    expect(await uploader.upload(ride.id, { name: 'x', description: '' })).toMatchObject({ state: 'done', activityId: 555 });
  });

  it('stores errors on the ride instead of throwing', async () => {
    const { uploader, ride, strava, history } = await withRide();
    strava.uploadError = 'Time information is missing';
    expect(await uploader.upload(ride.id, { name: 'x', description: '' })).toMatchObject({ state: 'error', error: 'Time information is missing' });
    expect((await history.get(ride.id))!.ride.strava?.state).toBe('error');
  });

  it('gives up waiting after the timeout', async () => {
    const { uploader, ride, strava, clock } = await withRide();
    strava.processingPolls = 100;
    const done = uploader.upload(ride.id, { name: 'x', description: '' });
    expect(await drive(done, clock)).toMatchObject({ state: 'error', uploadId: 100 });
  });

  it('continues following an upload after a reload', async () => {
    const { uploader, ride, history, clock } = await withRide();
    await history.update(ride.id, { strava: { state: 'processing', uploadId: 100, activityId: null, error: null, updatedAt: NOW } });
    await uploader.resumePending();
    const finished = new Promise<void>((resolve) => {
      const check = () => void history.get(ride.id).then((r) => r?.ride.strava?.state === 'done' && resolve());
      history.onChange(check);
    });
    await drive(finished, clock);
    expect((await history.get(ride.id))!.ride.strava).toMatchObject({ state: 'done', activityId: 9100 });
  });
});
