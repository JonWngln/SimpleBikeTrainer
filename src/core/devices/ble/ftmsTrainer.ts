import { toHex, type BleConnection, type BleConnector } from '../../ble/transport';
import {
  decodeIndoorBikeData,
  decodeSupportedPowerRange,
  encodeRequestControl,
  encodeSetIndoorBikeSimulation,
  encodeSetTargetPower,
  encodeStartOrResume,
  FTMS,
  ResultCode,
  resultCodeName,
  type IndoorBikeSimulation,
  type PowerRange,
} from '../../protocols/ftms';
import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { ResistanceCommand, Trainer, TrainerData } from '../types';
import { BleDevice, type ReconnectConfig } from './bleDevice';
import { ControlPointClient } from './controlPoint';

export interface FtmsTrainerConfig {
  controlPointTimeoutMs: number;
  reconnect: ReconnectConfig;
  /** Sent when control is released: a flat road, so pedaling feels natural. */
  freeRideSimulation: IndoorBikeSimulation;
}

/** Smart trainer controlled via Bluetooth FTMS (e.g. Elite Direto XR). */
export class FtmsTrainer extends BleDevice implements Trainer {
  private readonly dataEmitter = new Emitter<TrainerData>();
  private readonly controlPoint: ControlPointClient;
  private link: BleConnection | null = null;
  private ready = false;

  /** Wanted resistance. Survives reconnects and is re-applied. */
  private command: ResistanceCommand = { kind: 'released' };
  private appliedCommand: string | null = null;
  private applying: Promise<void> | null = null;
  private powerRange: PowerRange | null = null;

  private latestPowerW = 0;
  private latestCadenceRpm = 0;

  constructor(
    connector: BleConnector,
    clock: Clock,
    private readonly config: FtmsTrainerConfig,
  ) {
    super('Bluetooth trainer (FTMS)', connector, { services: [FTMS.service], rememberAs: 'trainer' }, clock, config.reconnect);
    this.controlPoint = new ControlPointClient(
      (bytes) => {
        if (!this.link) return Promise.reject(new Error('Not connected'));
        return this.link.write(FTMS.service, FTMS.controlPoint, bytes);
      },
      clock,
      config.controlPointTimeoutMs,
    );
  }

  onData(listener: (data: TrainerData) => void): Unsubscribe {
    return this.dataEmitter.on(listener);
  }

  get resistance(): ResistanceCommand {
    return this.command;
  }

  async setResistance(command: ResistanceCommand): Promise<void> {
    this.command = this.clampToRange(command);
    if (this.ready) await this.apply();
  }

  protected override async setup(connection: BleConnection): Promise<void> {
    this.link = connection;
    this.ready = false;
    this.appliedCommand = null;

    await connection.subscribe(FTMS.service, FTMS.controlPoint, (value) => this.controlPoint.handleIndication(value));
    await connection.subscribe(FTMS.service, FTMS.indoorBikeData, (value) => this.handleBikeData(value));

    try {
      this.powerRange = decodeSupportedPowerRange(await connection.read(FTMS.service, FTMS.supportedPowerRange));
    } catch {
      this.powerRange = null; // optional characteristic
    }

    const control = await this.controlPoint.send(encodeRequestControl());
    if (control !== ResultCode.success) throw new Error(`Trainer refused control (${resultCodeName(control)})`);
    // Some trainers need an explicit start; others answer "not supported". Either is fine.
    await this.controlPoint.send(encodeStartOrResume()).catch(() => undefined);

    this.ready = true;
    this.command = this.clampToRange(this.command);
    await this.apply();
  }

  protected override onLinkDown(): void {
    this.ready = false;
    this.appliedCommand = null;
    this.controlPoint.reset('Disconnected');
  }

  private handleBikeData(value: DataView): void {
    let data;
    try {
      data = decodeIndoorBikeData(value);
    } catch {
      return; // malformed packet; it's in the BLE log for debugging
    }
    // Trainers may split data over several packets; keep the latest of each field.
    if (data.powerW !== undefined) this.latestPowerW = Math.max(0, data.powerW);
    if (data.cadenceRpm !== undefined) this.latestCadenceRpm = data.cadenceRpm;
    if (data.powerW === undefined && data.cadenceRpm === undefined) return;
    this.dataEmitter.emit({ timestamp: this.clock.now(), powerW: this.latestPowerW, cadenceRpm: this.latestCadenceRpm });
  }

  /** Brings the trainer in line with the wanted command. Concurrent calls coalesce to the latest one. */
  private apply(): Promise<void> {
    this.applying ??= this.applyLoop().finally(() => {
      this.applying = null;
    });
    return this.applying;
  }

  private async applyLoop(): Promise<void> {
    while (this.ready) {
      const command = this.encode(this.command);
      const key = toHex(new DataView(command.buffer));
      if (key === this.appliedCommand) return;
      const result = await this.controlPoint.send(command);
      if (result !== ResultCode.success) {
        this.setError(`Trainer rejected command ${key} (${resultCodeName(result)})`);
        return;
      }
      this.appliedCommand = key;
      this.setError(null);
    }
  }

  private encode(command: ResistanceCommand): Uint8Array {
    switch (command.kind) {
      case 'erg':
        return encodeSetTargetPower(command.watts);
      case 'simulation':
        return encodeSetIndoorBikeSimulation(command.simulation);
      case 'released':
        return encodeSetIndoorBikeSimulation(this.config.freeRideSimulation);
    }
  }

  /** ERG targets are clamped to the trainer's supported power range. */
  private clampToRange(command: ResistanceCommand): ResistanceCommand {
    return command.kind === 'erg' ? { kind: 'erg', watts: this.clampWatts(command.watts) } : command;
  }

  private clampWatts(watts: number): number {
    const min = this.powerRange?.minW ?? 0;
    const max = this.powerRange && this.powerRange.maxW > min ? this.powerRange.maxW : Number.POSITIVE_INFINITY;
    return Math.min(max, Math.max(min, Math.round(watts)));
  }
}
