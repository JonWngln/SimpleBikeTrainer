import { describe, expect, it } from 'vitest';
import { fromHex } from '../ble/transport';
import { decodeHeartRateMeasurement } from './heartRate';

describe('decodeHeartRateMeasurement', () => {
  it('decodes 8-bit heart rate', () => {
    expect(decodeHeartRateMeasurement(fromHex('00 48'))).toEqual({ bpm: 72, rrIntervalsMs: [] });
  });

  it('decodes 16-bit heart rate with contact status', () => {
    // flags: 16-bit (0x01) | contact detected (0x02) | contact supported (0x04)
    expect(decodeHeartRateMeasurement(fromHex('07 2c 01'))).toEqual({ bpm: 300, contactDetected: true, rrIntervalsMs: [] });
  });

  it('skips energy expended and reads RR intervals', () => {
    // flags: energy (0x08) | RR (0x10); hr 150; energy 0x0010; RR 1024 → 1000 ms, 512 → 500 ms
    const m = decodeHeartRateMeasurement(fromHex('18 96 10 00 00 04 00 02'));
    expect(m).toEqual({ bpm: 150, rrIntervalsMs: [1000, 500] });
  });

  it('rejects truncated packets', () => {
    expect(() => decodeHeartRateMeasurement(fromHex('01 2c'))).toThrow();
  });
});
