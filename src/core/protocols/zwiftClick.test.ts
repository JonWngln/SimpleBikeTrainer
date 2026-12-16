import { describe, expect, it } from 'vitest';
import { fromHex, toHex } from '../ble/transport';
import { decodeClickFrame, HANDSHAKE, isRideOnEcho, pressedButtons, protobufVarintField } from './zwiftClick';

/** 0x23 frame with field 1 = bitmap (varint). */
function keyPad(bitmap: number): string {
  const bytes = [0x23, 0x08];
  let v = bitmap;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  bytes.push(v);
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

const IDLE = 0x1fff; // every known bit set: nothing pressed

describe('Zwift Click protocol', () => {
  it('starts the handshake with plaintext RideOn', () => {
    expect(toHex(new DataView(HANDSHAKE[0]!.buffer))).toBe('52 69 64 65 4f 6e 02 03');
    expect(HANDSHAKE.map((frame) => toHex(new DataView(frame.buffer)))).toEqual(['52 69 64 65 4f 6e 02 03', '00 08 00', '00 08 10']);
  });

  it('recognizes the RideOn echo', () => {
    expect(isRideOnEcho(fromHex('52 69 64 65 4f 6e 01 03'))).toBe(true);
    expect(isRideOnEcho(fromHex('52 69 64'))).toBe(false);
  });

  it('decodes an idle key-pad frame as nothing pressed', () => {
    expect(decodeClickFrame(fromHex(keyPad(IDLE)))).toEqual({ kind: 'buttons', pressed: new Set() });
  });

  it('treats cleared bits as pressed (right pod only)', () => {
    const frame = decodeClickFrame(fromHex(keyPad(IDLE & ~0x1000 & ~0x0010 & ~0x0001)));
    expect(frame).toEqual({ kind: 'buttons', pressed: new Set(['plus', 'a']) });
    expect(pressedButtons(IDLE & ~0x20 & ~0x40 & ~0x80)).toEqual(new Set(['b', 'y', 'z']));
  });

  it('skips other protobuf fields before field 1', () => {
    // field 2 (length-delimited, 2 bytes), then field 1 = 0x1fef (A pressed)
    const frame = decodeClickFrame(fromHex('23 12 02 aa bb 08 ef 3f'));
    expect(frame).toEqual({ kind: 'buttons', pressed: new Set(['a']) });
  });

  it('classifies challenges and status frames', () => {
    expect(decodeClickFrame(fromHex('ff 03 01 02 03'))).toEqual({ kind: 'challenge' });
    expect(decodeClickFrame(fromHex('ff 05 64'))).toEqual({ kind: 'other', type: 0xff });
    expect(decodeClickFrame(fromHex('19 08 64'))).toEqual({ kind: 'other', type: 0x19 });
    expect(decodeClickFrame(fromHex('23'))).toEqual({ kind: 'other', type: 0x23 });
    expect(decodeClickFrame(fromHex('23 08'))).toEqual({ kind: 'other', type: 0x23 });
  });

  it('parses multi-byte varints and rejects truncated ones', () => {
    expect(protobufVarintField(new Uint8Array([0x08, 0xac, 0x02]), 1)).toBe(300);
    expect(protobufVarintField(new Uint8Array([0x08, 0xac]), 1)).toBeNull();
    expect(protobufVarintField(new Uint8Array([0x10, 0x01]), 1)).toBeNull();
  });
});
