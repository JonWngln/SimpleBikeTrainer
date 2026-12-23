import { describe, expect, it } from 'vitest';
import { FakeBleConnection, fakeConnector } from '../../../../test/fakeBle';
import { ZWIFT_CLICK } from '../../protocols/zwiftClick';
import { ManualClock } from '../../time/clock';
import type { ButtonEvent } from '../types';
import { ZwiftClick, type ZwiftClickConfig } from './zwiftClick';

const config: ZwiftClickConfig = {
  handshakeGapMs: 100,
  idleResetMs: 55_000,
  resetGraceMs: 5_000,
  reconnect: { initialDelayMs: 1000, maxDelayMs: 10_000, backoffFactor: 2 },
};

const IDLE = '23 08 ff 3f';
const PLUS_DOWN = '23 08 ff 1f'; // 0x0fff: bit 0x1000 cleared
const PLUS_AND_A_DOWN = '23 08 ef 1f';

async function connected(services: (number | string)[] | null = null) {
  const clock = new ManualClock(0);
  const link = new FakeBleConnection('Zwift Click');
  link.services = services;
  const click = new ZwiftClick(fakeConnector(link), clock, config);
  const events: ButtonEvent[] = [];
  click.onButton((e) => events.push(e));
  const connecting = click.connect();
  await clock.advanceAsync(300);
  await connecting;
  return { clock, link, click, events };
}

const edges = (events: ButtonEvent[]) => events.map((e) => `${e.button}${e.pressed ? '↓' : '↑'}`);

