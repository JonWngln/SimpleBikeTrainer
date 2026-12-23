/**
 * Zwift Click v2 (SPEC §5.3). Reverse-engineered protocol, no official spec.
 *
 * Protocol facts (handshake sequence, frame types, button bit masks, pod reset) follow
 * thomaschampagne/zwiftboard, MIT License, Copyright (c) 2026 Thomas Champagne.
 * This is an independent TypeScript implementation of those facts.
 *
 * Only the right pod's buttons are used. The left pod is server-locked by Zwift and we do
 * not implement its unlock; we only connect through it (it is the BLE endpoint).
 */
import type { ControllerButton } from '../devices/types';

const BASE = '-19ca-4651-86e5-fa29dcdd09d1';

export const ZWIFT_CLICK = {
  /**
   * The Zwift service, tried in this order. The author's Click v2 (left pod) offers 0xFC82
   * (captured 2026-12-19); zwiftboard documents the 128-bit one. Both carry the same
   * characteristics below.
   */
  services: [0xfc82, `00000001${BASE}`] as const,
  /** Notify: button and status frames. */
  async: `00000002${BASE}`,
  /** Write: handshake, challenge reply, pod reset. */
  syncRx: `00000003${BASE}`,
  /** Indicate: handshake reply ("RideOn" echo). */
  syncTx: `00000004${BASE}`,
  manufacturerId: 0x094a,
  namePrefix: 'Zwift',
  /**
   * Not used by the protocol. Requested only so the BLE log can list them when the Zwift
   * service is missing: Device Information and Battery.
   */
  diagnosticServices: [0x180a, 0x180f],
} as const;

export const FrameType = {
  keyPad: 0x23,
  /** 0xff frames carry a sub-type in byte 1. */
  extended: 0xff,
} as const;

/** Sub-types of 0xff frames. */
const EXTENDED_CHALLENGE = 0x03;

/** Bit masks in field 1 of a 0x23 frame. A cleared bit means pressed. Right pod only. */
export const BUTTON_MASKS: Record<ControllerButton, number> = {
  a: 0x0010,
  b: 0x0020,
  y: 0x0040,
  z: 0x0080,
  plus: 0x1000,
};

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

/** Written to SyncRX in order, ~100 ms apart, after subscribing. */
export const HANDSHAKE: readonly Uint8Array[] = [
  new Uint8Array([...ascii('RideOn'), 0x02, 0x03]),
  new Uint8Array([0x00, 0x08, 0x00]),
  new Uint8Array([0x00, 0x08, 0x10]),
];

/** Answer to the left pod's unlock challenge without solving it; the right pod works regardless. */
export const CHALLENGE_ACK = new Uint8Array([0xff, 0x04, 0x00]);

/** Makes the pod restart, before it falls asleep ~65 s after the last button. */
export const POD_RESET = new Uint8Array([0x18]);

export type ClickFrame =
  | { kind: 'buttons'; pressed: Set<ControllerButton> }
  | { kind: 'challenge' }
  | { kind: 'other'; type: number };

export function isRideOnEcho(view: DataView): boolean {
  const expected = ascii('RideOn');
  if (view.byteLength < expected.length) return false;
  return expected.every((code, i) => view.getUint8(i) === code);
}

/** Decodes an Async frame. Malformed key-pad frames are reported as 'other'. */
export function decodeClickFrame(view: DataView): ClickFrame {
  if (view.byteLength === 0) return { kind: 'other', type: -1 };
  const type = view.getUint8(0);
  if (type === FrameType.extended && view.byteLength > 1 && view.getUint8(1) === EXTENDED_CHALLENGE) {
    return { kind: 'challenge' };
  }
  if (type !== FrameType.keyPad) return { kind: 'other', type };
  const bitmap = protobufVarintField(new Uint8Array(view.buffer, view.byteOffset + 1, view.byteLength - 1), 1);
  if (bitmap === null) return { kind: 'other', type };
  return { kind: 'buttons', pressed: pressedButtons(bitmap) };
}

export function pressedButtons(bitmap: number): Set<ControllerButton> {
  const pressed = new Set<ControllerButton>();
  for (const [button, mask] of Object.entries(BUTTON_MASKS) as [ControllerButton, number][]) {
    if ((bitmap & mask) === 0) pressed.add(button);
  }
  return pressed;
}

/** Value of the first varint field `field` in a protobuf message, or null if absent/malformed. */
export function protobufVarintField(bytes: Uint8Array, field: number): number | null {
  let offset = 0;
  const varint = (): number | null => {
    let result = 0;
    let shift = 0;
    while (offset < bytes.length) {
      const byte = bytes[offset++]!;
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
      if (shift > 49) return null;
    }
    return null;
  };
  while (offset < bytes.length) {
    const tag = varint();
    if (tag === null) return null;
    const number = Math.floor(tag / 8);
    const wireType = tag % 8;
    if (wireType === 0) {
      const value = varint();
      if (value === null) return null;
      if (number === field) return value;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 2) {
      const length = varint();
      if (length === null) return null;
      offset += length;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      return null;
    }
  }
  return null;
}
