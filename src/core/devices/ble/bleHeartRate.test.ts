import { describe, expect, it } from 'vitest';
import { FakeBleConnection, fakeConnector } from '../../../../test/fakeBle';
import { HRS } from '../../protocols/heartRate';
import { ManualClock } from '../../time/clock';
import type { HeartRateData } from '../types';
import { BleHeartRate } from './bleHeartRate';

describe('BleHeartRate', () => {
  it('emits heart rate and ignores no-contact readings', async () => {
    const clock = new ManualClock(5);
    const conn = new FakeBleConnection('HRM-Pro');
    const hr = new BleHeartRate(fakeConnector(conn), clock, { initialDelayMs: 1000, maxDelayMs: 1000, backoffFactor: 1 });
    const data: HeartRateData[] = [];
    hr.onData((d) => data.push(d));

    await hr.connect();
    expect(hr.state).toBe('connected');
    conn.notify(HRS.measurement, '00 8c'); // 140
    conn.notify(HRS.measurement, '04 00'); // contact supported, not detected, 0 bpm
    conn.notify(HRS.measurement, '06 8e'); // contact detected, 142

    expect(data).toEqual([
      { timestamp: 5, bpm: 140 },
      { timestamp: 5, bpm: 142 },
    ]);
  });

  it('asks for a device again when the first connect fails', async () => {
    const conn = new FakeBleConnection();
    conn.failConnects = 1; // e.g. still held by the page before a reload
    const connector = fakeConnector(conn);
    const hr = new BleHeartRate(connector, new ManualClock(), { initialDelayMs: 1000, maxDelayMs: 1000, backoffFactor: 1 });
    await hr.connect();
    expect(hr.state).toBe('disconnected');
    expect(hr.lastError).toBe('connect failed');
    await hr.connect();
    expect(hr.state).toBe('connected');
    expect(connector.calls).toBe(2);
  });

  it('resubscribes after reconnect', async () => {
    const clock = new ManualClock();
    const conn = new FakeBleConnection();
    const hr = new BleHeartRate(fakeConnector(conn), clock, { initialDelayMs: 500, maxDelayMs: 500, backoffFactor: 1 });
    await hr.connect();
    conn.dropLink();
    expect(conn.isSubscribed(HRS.measurement)).toBe(false);
    await clock.advanceAsync(500);
    expect(hr.state).toBe('connected');
    expect(conn.isSubscribed(HRS.measurement)).toBe(true);
  });
});
