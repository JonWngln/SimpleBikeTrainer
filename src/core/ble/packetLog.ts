import { Emitter, type Unsubscribe } from '../util/emitter';

export interface PacketLogEntry {
  /** Epoch milliseconds. */
  t: number;
  device: string;
  /**
   * rx: notification/indication/read from the device, tx: write to the device,
   * info: a connection step or failure (text in `note`, empty `hex`).
   */
  dir: 'rx' | 'tx' | 'info';
  characteristic: string;
  hex: string;
  note?: string;
}

/**
 * Ring buffer of raw BLE traffic. Lets the author capture real packets from their
 * devices and download them as test fixtures (SPEC §10).
 */
export class PacketLog {
  private entries: PacketLogEntry[] = [];
  private readonly changes = new Emitter<number>();

  constructor(private readonly maxEntries = 50_000) {}

  record(entry: PacketLogEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    this.changes.emit(this.entries.length);
  }

  get size(): number {
    return this.entries.length;
  }

  getSize = (): number => this.entries.length;

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  all(): readonly PacketLogEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
    this.changes.emit(0);
  }

  toJson(): string {
    return JSON.stringify({ format: 'sbt-ble-log', version: 1, entries: this.entries }, null, 1);
  }
}
