import { beforeEach, describe, expect, it } from 'vitest';
import { FakeBleConnection, fakeConnector } from '../../../../test/fakeBle';
import { FTMS } from '../../protocols/ftms';
import { flushPromises, ManualClock } from '../../time/clock';
import type { TrainerData } from '../types';
import { FtmsTrainer, type FtmsTrainerConfig } from './ftmsTrainer';

const config: FtmsTrainerConfig = {
  controlPointTimeoutMs: 3000,
  reconnect: { initialDelayMs: 1000, maxDelayMs: 8000, backoffFactor: 2 },
  freeRideSimulation: { windSpeedMps: 0, gradePct: 0, crr: 0.004, cwKgPerM: 0.51 },
};

const CP = '0x2ad9';
const erg = (watts: number) => ({ kind: 'erg', watts }) as const;
const FREE_RIDE = '11 00 00 00 00 28 33';

/** Answers every control point write with success, unless overridden per op code. */
function autoRespond(conn: FakeBleConnection, results: Record<string, string> = {}) {
  conn.respond = (characteristic, hex) => {
    if (characteristic !== CP) return null;
    const op = hex.slice(0, 2);
    return { on: FTMS.controlPoint, hex: `80 ${op} ${results[op] ?? '01'}` };
  };
}

describe('FtmsTrainer', () => {
  let clock: ManualClock;
  let conn: FakeBleConnection;
  let trainer: FtmsTrainer;
  let data: TrainerData[];

  beforeEach(() => {
    clock = new ManualClock(1000);
    conn = new FakeBleConnection('Direto XR');
    conn.reads.set('0x2ad8', '00 00 fc 08 01 00'); // 0..2300 W
    autoRespond(conn);
    trainer = new FtmsTrainer(fakeConnector(conn), clock, config);
    data = [];
    trainer.onData((d) => data.push(d));
  });

  it('connects: subscribes, requests control, starts and releases ERG (free ride)', async () => {
    await trainer.connect();
    expect(trainer.state).toBe('connected');
    expect(trainer.name).toBe('Direto XR');
    expect(conn.isSubscribed(FTMS.indoorBikeData)).toBe(true);
    expect(conn.writesTo(FTMS.controlPoint)).toEqual(['00', '07', FREE_RIDE]);
  });

  it('emits power and cadence from indoor bike data, keeping values across split packets', async () => {
    await trainer.connect();
    conn.notify(FTMS.indoorBikeData, '44 00 b2 0c b4 00 fa 00'); // 90 rpm, 250 W
    conn.notify(FTMS.indoorBikeData, '41 00 04 01'); // power only: 260 W
    expect(data).toEqual([
      { timestamp: 1000, powerW: 250, cadenceRpm: 90 },
      { timestamp: 1000, powerW: 260, cadenceRpm: 90 },
    ]);
  });

  it('sets the ERG target, clamped to the supported range, and skips duplicates', async () => {
    await trainer.connect();
    await trainer.setResistance(erg(200));
    await trainer.setResistance(erg(200));
    await trainer.setResistance(erg(5000));
    await trainer.setResistance({ kind: 'released' });
    expect(conn.writesTo(FTMS.controlPoint).slice(3)).toEqual(['05 c8 00', '05 fc 08', FREE_RIDE]);
  });

  it('sends a simulation command for manual shifting and re-applies it after a reconnect', async () => {
    await trainer.connect();
    const simulation = { windSpeedMps: 0, gradePct: 4.2, crr: 0.004, cwKgPerM: 0.2 };
    await trainer.setResistance({ kind: 'simulation', simulation });
    await trainer.setResistance({ kind: 'simulation', simulation: { ...simulation } });
    expect(conn.writesTo(FTMS.controlPoint).slice(3)).toEqual(['11 00 00 a4 01 28 14']);

    conn.dropLink();
    await clock.advanceAsync(1000);
    expect(trainer.state).toBe('connected');
    expect(conn.writesTo(FTMS.controlPoint).slice(-3)).toEqual(['00', '07', '11 00 00 a4 01 28 14']);
  });

  it('coalesces rapid target changes to the latest value', async () => {
    await trainer.connect();
    const calls = [trainer.setResistance(erg(200)), trainer.setResistance(erg(205)), trainer.setResistance(erg(210))];
    await Promise.all(calls);
    const sent = conn.writesTo(FTMS.controlPoint).slice(3);
    expect(sent.at(-1)).toBe('05 d2 00');
    expect(sent.length).toBeLessThanOrEqual(2);
  });

  it('remembers a target set before connecting', async () => {
    await trainer.setResistance(erg(180));
    await trainer.connect();
    expect(conn.writesTo(FTMS.controlPoint)).toEqual(['00', '07', '05 b4 00']);
  });

  it('fails to connect when the trainer refuses control', async () => {
    autoRespond(conn, { '00': '05' });
    await trainer.connect();
    expect(trainer.state).toBe('disconnected');
    expect(trainer.lastError).toMatch(/refused control.*controlNotPermitted/);
  });

  it('tolerates trainers that do not support start/resume', async () => {
    autoRespond(conn, { '07': '02' });
    await trainer.connect();
    expect(trainer.state).toBe('connected');
  });

  it('reports a rejected target', async () => {
    autoRespond(conn, { '05': '03' });
    await trainer.connect();
    await trainer.setResistance(erg(200));
    expect(trainer.lastError).toMatch(/invalidParameter/);
  });

  it('times out when the trainer never answers', async () => {
    conn.respond = () => null;
    const connecting = trainer.connect();
    await flushPromises();
    clock.advance(3000);
    await connecting;
    expect(trainer.state).toBe('disconnected');
    expect(trainer.lastError).toMatch(/No response/);
  });

  it('reconnects after link loss with backoff and re-applies the ERG target', async () => {
    await trainer.connect();
    await trainer.setResistance(erg(220));
    const states: string[] = [];
    trainer.onStateChange((s) => states.push(s));

    conn.failConnects = 1;
    conn.dropLink();
    expect(trainer.state).toBe('connecting');

    await clock.advanceAsync(1000); // first attempt fails
    expect(trainer.state).toBe('connecting');
    expect(trainer.lastError).toMatch(/Reconnecting/);

    await clock.advanceAsync(1999);
    expect(trainer.state).toBe('connecting'); // backoff doubled to 2 s
    await clock.advanceAsync(1);
    expect(trainer.state).toBe('connected');
    expect(trainer.lastError).toBeNull();
    expect(states).toEqual(['connecting', 'connected']);

    const writes = conn.writesTo(FTMS.controlPoint);
    expect(writes.slice(-3)).toEqual(['00', '07', '05 dc 00']);
  });

  it('does not reconnect after a user disconnect, and reuses the device on the next connect', async () => {
    const connector = fakeConnector(conn);
    trainer = new FtmsTrainer(connector, clock, config);
    await trainer.connect();
    await trainer.disconnect();
    expect(trainer.state).toBe('disconnected');
    await clock.advanceAsync(20_000);
    expect(trainer.state).toBe('disconnected');

    await trainer.connect();
    expect(trainer.state).toBe('connected');
    expect(connector.calls).toBe(1);
  });

  describe('choosing a lost trainer again', () => {
    async function lost(...chooseNext: (FakeBleConnection | Error)[]) {
      const connector = fakeConnector(conn);
      connector.chooseNext = chooseNext;
      trainer = new FtmsTrainer(connector, clock, config);
      await trainer.connect();
      await trainer.setResistance(erg(220));
      conn.failConnects = Number.POSITIVE_INFINITY;
      conn.dropLink();
      expect(trainer.reconnecting).toBe(true);
      expect(trainer.needsReselect).toBe(false); // give the first attempt a chance
      await clock.advanceAsync(1000);
      expect(trainer.needsReselect).toBe(true);
    }

    it('connects the chosen device and re-applies the target', async () => {
      const chosen = new FakeBleConnection('Avanti');
      autoRespond(chosen);
      await lost(chosen);
      await trainer.reselect();
      expect(trainer.state).toBe('connected');
      expect(trainer.name).toBe('Avanti');
      expect(trainer.needsReselect).toBe(false);
      expect(trainer.lastError).toBeNull();
      expect(chosen.writesTo(FTMS.controlPoint).at(-1)).toBe('05 dc 00');

      conn.dropLink(); // the old link no longer matters
      expect(trainer.state).toBe('connected');
      chosen.dropLink();
      await clock.advanceAsync(1000);
      expect(trainer.state).toBe('connected');
    });

    it('keeps trying the old device when the chooser is closed', async () => {
      await lost(new DOMException('cancelled', 'NotFoundError'));
      await trainer.reselect();
      expect(trainer.state).toBe('connecting');
      expect(trainer.needsReselect).toBe(true);
      conn.failConnects = 0;
      await clock.advanceAsync(8000);
      expect(trainer.state).toBe('connected');
    });

    it('stays disconnected when the rider cancels', async () => {
      await lost();
      await trainer.disconnect();
      await trainer.reselect();
      await clock.advanceAsync(20_000);
      expect(trainer.state).toBe('disconnected');
    });
  });

  it('treats a cancelled device chooser as a silent no-op', async () => {
    const cancelled = Object.assign(
      async () => {
        throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');
      },
      {},
    );
    trainer = new FtmsTrainer(cancelled, clock, config);
    await trainer.connect();
    expect(trainer.state).toBe('disconnected');
    expect(trainer.lastError).toBeNull();
  });
});
