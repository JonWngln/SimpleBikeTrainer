/** Bluetooth Heart Rate Service (0x180D): Heart Rate Measurement decoder. */

export const HRS = {
  service: 0x180d,
  measurement: 0x2a37,
} as const;

export interface HeartRateMeasurement {
  bpm: number;
  /** undefined if the strap doesn't report skin contact. */
  contactDetected?: boolean;
  /** RR intervals in milliseconds, if present. */
  rrIntervalsMs: number[];
}

export function decodeHeartRateMeasurement(view: DataView): HeartRateMeasurement {
  if (view.byteLength < 2) throw new Error('Heart rate packet too short');
  const flags = view.getUint8(0);
  const wide = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const energyPresent = (flags & 0x08) !== 0;
  const rrPresent = (flags & 0x10) !== 0;

  let offset = 1;
  if (wide && view.byteLength < 3) throw new Error('Heart rate packet too short');
  const bpm = wide ? view.getUint16(offset, true) : view.getUint8(offset);
  offset += wide ? 2 : 1;
  if (energyPresent) offset += 2;

  const rrIntervalsMs: number[] = [];
  if (rrPresent) {
    for (; offset + 1 < view.byteLength; offset += 2) {
      rrIntervalsMs.push(Math.round((view.getUint16(offset, true) / 1024) * 1000));
    }
  }

  const result: HeartRateMeasurement = { bpm, rrIntervalsMs };
  if (contactSupported) result.contactDetected = (flags & 0x02) !== 0;
  return result;
}
