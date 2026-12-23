import { Emitter, type Unsubscribe } from '../util/emitter';
import type { PacketLog } from './packetLog';

/** Where the ids of chosen devices are kept between visits. */
export interface DeviceMemory {
  get(role: string): Promise<string | null>;
  set(role: string, deviceId: string | null): Promise<void>;
}
import { toHex, uuidLabel, type BleConnection, type BleConnector, type BleDeviceRequest, type BleUuid } from './transport';

export function isWebBluetoothAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

/** Thin adapter from the browser's Web Bluetooth API to BleConnection. */
class WebBleConnection implements BleConnection {
  private server: BluetoothRemoteGATTServer | null = null;
  private readonly services = new Map<string, BluetoothRemoteGATTService>();
  private readonly listeners: { characteristic: BluetoothRemoteGATTCharacteristic; handler: (e: Event) => void }[] = [];
  private readonly disconnects = new Emitter<void>();
  private userDisconnect = false;
  /** True from connect() until the link is down again; other events belong to a newer connection. */
  private active = false;
  /** Cancels a running wait for the device's advertisement. */
  private search: AbortController | null = null;

  constructor(
    private readonly device: BluetoothDevice,
    /** False right after the chooser, which has just seen the device advertise. */
    private mustRediscover: boolean,
    private readonly timeouts: { connectTimeoutMs: number; advertisementTimeoutMs: number },
    private readonly log?: PacketLog,
    private readonly onForget?: () => void,
  ) {
    device.addEventListener('gattserverdisconnected', () => {
      if (!this.active) return;
      this.active = false;
      this.cleanup();
      this.note(this.userDisconnect ? 'disconnected' : 'link lost');
      if (!this.userDisconnect) this.disconnects.emit();
    });
  }

  get deviceName(): string {
    return this.device.name ?? 'Unnamed device';
  }

  get connected(): boolean {
    return this.device.gatt?.connected ?? false;
  }

  get canRediscover(): boolean {
    return typeof this.device.watchAdvertisements === 'function';
  }

