import { describe, expect, it } from 'vitest';
import capture from '../../../test/fixtures/direto-xr-erg-session.json';
import { fromHex } from '../ble/transport';
import { decodeControlPointResponse, decodeIndoorBikeData, decodeSupportedPowerRange, OpCode, ResultCode } from './ftms';
import { decodeHeartRateMeasurement } from './heartRate';

// Real capture from the author's Elite Direto XR and HR strap (2026-12-14): connect, free ride, then watt lock.
interface Entry {
  t: number;
  device: string;
  dir: 'rx' | 'tx';
  characteristic: string;
  hex: string;
}

const entries = capture.entries as Entry[];
const of = (characteristic: string, dir: Entry['dir'] = 'rx') =>
  entries.filter((e) => e.characteristic === characteristic && e.dir === dir);

describe('Direto XR capture', () => {
  it('reports a 0–4000 W power range in 1 W steps', () => {
    expect(decodeSupportedPowerRange(fromHex(of('0x2ad8')[0]!.hex))).toEqual({ minW: 0, maxW: 4000, incrementW: 1 });
  });

  it('accepts every control point request', () => {
    const requests = of('0x2ad9', 'tx').map((e) => fromHex(e.hex).getUint8(0));
    const responses = of('0x2ad9').map((e) => decodeControlPointResponse(fromHex(e.hex)));
    expect(requests.slice(0, 3)).toEqual([OpCode.requestControl, OpCode.startOrResume, OpCode.setIndoorBikeSimulation]);
    expect(responses).toHaveLength(requests.length);
    responses.forEach((response, i) => expect(response).toEqual({ requestOpCode: requests[i], result: ResultCode.success }));
  });

  it('decodes every Indoor Bike Data packet', () => {
    const packets = of('0x2ad2').map((e) => decodeIndoorBikeData(fromHex(e.hex)));
    expect(packets).toHaveLength(215);
    for (const data of packets) {
      expect(Object.keys(data).sort()).toEqual(['cadenceRpm', 'elapsedTimeS', 'powerW', 'speedKmh', 'totalDistanceM']);
    }
    // Elapsed time counts up by one second per packet.
    packets.slice(1).forEach((data, i) => expect(data.elapsedTimeS! - packets[i]!.elapsedTimeS!).toBe(1));
  });

  it('decodes a known packet', () => {
    expect(decodeIndoorBikeData(fromHex('54 08 9e 08 a2 00 0e 2f 00 6b 00 1e 00'))).toEqual({
      speedKmh: 22.06,
      cadenceRpm: 81,
      totalDistanceM: 12046,
      powerW: 107,
      elapsedTimeS: 30,
    });
  });

  it('holds the ERG target once the trainer has settled', () => {
    // The longest ERG hold in the capture: Set Target Power 0x00f5 = 245 W for ~110 s.
    // Average what the trainer reports from 5 s after the command until the next one.
    const commands = of('0x2ad9', 'tx');
    const holds = commands
      .map((e, i) => ({ command: e, end: commands[i + 1]?.t ?? e.t }))
      .filter(({ command }) => command.hex.startsWith('05 '));
    const { command, end } = holds.reduce((a, b) => (b.end - b.command.t > a.end - a.command.t ? b : a));
    expect(command.hex).toBe('05 f5 00');
    const after = of('0x2ad2').filter((e) => e.t > command.t + 5_000 && e.t < end);
    expect(after.length).toBeGreaterThan(20);
    const powers = after.map((e) => decodeIndoorBikeData(fromHex(e.hex)).powerW!);
    const mean = powers.reduce((a, b) => a + b, 0) / powers.length;
    expect(mean).toBeGreaterThan(235);
    expect(mean).toBeLessThan(255);
  });

  it('decodes the heart rate strap, including RR intervals', () => {
    const packets = of('0x2a37').map((e) => decodeHeartRateMeasurement(fromHex(e.hex)));
    expect(packets).toHaveLength(205);
    expect(packets[0]).toEqual({ bpm: 92, contactDetected: true, rrIntervalsMs: [770] });
    for (const hr of packets) expect(hr.bpm).toBeGreaterThan(60);
  });
});
