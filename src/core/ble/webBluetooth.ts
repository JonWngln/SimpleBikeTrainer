import { Emitter, type Unsubscribe } from '../util/emitter';
import type { PacketLog } from './packetLog';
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

  constructor(
    private readonly device: BluetoothDevice,
    private readonly log?: PacketLog,
  ) {
    device.addEventListener('gattserverdisconnected', () => {
      this.cleanup();
      if (!this.userDisconnect) this.disconnects.emit();
    });
  }

  get deviceName(): string {
    return this.device.name ?? 'Unnamed device';
  }

  get connected(): boolean {
    return this.device.gatt?.connected ?? false;
  }

  async connect(): Promise<void> {
    if (!this.device.gatt) throw new Error('Device has no GATT server');
    this.userDisconnect = false;
    this.cleanup();
    this.server = await this.device.gatt.connect();
  }

  disconnect(): void {
    this.userDisconnect = true;
    this.cleanup();
    this.device.gatt?.disconnect();
  }

  onDisconnected(listener: () => void): Unsubscribe {
    return this.disconnects.on(listener);
  }

  async read(service: BleUuid, characteristic: BleUuid): Promise<DataView> {
    const char = await this.characteristic(service, characteristic);
    const value = await char.readValue();
    this.record('rx', characteristic, value);
    return value;
  }

  async write(service: BleUuid, characteristic: BleUuid, data: Uint8Array): Promise<void> {
    const char = await this.characteristic(service, characteristic);
    this.record('tx', characteristic, new DataView(data.buffer, data.byteOffset, data.byteLength));
    // FTMS needs acknowledged writes; some vendor characteristics only allow unacknowledged ones.
    if (char.properties.write) await char.writeValueWithResponse(data as Uint8Array<ArrayBuffer>);
    else await char.writeValueWithoutResponse(data as Uint8Array<ArrayBuffer>);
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
    await char.startNotifications();
  }

  private async characteristic(service: BleUuid, characteristic: BleUuid): Promise<BluetoothRemoteGATTCharacteristic> {
    if (!this.server?.connected) throw new Error('Not connected');
    const key = String(service);
    let svc = this.services.get(key);
    if (!svc) {
      svc = await this.server.getPrimaryService(service);
      this.services.set(key, svc);
    }
    return svc.getCharacteristic(characteristic);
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

/** Connector backed by navigator.bluetooth. Must be called from a user gesture (click). */
export function webBluetoothConnector(log?: PacketLog): BleConnector {
  return async (request: BleDeviceRequest) => {
    if (!isWebBluetoothAvailable()) throw new Error('Web Bluetooth is not available in this browser. Use Chrome or Edge.');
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
    return new WebBleConnection(device, log);
  };
}
