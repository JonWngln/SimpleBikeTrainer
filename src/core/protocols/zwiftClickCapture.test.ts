import { describe, expect, it } from 'vitest';
import capture from '../../../test/fixtures/zwift-click-v2-left-pod.json';
import { fromHex } from '../ble/transport';
import { decodeClickFrame, isRideOnEcho, protobufVarintField } from './zwiftClick';

// Real capture from the author's Zwift Click v2 via the left pod (2026-12-19), see the fixture's comment.
interface Entry {
  dir: 'rx' | 'tx' | 'info';
  characteristic: string;
  hex: string;
}

const ASYNC = '00000002-19ca-4651-86e5-fa29dcdd09d1';
const SYNC_TX = '00000004-19ca-4651-86e5-fa29dcdd09d1';
const entries = capture.entries as Entry[];
const rx = (characteristic: string) => entries.filter((e) => e.dir === 'rx' && e.characteristic === characteristic);
const keyPadFrames = rx(ASYNC).filter((e) => e.hex.startsWith('23'));

describe('Zwift Click v2 capture', () => {
  it('echoes the RideOn handshake', () => {
    expect(isRideOnEcho(fromHex(rx(SYNC_TX)[0]!.hex))).toBe(true);
  });

  it('decodes the right pod buttons in the order they were pressed', () => {
    const presses = keyPadFrames
      .map((e) => decodeClickFrame(fromHex(e.hex)))
      .flatMap((frame) => (frame.kind === 'buttons' ? [[...frame.pressed]] : []))
      .filter((pressed) => pressed.length > 0);
    expect(presses).toEqual([['plus'], ['b'], ['z'], ['y'], ['a']]);
  });

  it('reports nothing for idle frames (32-bit bitmap, all set) or left pod buttons', () => {
    const bitmaps = keyPadFrames.map((e) => {
      const bytes = fromHex(e.hex);
      return protobufVarintField(new Uint8Array(bytes.buffer, 1), 1)!;
    });
    expect(bitmaps[0]).toBe(0xffffffff);
    const cleared = bitmaps.map((b) => 0xffffffff - b).filter((b) => b !== 0);
    // Right pod: + B Z Y A. Left pod: 0x08 0x02 0x01 0x04 0x100.
    expect(cleared).toEqual([0x1000, 0x20, 0x80, 0x40, 0x10, 0x08, 0x02, 0x01, 0x04, 0x100]);
  });

  it('recognises the left pod challenge', () => {
    const challenges = rx(ASYNC).filter((e) => decodeClickFrame(fromHex(e.hex)).kind === 'challenge');
    expect(challenges).toHaveLength(2);
  });
});
