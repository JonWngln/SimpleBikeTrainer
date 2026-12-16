import type { BleConnection, BleConnector } from '../../ble/transport';
import {
  CHALLENGE_ACK,
  decodeClickFrame,
  HANDSHAKE,
  POD_RESET,
  ZWIFT_CLICK,
} from '../../protocols/zwiftClick';
import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { ButtonEvent, Controller, ControllerButton } from '../types';
import { BleDevice, type ReconnectConfig } from './bleDevice';

export interface ZwiftClickConfig {
  /** Pause between handshake writes. */
  handshakeGapMs: number;
  /** Silence after which the pod is reset, before its own watchdog drops the link. */
  idleResetMs: number;
  reconnect: ReconnectConfig;
}

/** Zwift Click v2 over Bluetooth, right pod only (SPEC §5.3). */
export class ZwiftClick extends BleDevice implements Controller {
  private readonly buttonEmitter = new Emitter<ButtonEvent>();
  private pressed = new Set<ControllerButton>();
  private link: BleConnection | null = null;
  private cancelIdleReset: Unsubscribe | undefined;

  constructor(
    connector: BleConnector,
    clock: Clock,
    private readonly config: ZwiftClickConfig,
  ) {
    super(
      'Zwift Click',
      connector,
      {
        manufacturerIds: [ZWIFT_CLICK.manufacturerId],
        namePrefixes: [ZWIFT_CLICK.namePrefix],
        optionalServices: [ZWIFT_CLICK.service],
        rememberAs: 'controller',
      },
      clock,
      config.reconnect,
    );
  }

  onButton(listener: (event: ButtonEvent) => void): Unsubscribe {
    return this.buttonEmitter.on(listener);
  }

  protected override async setup(connection: BleConnection): Promise<void> {
    this.link = connection;
    // The handshake reply ("RideOn" echo) is informational; the right pod streams either way.
    await connection.subscribe(ZWIFT_CLICK.service, ZWIFT_CLICK.syncTx, () => {});
    await connection.subscribe(ZWIFT_CLICK.service, ZWIFT_CLICK.async, (value) => this.handleFrame(value));
    for (const [i, frame] of HANDSHAKE.entries()) {
      if (i > 0) await this.delay(this.config.handshakeGapMs);
      await connection.write(ZWIFT_CLICK.service, ZWIFT_CLICK.syncRx, frame);
    }
    this.armIdleReset();
  }

  protected override onLinkDown(): void {
    this.cancelIdleReset?.();
    this.cancelIdleReset = undefined;
    this.link = null;
    // Never leave a button stuck down across a disconnect.
    this.applyPressed(new Set());
  }

  private handleFrame(value: DataView): void {
    this.armIdleReset();
    const frame = decodeClickFrame(value);
    if (frame.kind === 'buttons') this.applyPressed(frame.pressed);
    else if (frame.kind === 'challenge') this.send(CHALLENGE_ACK);
  }

  private applyPressed(next: Set<ControllerButton>): void {
    const previous = this.pressed;
    this.pressed = next;
    const timestamp = this.clock.now();
    for (const button of next) if (!previous.has(button)) this.buttonEmitter.emit({ timestamp, button, pressed: true });
    for (const button of previous) if (!next.has(button)) this.buttonEmitter.emit({ timestamp, button, pressed: false });
  }

  private armIdleReset(): void {
    this.cancelIdleReset?.();
    this.cancelIdleReset = this.clock.after(this.config.idleResetMs, () => {
      this.cancelIdleReset = undefined;
      this.send(POD_RESET);
    });
  }

  private send(frame: Uint8Array): void {
    this.link
      ?.write(ZWIFT_CLICK.service, ZWIFT_CLICK.syncRx, frame)
      .catch((error: unknown) => console.warn('Zwift Click write failed', error));
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => this.clock.after(ms, resolve));
  }
}
