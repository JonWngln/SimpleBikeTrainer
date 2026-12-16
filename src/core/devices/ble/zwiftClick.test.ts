import { describe, expect, it } from 'vitest';
import { FakeBleConnection, fakeConnector } from '../../../../test/fakeBle';
import { ZWIFT_CLICK } from '../../protocols/zwiftClick';
import { ManualClock } from '../../time/clock';
import type { ButtonEvent } from '../types';
import { ZwiftClick, type ZwiftClickConfig } from './zwiftClick';

const config: ZwiftClickConfig = {
  handshakeGapMs: 100,
  idleResetMs: 55_000,
  reconnect: { initialDelayMs: 1000, maxDelayMs: 10_000, backoffFactor: 2 },
};

const IDLE = '23 08 ff 3f';
const PLUS_DOWN = '23 08 ff 1f'; // 0x0fff: bit 0x1000 cleared
const PLUS_AND_A_DOWN = '23 08 ef 1f';

async function connected() {
  const clock = new ManualClock(0);
  const link = new FakeBleConnection('Zwift Click');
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

  it('resets the pod after a long silence, but not while frames arrive', async () => {
    const { clock, link } = await connected();
    await clock.advanceAsync(50_000);
    link.notify(ZWIFT_CLICK.async, IDLE);
    await clock.advanceAsync(50_000);
    expect(link.writesTo(ZWIFT_CLICK.syncRx)).not.toContain('18');
    await clock.advanceAsync(6_000);
    expect(link.writesTo(ZWIFT_CLICK.syncRx).at(-1)).toBe('18');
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