describe('ZwiftClick', () => {
  it('subscribes and sends the handshake', async () => {
    const { link, click } = await connected();
    expect(click.state).toBe('connected');
    expect(link.isSubscribed(ZWIFT_CLICK.async)).toBe(true);
    expect(link.isSubscribed(ZWIFT_CLICK.syncTx)).toBe(true);
    expect(link.writesTo(ZWIFT_CLICK.syncRx)).toEqual(['52 69 64 65 4f 6e 02 03', '00 08 00', '00 08 10']);
  });

  it('turns key-pad frames into press and release edges', async () => {
    const { link, events } = await connected();
    link.notify(ZWIFT_CLICK.async, IDLE);
    link.notify(ZWIFT_CLICK.async, PLUS_DOWN);
    link.notify(ZWIFT_CLICK.async, PLUS_DOWN); // repeated frame: no new edge
    link.notify(ZWIFT_CLICK.async, PLUS_AND_A_DOWN);
    link.notify(ZWIFT_CLICK.async, '19 08 64'); // status frame: ignored
    link.notify(ZWIFT_CLICK.async, IDLE);
    expect(edges(events)).toEqual(['plus↓', 'a↓', 'a↑', 'plus↑']);
  });

  it('acknowledges the left pod challenge without solving it', async () => {
    const { link } = await connected();
    link.notify(ZWIFT_CLICK.async, 'ff 03 01 02 03 04');
    await Promise.resolve();
    expect(link.writesTo(ZWIFT_CLICK.syncRx).at(-1)).toBe('ff 04 00');
  });

  it('resets the pod although battery status keeps arriving (captured 2026-12-22)', async () => {
    const { clock, link } = await connected();
    link.notify(ZWIFT_CLICK.async, IDLE);
    for (let i = 0; i < 12; i++) {
      await clock.advanceAsync(5_000);
      link.notify(ZWIFT_CLICK.async, '19 10 64');
      link.notify(ZWIFT_CLICK.async, '2a 08 02 12 16 22 14 42 61 74 74 2e 20 56 6f 6c 74 2e 20 32 38 36 33 20 6d 56 00');
    }
    expect(link.writesTo(ZWIFT_CLICK.syncRx).filter((hex) => hex === '18')).toHaveLength(1);
  });

  it('reconnects when the pod ignores the reset, and the buttons work again', async () => {
    const { clock, link, click, events } = await connected();
    await clock.advanceAsync(55_000);
    expect(click.state).toBe('connected');
    await clock.advanceAsync(5_000);
    expect(click.state).toBe('connecting');
    await clock.advanceAsync(1_300);
    expect(click.state).toBe('connected');
    link.notify(ZWIFT_CLICK.async, PLUS_DOWN);
    expect(edges(events)).toEqual(['plus↓']);
  });

  it('leaves the pod alone and suggests Reconnect when a dropped link could not be restored', async () => {
    const { clock, link, click } = await connected();
    link.canRediscover = false;
    await clock.advanceAsync(120_000);
    expect(click.state).toBe('connected');
    expect(link.writesTo(ZWIFT_CLICK.syncRx)).not.toContain('18');
    expect(click.needsReselect).toBe(true);
    link.notify(ZWIFT_CLICK.async, PLUS_DOWN);
    expect(click.needsReselect).toBe(false);
    expect(click.lastError).toBeNull();

    await clock.advanceAsync(55_000);
    const reselecting = click.reselect();
    await clock.advanceAsync(300);
    await reselecting;
    expect(click.state).toBe('connected');
    expect(click.needsReselect).toBe(false);
  });

  it('does not drop the new link when the pod restarts by itself after the reset', async () => {
    const { clock, link, click } = await connected();
    await clock.advanceAsync(55_000);
    link.dropLink();
    await clock.advanceAsync(1_300);
    expect(click.state).toBe('connected');
    await clock.advanceAsync(10_000);
    expect(click.state).toBe('connected');
    expect(link.writesTo(ZWIFT_CLICK.syncRx).filter((hex) => hex.startsWith('52 69'))).toHaveLength(2);
  });

  it('stays disconnected when the rider disconnects after the reset', async () => {
    const { clock, click } = await connected();
    await clock.advanceAsync(55_000);
    await click.disconnect();
    await clock.advanceAsync(30_000);
    expect(click.state).toBe('disconnected');
  });

  it('resets the pod after a time without buttons, but not while button frames arrive', async () => {
    const { clock, link } = await connected();
    await clock.advanceAsync(50_000);
    link.notify(ZWIFT_CLICK.async, IDLE);
    await clock.advanceAsync(50_000);
    expect(link.writesTo(ZWIFT_CLICK.syncRx)).not.toContain('18');
    await clock.advanceAsync(6_000);
    expect(link.writesTo(ZWIFT_CLICK.syncRx).at(-1)).toBe('18');
  });

  it('uses the 16-bit Zwift service 0xFC82 when the pod offers it (captured 2026-12-19)', async () => {
    const { link, click } = await connected([0x180f, 0xfc82, 0x180a]);
    expect(click.state).toBe('connected');
    expect([...link.servicesUsed]).toEqual(['0xfc82']);
  });

  it('falls back to the 128-bit Zwift service', async () => {
    const legacy = '00000001-19ca-4651-86e5-fa29dcdd09d1';
    const { link, click } = await connected([legacy]);
    expect(click.state).toBe('connected');
    expect([...link.servicesUsed]).toEqual([legacy]);
  });

  it('reports a device without any Zwift service', async () => {
    const { click } = await connected([0x180f]);
    expect(click.state).toBe('disconnected');
    expect(click.lastError).toContain('offers none of the Zwift services');
  });

  it('shows a missing service as an error and forgets the chosen pod', async () => {
    const clock = new ManualClock(0);
    const link = new FakeBleConnection('Zwift Click');
    link.subscribeError = new DOMException('No Services matching UUID found in Device.', 'NotFoundError');
    const click = new ZwiftClick(fakeConnector(link), clock, config);
    await click.connect();
    expect(click.state).toBe('disconnected');
    expect(click.lastError).toContain('No Services matching UUID');
    expect(link.forgotten).toBe(true);
  });

  it('releases held buttons when the link drops and reconnects', async () => {
    const { clock, link, click, events } = await connected();
    link.notify(ZWIFT_CLICK.async, PLUS_DOWN);
    link.dropLink();
    expect(edges(events)).toEqual(['plus↓', 'plus↑']);
    expect(click.state).toBe('connecting');
    await clock.advanceAsync(1_300);
    expect(click.state).toBe('connected');
    expect(link.writesTo(ZWIFT_CLICK.syncRx).filter((hex) => hex.startsWith('52 69'))).toHaveLength(2);
  });
});
