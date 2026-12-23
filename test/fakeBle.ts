import { fromHex, toHex, uuidLabel, type BleConnection, type BleConnector, type BleDeviceRequest, type BleUuid } from '../src/core/ble/transport';
import { Emitter, type Unsubscribe } from '../src/core/util/emitter';

/**
 * In-memory stand-in for a GATT connection. Tests push notifications with `notify`
 * and inspect `writes`. Control point writes can be auto-answered via `respond`.
 */
export class FakeBleConnection implements BleConnection {
  connected = false;
  canRediscover = true;
  readonly writes: { characteristic: string; hex: string }[] = [];
  readonly reads = new Map<string, string>();
  /** Number of upcoming connect() calls that should fail. */
  failConnects = 0;
  /** Thrown by subscribe() when set, e.g. a NotFoundError for a missing service. */
  subscribeError: Error | null = null;
  /** Set when the device was dropped as the remembered choice. */
  forgotten = false;
  /** Services hasService() reports; null means every service. */
  services: BleUuid[] | null = null;
  /** Services that subscribe() and write() were called with. */
  readonly servicesUsed = new Set<string>();
  /** Called after each write; return hex to indicate back on `indicateOn`, or null for no answer. */
  respond: (characteristic: string, hex: string) => { on: BleUuid; hex: string } | null = () => null;

  private readonly subscriptions = new Map<string, (value: DataView) => void>();
  private readonly disconnects = new Emitter<void>();

  constructor(readonly deviceName = 'Fake device') {}

  async connect(): Promise<void> {
    if (this.failConnects > 0) {
      this.failConnects--;
      throw new Error('connect failed');
    }
    this.connected = true;
  }

  forget(): void {
    this.forgotten = true;
  }

  disconnect(): void {
    this.connected = false;
    this.subscriptions.clear();
  }

  /** Simulates the link dropping (out of range, trainer switched off). */
  dropLink(): void {
    this.connected = false;
    this.subscriptions.clear();
    this.disconnects.emit();
  }

  onDisconnected(listener: () => void): Unsubscribe {
    return this.disconnects.on(listener);
  }

  async hasService(service: BleUuid): Promise<boolean> {
    this.assertConnected();
    return this.services === null || this.services.some((s) => uuidLabel(s) === uuidLabel(service));
  }

  async read(_service: BleUuid, characteristic: BleUuid): Promise<DataView> {
    this.assertConnected();
    const hex = this.reads.get(uuidLabel(characteristic));
    if (hex === undefined) throw new Error(`No value for ${uuidLabel(characteristic)}`);
    return fromHex(hex);
  }

  async write(service: BleUuid, characteristic: BleUuid, data: Uint8Array): Promise<void> {
    this.assertConnected();
    this.servicesUsed.add(uuidLabel(service));
    const label = uuidLabel(characteristic);
    const hex = toHex(new DataView(data.buffer, data.byteOffset, data.byteLength));
    this.writes.push({ characteristic: label, hex });
    const answer = this.respond(label, hex);
    if (answer) queueMicrotask(() => this.notify(answer.on, answer.hex));
  }

  async subscribe(service: BleUuid, characteristic: BleUuid, listener: (value: DataView) => void): Promise<void> {
    this.assertConnected();
    this.servicesUsed.add(uuidLabel(service));
    if (this.subscribeError) throw this.subscribeError;
    this.subscriptions.set(uuidLabel(characteristic), listener);
  }

  notify(characteristic: BleUuid, hex: string): void {
    this.subscriptions.get(uuidLabel(characteristic))?.(fromHex(hex));
  }

  isSubscribed(characteristic: BleUuid): boolean {
    return this.subscriptions.has(uuidLabel(characteristic));
  }

  writesTo(characteristic: BleUuid): string[] {
    return this.writes.filter((w) => w.characteristic === uuidLabel(characteristic)).map((w) => w.hex);
  }

  private assertConnected(): void {
    if (!this.connected) throw new Error('Not connected');
  }
}

/** Hands out `connection`, or on reselect the devices in `chooseNext` (an Error means the chooser fails). */
export function fakeConnector(connection: FakeBleConnection): BleConnector & { calls: number; chooseNext: (FakeBleConnection | Error)[] } {
  const connector = Object.assign(
    async (request: BleDeviceRequest) => {
      connector.calls++;
      const next = request.chooseAgain ? connector.chooseNext.shift() : undefined;
      if (next instanceof Error) throw next;
      return next ?? connection;
    },
    { calls: 0, chooseNext: [] as (FakeBleConnection | Error)[] },
  );
  return connector;
}
