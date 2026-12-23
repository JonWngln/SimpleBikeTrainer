import type { Unsubscribe } from '../util/emitter';

/** 16-bit SIG UUID as number, or full 128-bit UUID string. */
export type BleUuid = number | string;

/**
 * Minimal view of a GATT connection to one device. Protocol code depends on this
 * interface only, so it can be tested with a fake (see test/fakeBle.ts).
 */
export interface BleConnection {
  readonly deviceName: string;
  readonly connected: boolean;
  /**
   * Whether connect() can find the device again after a link loss without the chooser. If not,
   * the browser may refuse every attempt until the user chooses the device again (SPEC §5.4).
   */
  readonly canRediscover: boolean;
  /** (Re)establishes the GATT connection. Subscriptions must be renewed afterwards. */
  connect(): Promise<void>;
  /** User-initiated disconnect. Does not fire onDisconnected listeners. */
  disconnect(): void;
  /** Stops remembering this device for its role, so the next connect opens the chooser. */
  forget?(): void;
  /** Fires when the link drops without disconnect() being called. */
  onDisconnected(listener: () => void): Unsubscribe;
  /** Writes a remark to the BLE log, if there is one. */
  note?(text: string): void;
  /** Whether the connected device offers this service (one of the requested ones). */
  hasService(service: BleUuid): Promise<boolean>;
  read(service: BleUuid, characteristic: BleUuid): Promise<DataView>;
  write(service: BleUuid, characteristic: BleUuid, data: Uint8Array): Promise<void>;
  /** Starts notifications or indications. */
  subscribe(service: BleUuid, characteristic: BleUuid, listener: (value: DataView) => void): Promise<void>;
}

/** What the device chooser lists: devices matching any of the filters. */
export interface BleDeviceRequest {
  /** Advertised services (any of them). */
  services?: BleUuid[];
  /** Advertised name prefixes. */
  namePrefixes?: string[];
  /** Bluetooth SIG company identifiers in the manufacturer data. */
  manufacturerIds?: number[];
  /** Further services we need access to. */
  optionalServices?: BleUuid[];
  /**
   * Role of the device ("trainer", …). The chosen device is remembered under this key, and the
   * next connect reuses it without the chooser where the browser allows it.
   */
  rememberAs?: string;
  /** Always open the chooser, even if a remembered device could be reused. */
  chooseAgain?: boolean;
}

/** Shows the browser's device chooser and returns a (not yet connected) connection. */
export type BleConnector = (request: BleDeviceRequest) => Promise<BleConnection>;

export function toHex(view: DataView): string {
  return Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), (b) => b.toString(16).padStart(2, '0')).join(' ');
}

export function fromHex(hex: string): DataView {
  const bytes = hex
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((b) => Number.parseInt(b, 16));
  return new DataView(new Uint8Array(bytes).buffer);
}

export function uuidLabel(uuid: BleUuid): string {
  return typeof uuid === 'number' ? `0x${uuid.toString(16).padStart(4, '0')}` : uuid;
}
