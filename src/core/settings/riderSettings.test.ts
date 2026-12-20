import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { SbtDatabase } from '../storage/db';
import { RiderSettingsStore, sanitizeRiderSettings, type RiderSettings, type RiderSettingsLimits } from './riderSettings';

const defaults: RiderSettings = {
  riderMassKg: 75,
  bikeMassKg: 8,
  heightCm: 180,
  ftpW: 250,
  drivetrainId: 'a',
  shiftingMode: 'virtual',
  manualDifficultyPct: 100,
  autoPause: true,
  profileView: 'ahead',
};
const limits: RiderSettingsLimits = {
  riderMassKg: [30, 200],
  bikeMassKg: [3, 30],
  heightCm: [120, 220],
  ftpW: [50, 600],
  manualDifficultyPct: [0, 150],
};
const ids = ['a', 'b'];

let counter = 0;
const dbs: SbtDatabase[] = [];
function database() {
  const db = new SbtDatabase(`settings-test-${counter++}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

describe('sanitizeRiderSettings', () => {
  it('clamps numbers, replaces garbage and unknown drivetrains', () => {
    expect(
      sanitizeRiderSettings(
        {
          riderMassKg: 500,
          bikeMassKg: Number.NaN,
          heightCm: 250,
          ftpW: 300,
          drivetrainId: 'zzz',
          shiftingMode: 'bogus' as never,
          manualDifficultyPct: 400,
          autoPause: 'yes' as never,
          profileView: 'sideways' as never,
        },
        defaults,
        limits,
        ids,
      ),
    ).toEqual({ riderMassKg: 200, bikeMassKg: 8, heightCm: 220, ftpW: 300, drivetrainId: 'a', shiftingMode: 'virtual', manualDifficultyPct: 150, autoPause: true, profileView: 'ahead' });
  });

  it('keeps a valid shifting mode and fills in manual-shifting fields missing from older settings', () => {
    const old = { riderMassKg: 80, bikeMassKg: 8, heightCm: 175, ftpW: 250, drivetrainId: 'a' };
    expect(sanitizeRiderSettings(old, defaults, limits, ids)).toMatchObject({ shiftingMode: 'virtual', manualDifficultyPct: 100 });
    expect(sanitizeRiderSettings({ ...old, shiftingMode: 'manual', manualDifficultyPct: 50 }, defaults, limits, ids)).toMatchObject({
      shiftingMode: 'manual',
      manualDifficultyPct: 50,
    });
  });

  it('keeps auto-pause off and turns it on for settings saved before it existed', () => {
    const old = { riderMassKg: 80, bikeMassKg: 8, heightCm: 175, ftpW: 250, drivetrainId: 'a' };
    expect(sanitizeRiderSettings(old, defaults, limits, ids).autoPause).toBe(true);
    expect(sanitizeRiderSettings({ ...old, autoPause: false }, defaults, limits, ids).autoPause).toBe(false);
  });

  it('keeps the profile view and starts with the ahead view for settings saved before it existed', () => {
    const old = { riderMassKg: 80, bikeMassKg: 8, heightCm: 175, ftpW: 250, drivetrainId: 'a' };
    expect(sanitizeRiderSettings(old, defaults, limits, ids).profileView).toBe('ahead');
    expect(sanitizeRiderSettings({ ...old, profileView: 'route' }, defaults, limits, ids).profileView).toBe('route');
  });

  it('fills in a missing height from settings saved before it existed', () => {
    expect(sanitizeRiderSettings({ riderMassKg: 80, bikeMassKg: 8, ftpW: 250, drivetrainId: 'a' }, defaults, limits, ids).heightCm).toBe(180);
  });
});

describe('RiderSettingsStore', () => {
  it('persists updates across instances', async () => {
    const db = database();
    const store = new RiderSettingsStore(db, defaults, limits, ids);
    let calls = 0;
    store.subscribe(() => calls++);
    await store.update({ riderMassKg: 82, drivetrainId: 'b' });
    expect(store.totalMassKg).toBe(90);
    expect(calls).toBe(1);

    const reloaded = new RiderSettingsStore(db, defaults, limits, ids);
    expect(reloaded.getSnapshot()).toEqual(defaults);
    await reloaded.load();
    expect(reloaded.getSnapshot()).toEqual({ ...defaults, riderMassKg: 82, drivetrainId: 'b' });
  });

  it('keeps the defaults when nothing is stored', async () => {
    const store = new RiderSettingsStore(database(), defaults, limits, ids);
    await store.load();
    expect(store.getSnapshot()).toEqual(defaults);
  });
});
