/**
 * Bluetooth Fitness Machine Service (FTMS) v1.0: pure encoders/decoders.
 * Field layouts follow the Bluetooth SIG FTMS specification.
 */

export const FTMS = {
  service: 0x1826,
  feature: 0x2acc,
  indoorBikeData: 0x2ad2,
  trainingStatus: 0x2ad3,
  supportedPowerRange: 0x2ad8,
  controlPoint: 0x2ad9,
  machineStatus: 0x2ada,
} as const;

export const OpCode = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetPower: 0x05,
  startOrResume: 0x07,
  stopOrPause: 0x08,
  setIndoorBikeSimulation: 0x11,
  responseCode: 0x80,
} as const;

export const ResultCode = {
  success: 0x01,
  notSupported: 0x02,
  invalidParameter: 0x03,
  operationFailed: 0x04,
  controlNotPermitted: 0x05,
} as const;

export function resultCodeName(code: number): string {
  const entry = Object.entries(ResultCode).find(([, value]) => value === code);
  return entry ? entry[0] : `unknown(0x${code.toString(16)})`;
}

// --- Indoor Bike Data (0x2AD2) ---------------------------------------------------------

export interface IndoorBikeData {
  speedKmh?: number;
  averageSpeedKmh?: number;
  cadenceRpm?: number;
  averageCadenceRpm?: number;
  totalDistanceM?: number;
  resistanceLevel?: number;
  powerW?: number;
  averagePowerW?: number;
  totalEnergyKcal?: number;
  heartRateBpm?: number;
  elapsedTimeS?: number;
  remainingTimeS?: number;
}

export class FtmsDecodeError extends Error {
  override name = 'FtmsDecodeError';
}

class Reader {
  private offset = 0;
  constructor(private readonly view: DataView) {}

  private need(bytes: number): void {
    if (this.offset + bytes > this.view.byteLength) {
      throw new FtmsDecodeError(`Packet too short: need ${this.offset + bytes} bytes, have ${this.view.byteLength}`);
    }
  }

  u8(): number {
    this.need(1);
    return this.view.getUint8(this.offset++);
  }

  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  s16(): number {
    this.need(2);
    const v = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return v;
  }

  u24(): number {
    this.need(3);
    const v = this.view.getUint16(this.offset, true) | (this.view.getUint8(this.offset + 2) << 16);
    this.offset += 3;
    return v;
  }

  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }
}

export function decodeIndoorBikeData(view: DataView): IndoorBikeData {
  const r = new Reader(view);
  const flags = r.u16();
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  const data: IndoorBikeData = {};

  // Bit 0 is "More Data": instantaneous speed is present when it is 0.
  if (!has(0)) data.speedKmh = r.u16() / 100;
  if (has(1)) data.averageSpeedKmh = r.u16() / 100;
  if (has(2)) data.cadenceRpm = r.u16() / 2;
  if (has(3)) data.averageCadenceRpm = r.u16() / 2;
  if (has(4)) data.totalDistanceM = r.u24();
  if (has(5)) data.resistanceLevel = r.s16();
  if (has(6)) data.powerW = r.s16();
  if (has(7)) data.averagePowerW = r.s16();
  if (has(8)) {
    data.totalEnergyKcal = r.u16();
    r.u16(); // energy per hour
    r.u8(); // energy per minute
  }
  if (has(9)) data.heartRateBpm = r.u8();
  if (has(10)) r.u8(); // metabolic equivalent
  if (has(11)) data.elapsedTimeS = r.u16();
  if (has(12)) data.remainingTimeS = r.u16();
  return data;
}

// --- Control Point (0x2AD9) ---------------------------------------------------------------

export const encodeRequestControl = () => new Uint8Array([OpCode.requestControl]);
export const encodeReset = () => new Uint8Array([OpCode.reset]);
export const encodeStartOrResume = () => new Uint8Array([OpCode.startOrResume]);

export function encodeSetTargetPower(watts: number): Uint8Array {
  const bytes = new Uint8Array(3);
  const view = new DataView(bytes.buffer);
  bytes[0] = OpCode.setTargetPower;
  view.setInt16(1, clampInt(Math.round(watts), -32768, 32767), true);
  return bytes;
}

export interface IndoorBikeSimulation {
  windSpeedMps: number;
  gradePct: number;
  crr: number;
  /** Wind resistance coefficient (0.5 · ρ · CdA) in kg/m. */
  cwKgPerM: number;
}

export function encodeSetIndoorBikeSimulation(sim: IndoorBikeSimulation): Uint8Array {
  const bytes = new Uint8Array(7);
  const view = new DataView(bytes.buffer);
  bytes[0] = OpCode.setIndoorBikeSimulation;
  view.setInt16(1, clampInt(Math.round(sim.windSpeedMps * 1000), -32768, 32767), true);
  view.setInt16(3, clampInt(Math.round(sim.gradePct * 100), -32768, 32767), true);
  bytes[5] = clampInt(Math.round(sim.crr * 10_000), 0, 255);
  bytes[6] = clampInt(Math.round(sim.cwKgPerM * 100), 0, 255);
  return bytes;
}

export interface ControlPointResponse {
  requestOpCode: number;
  result: number;
}

/** Returns null if the indication is not a response (op code 0x80). */
export function decodeControlPointResponse(view: DataView): ControlPointResponse | null {
  if (view.byteLength < 3 || view.getUint8(0) !== OpCode.responseCode) return null;
  return { requestOpCode: view.getUint8(1), result: view.getUint8(2) };
}

// --- Feature (0x2ACC) and Supported Power Range (0x2AD8) ------------------------------------

export interface FtmsFeatures {
  machineFeatures: number;
  targetSettingFeatures: number;
  powerTargetSupported: boolean;
  indoorBikeSimulationSupported: boolean;
}

export function decodeFeatures(view: DataView): FtmsFeatures {
  const r = new Reader(view);
  const machineFeatures = r.u32();
  const targetSettingFeatures = r.u32();
  return {
    machineFeatures,
    targetSettingFeatures,
    powerTargetSupported: (targetSettingFeatures & (1 << 3)) !== 0,
    indoorBikeSimulationSupported: (targetSettingFeatures & (1 << 13)) !== 0,
  };
}

export interface PowerRange {
  minW: number;
  maxW: number;
  incrementW: number;
}

export function decodeSupportedPowerRange(view: DataView): PowerRange {
  const r = new Reader(view);
  return { minW: r.s16(), maxW: r.s16(), incrementW: r.u16() };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
