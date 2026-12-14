import { describe, expect, it } from 'vitest';
import { fromHex, toHex } from '../ble/transport';
import {
  decodeControlPointResponse,
  decodeFeatures,
  decodeIndoorBikeData,
  decodeSupportedPowerRange,
  encodeRequestControl,
  encodeSetIndoorBikeSimulation,
  encodeSetTargetPower,
  encodeStartOrResume,
  FtmsDecodeError,
} from './ftms';

const hex = (bytes: Uint8Array) => toHex(new DataView(bytes.buffer));

// Byte fixtures are hand-built from the FTMS v1.0 field definitions. Replace or extend
// them with real captures from the BLE log (test/fixtures/) once available.
describe('decodeIndoorBikeData', () => {
  it('decodes speed, cadence and power (typical trainer packet)', () => {
    // flags 0x0044: speed present (bit0 = 0), cadence (bit2), power (bit6)
    // speed 3250 → 32.50 km/h, cadence 180 → 90 rpm, power 250 W
    const data = decodeIndoorBikeData(fromHex('44 00 b2 0c b4 00 fa 00'));
    expect(data).toEqual({ speedKmh: 32.5, cadenceRpm: 90, powerW: 250 });
  });

  it('skips instantaneous speed when the More Data bit is set', () => {
    // flags 0x0041: more data, power
    expect(decodeIndoorBikeData(fromHex('41 00 2c 01'))).toEqual({ powerW: 300 });
  });

  it('walks all optional fields in order', () => {
    const packet = fromHex(
      [
        'ff 1f', // flags: bits 0..12 set (bit0 = More Data: no inst. speed)
        'e8 03', // avg speed 10.00
        '64 00', // cadence 50
        '60 00', // avg cadence 48
        '10 27 00', // distance 10000 m
        'fb ff', // resistance -5
        '96 00', // power 150
        '8c 00', // avg power 140
        '2a 00 00 00 00', // energy 42 kcal (+ per hour, per minute)
        '78', // heart rate 120
        '0a', // MET
        '3c 00', // elapsed 60 s
        '1e 00', // remaining 30 s
      ].join(' '),
    );
    expect(decodeIndoorBikeData(packet)).toEqual({
      averageSpeedKmh: 10,
      cadenceRpm: 50,
      averageCadenceRpm: 48,
      totalDistanceM: 10000,
      resistanceLevel: -5,
      powerW: 150,
      averagePowerW: 140,
      totalEnergyKcal: 42,
      heartRateBpm: 120,
      elapsedTimeS: 60,
      remainingTimeS: 30,
    });
  });

  it('decodes negative power as signed', () => {
    expect(decodeIndoorBikeData(fromHex('41 00 f6 ff')).powerW).toBe(-10);
  });

  it('throws on truncated packets', () => {
    expect(() => decodeIndoorBikeData(fromHex('44 00 b2 0c b4'))).toThrow(FtmsDecodeError);
  });
});

describe('control point', () => {
  it('encodes requests', () => {
    expect(hex(encodeRequestControl())).toBe('00');
    expect(hex(encodeStartOrResume())).toBe('07');
    expect(hex(encodeSetTargetPower(250))).toBe('05 fa 00');
    expect(hex(encodeSetTargetPower(1000.4))).toBe('05 e8 03');
  });

  it('encodes indoor bike simulation with spec resolutions', () => {
    const bytes = encodeSetIndoorBikeSimulation({ windSpeedMps: 0, gradePct: -2.5, crr: 0.004, cwKgPerM: 0.51 });
    // grade -250 → 0xff06, crr 40 → 0x28, cw 51 → 0x33
    expect(hex(bytes)).toBe('11 00 00 06 ff 28 33');
  });

  it('decodes responses and ignores other indications', () => {
    expect(decodeControlPointResponse(fromHex('80 05 01'))).toEqual({ requestOpCode: 0x05, result: 0x01 });
    expect(decodeControlPointResponse(fromHex('80 00 05'))).toEqual({ requestOpCode: 0x00, result: 0x05 });
    expect(decodeControlPointResponse(fromHex('05 01'))).toBeNull();
  });
});

describe('feature and power range', () => {
  it('decodes target setting features', () => {
    // target features: bit3 (power) + bit13 (simulation) = 0x2008
    const f = decodeFeatures(fromHex('02 40 00 00 08 20 00 00'));
    expect(f.powerTargetSupported).toBe(true);
    expect(f.indoorBikeSimulationSupported).toBe(true);
    expect(decodeFeatures(fromHex('00 00 00 00 00 00 00 00')).powerTargetSupported).toBe(false);
  });

  it('decodes the supported power range', () => {
    expect(decodeSupportedPowerRange(fromHex('00 00 fc 08 01 00'))).toEqual({ minW: 0, maxW: 2300, incrementW: 1 });
  });
});