  async connect(): Promise<void> {
    if (!this.device.gatt) throw new Error('Device has no GATT server');
    this.userDisconnect = false;
    this.cleanup();
    if (this.mustRediscover && this.canRediscover) await this.awaitAdvertisement();
    this.mustRediscover = true;
    this.active = true;
    const gatt = this.device.gatt;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        gatt.disconnect(); // cancels the pending connect
        reject(new Error(`${this.deviceName} did not respond. Is it on and not connected to another app?`));
      }, this.timeouts.connectTimeoutMs);
    });
    try {
      this.server = await Promise.race([gatt.connect(), timeout]);
      this.note('connected');
    } catch (error) {
      this.active = false;
      this.note(`connect failed: ${messageOf(error)}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Scans until the device advertises. Chrome on macOS forgets a disconnected device whose last
   * advertisement is over 3 minutes old, and then rejects gatt.connect() without trying; a scan
   * makes it known again. Not seeing the device is no error: connecting may work regardless.
   */
  private async awaitAdvertisement(): Promise<void> {
    const search = new AbortController();
    this.search = search;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onSeen: (() => void) | undefined;
    try {
      const seen = new Promise<boolean>((resolve) => {
        onSeen = () => resolve(true);
        this.device.addEventListener('advertisementreceived', onSeen);
        search.signal.addEventListener('abort', () => resolve(false));
        timer = setTimeout(() => resolve(false), this.timeouts.advertisementTimeoutMs);
      });
      this.note('looking for the device');
      const failed = this.device.watchAdvertisements({ signal: search.signal }).then(
        () => new Promise<never>(() => undefined),
        (error: unknown) => {
          if (!search.signal.aborted) this.note(`looking for the device failed: ${messageOf(error)}`);
          return false;
        },
      );
      const found = await Promise.race([seen, failed]);
      if (search.signal.aborted) throw new Error('Connecting was cancelled');
      this.note(found ? 'device found' : 'device not found');
    } finally {
      clearTimeout(timer);
      if (onSeen) this.device.removeEventListener('advertisementreceived', onSeen);
      if (this.search === search) this.search = null;
      search.abort(); // stops the scan
    }
  }

  forget(): void {
    this.onForget?.();
  }

  disconnect(): void {
    if (this.connected) this.note('disconnecting (requested by the app)');
    this.userDisconnect = true;
    this.search?.abort();
    this.cleanup();
    this.device.gatt?.disconnect();
  }

  onDisconnected(listener: () => void): Unsubscribe {
    return this.disconnects.on(listener);
  }

  async hasService(service: BleUuid): Promise<boolean> {
    if (!this.server?.connected) throw new Error('Not connected');
    const key = String(service);
    if (this.services.has(key)) return true;
    try {
      this.services.set(key, await this.server.getPrimaryService(service));
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return false;
      throw error;
    }
  }

  async read(service: BleUuid, characteristic: BleUuid): Promise<DataView> {
    const char = await this.characteristic(service, characteristic);
    const value = await char.readValue();
    this.record('rx', characteristic, value);
    return value;
  }

  async write(service: BleUuid, characteristic: BleUuid, data: Uint8Array): Promise<void> {
    if (!this.server?.connected) this.note(`write to ${uuidLabel(characteristic)} skipped: not connected`);
    const char = await this.characteristic(service, characteristic);
    this.record('tx', characteristic, new DataView(data.buffer, data.byteOffset, data.byteLength));
    // FTMS needs acknowledged writes; some vendor characteristics only allow unacknowledged ones.
    try {
      if (char.properties.write) await char.writeValueWithResponse(data as Uint8Array<ArrayBuffer>);
      else await char.writeValueWithoutResponse(data as Uint8Array<ArrayBuffer>);
    } catch (error) {
      this.note(`write to ${uuidLabel(characteristic)} failed: ${messageOf(error)}`);
      throw error;
    }
  }

  async subscribe(service: BleUuid, characteristic: BleUuid, listener: (value: DataView) => void): Promise<void> {
    const char = await this.characteristic(service, characteristic);
    const handler = () => {
      const value = char.value;
      if (!value) return;
      this.record('rx', characteristic, value);
      listener(value);
    };
    char.addEventListener('characteristicvaluechanged', handler);
    this.listeners.push({ characteristic: char, handler });
    try {
      await char.startNotifications();
    } catch (error) {
      this.note(`subscribing to ${uuidLabel(characteristic)} failed: ${messageOf(error)}`);
      throw error;
    }
    this.note(`subscribed to ${uuidLabel(characteristic)}`);
  }

  private async characteristic(service: BleUuid, characteristic: BleUuid): Promise<BluetoothRemoteGATTCharacteristic> {
    if (!this.server?.connected) throw new Error('Not connected');
    const key = String(service);
    let svc = this.services.get(key);
    if (!svc) {
      try {
        svc = await this.server.getPrimaryService(service);
      } catch (error) {
        this.note(`service ${uuidLabel(service)} not found: ${messageOf(error)}`);
        await this.logServices();
        throw new Error(`${this.deviceName} does not offer service ${uuidLabel(service)}. The BLE log lists the services it does offer.`);
      }
      this.services.set(key, svc);
    }
    try {
      return await svc.getCharacteristic(characteristic);
    } catch (error) {
      this.note(`characteristic ${uuidLabel(characteristic)} not found: ${messageOf(error)}`);
      await this.logServices();
      throw new Error(`${this.deviceName} has no characteristic ${uuidLabel(characteristic)}. The BLE log lists the ones it does offer.`);
    }
  }

  /**
   * Writes every service and characteristic we may see to the log. The browser only shows
   * services named in the request's services or optionalServices.
   */
  private async logServices(): Promise<void> {
    try {
      const services = (await this.server?.getPrimaryServices()) ?? [];
      if (services.length === 0) this.note('no accessible services (only requested services are visible)');
      for (const service of services) {
        const chars = await service.getCharacteristics().catch(() => []);
        const list = chars.map((c) => `${c.uuid} (${propertiesOf(c.properties)})`).join(', ');
        this.note(`service ${service.uuid}: ${list || 'no characteristics'}`);
      }
    } catch (error) {
      this.note(`listing services failed: ${messageOf(error)}`);
    }
  }

  note(text: string): void {
    this.log?.record({ t: Date.now(), device: this.deviceName, dir: 'info', characteristic: '', hex: '', note: text });
  }

  private cleanup(): void {
    for (const { characteristic, handler } of this.listeners.splice(0)) {
      characteristic.removeEventListener('characteristicvaluechanged', handler);
    }
    this.services.clear();
    this.server = null;
  }

  private record(dir: 'rx' | 'tx', characteristic: BleUuid, value: DataView): void {
    this.log?.record({ t: Date.now(), device: this.deviceName, dir, characteristic: uuidLabel(characteristic), hex: toHex(value) });
  }
}

/** A device chosen on an earlier visit, if the browser still grants access to it (getDevices). */
async function rememberedDevice(role: string | undefined, memory: DeviceMemory | undefined): Promise<BluetoothDevice | null> {
  if (!role || !memory || typeof navigator.bluetooth.getDevices !== 'function') return null;
  const id = await memory.get(role);
  if (!id) return null;
  const devices = await navigator.bluetooth.getDevices();
  return devices.find((d) => d.id === id) ?? null;
}

export interface WebBluetoothOptions {
  log?: PacketLog;
  memory?: DeviceMemory;
  /** Give up on a GATT connect after this long. */
  connectTimeoutMs: number;
  /** Stop looking for a known device's advertisement after this long. */
  advertisementTimeoutMs: number;
}

/** Connector backed by navigator.bluetooth. Must be called from a user gesture (click). */
export function webBluetoothConnector({ log, memory, ...timeouts }: WebBluetoothOptions): BleConnector {
  return async (request: BleDeviceRequest) => {
    if (!isWebBluetoothAvailable()) throw new Error('Web Bluetooth is not available in this browser. Use Chrome or Edge.');
    const role = request.rememberAs;
    // If connecting to a remembered device fails, forget it so the next click shows the chooser.
    const forget = () => void (role && memory?.set(role, null));
    const known = request.chooseAgain ? null : await rememberedDevice(role, memory).catch(() => null);
    if (known) return new WebBleConnection(known, true, timeouts, log, forget);

    const services = request.services ?? [];
    const filters: BluetoothLEScanFilter[] = [
      ...services.map((service) => ({ services: [service] })),
      ...(request.namePrefixes ?? []).map((namePrefix) => ({ namePrefix })),
      ...(request.manufacturerIds ?? []).map((companyIdentifier) => ({ manufacturerData: [{ companyIdentifier }] })),
    ];
    const device = await navigator.bluetooth.requestDevice({
      filters,
      optionalServices: [...services, ...(request.optionalServices ?? [])],
    });
    if (role) await memory?.set(role, device.id).catch(() => undefined);
    return new WebBleConnection(device, false, timeouts, log, forget);
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.name && error.name !== 'Error' ? `${error.name}: ${error.message}` : error.message;
  return String(error);
}

function propertiesOf(p: BluetoothCharacteristicProperties): string {
  const names = (['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'] as const).filter((name) => p[name]);
  return names.join(' ') || 'none';
}
