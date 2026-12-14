import { fromHex, toHex, uuidLabel, type BleConnection, type BleConnector, type BleUuid } from '../src/core/ble/transport';
import { Emitter, type Unsubscribe } from '../src/core/util/emitter';

/**
 * In-memory stand-in for a GATT connection. Tests push notifications with `notify`
 * and inspect `writes`. Control point writes can be auto-answered via `respond`.
 */
export class FakeBleConnection implements BleConnection {
  connected = false;
  readonly writes: { characteristic: string; hex: string }[] = [];
  readonly reads = new Map<string, string>();
  /** Number of upcoming connect() calls that should fail. */
  failConnects = 0;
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

  async read(_service: BleUuid, characteristic: BleUuid): Promise<DataView> {
    this.assertConnected();
    const hex = this.reads.get(uuidLabel(characteristic));
    if (hex === undefined) throw new Error(`No value for ${uuidLabel(characteristic)}`);
    return fromHex(hex);
  }

  async write(_service: BleUuid, characteristic: BleUuid, data: Uint8Array): Promise<void> {
    this.assertConnected();
    const label = uuidLabel(characteristic);
    const hex = toHex(new DataView(data.buffer, data.byteOffset, data.byteLength));
    this.writes.push({ characteristic: label, hex });
    const answer = this.respond(label, hex);
    if (answer) queueMicrotask(() => this.notify(answer.on, answer.hex));
  }

  async subscribe(_service: BleUuid, characteristic: BleUuid, listener: (value: DataView) => void): Promise<void> {
    this.assertConnected();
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

export function fakeConnector(connection: FakeBleConnection): BleConnector & { calls: number } {
  const connector = Object.assign(
    async () => {
      connector.calls++;
      return connection;
    },
    { calls: 0 },
  );
  return connector;
}
