import { uuidLabel, type BleConnection, type BleConnector, type BleUuid } from '../../ble/transport';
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
  /** Time without a button frame after which the pod is reset, before it falls asleep on its own. */
  idleResetMs: number;
  /** Time a reset pod gets to drop the link itself; after that we drop it and reconnect. */
  resetGraceMs: number;
  reconnect: ReconnectConfig;
}

/** Zwift Click v2 over Bluetooth, right pod only (SPEC §5.3). */
export class ZwiftClick extends BleDevice implements Controller {
  private readonly buttonEmitter = new Emitter<ButtonEvent>();
  private pressed = new Set<ControllerButton>();
  private link: BleConnection | null = null;
  private service: BleUuid = ZWIFT_CLICK.services[0];
  /** Pending pod reset, or the reconnect after it. */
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
        optionalServices: [...ZWIFT_CLICK.services, ...ZWIFT_CLICK.diagnosticServices],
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
    this.service = await zwiftService(connection);
    // The handshake reply ("RideOn" echo) is informational; the right pod streams either way.
    await connection.subscribe(this.service, ZWIFT_CLICK.syncTx, () => {});
    await connection.subscribe(this.service, ZWIFT_CLICK.async, (value) => this.handleFrame(value));
    for (const [i, frame] of HANDSHAKE.entries()) {
      if (i > 0) await this.delay(this.config.handshakeGapMs);
      await connection.write(this.service, ZWIFT_CLICK.syncRx, frame);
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
    const frame = decodeClickFrame(value);
    if (frame.kind === 'buttons') {
      // Only button frames count as life: the pod keeps sending battery status every ~5 s
      // after its buttons have gone silent (captured 2026-12-22).
      this.setStuck(null);
      this.armIdleReset();
      this.applyPressed(frame.pressed);
    } else if (frame.kind === 'challenge') this.send(CHALLENGE_ACK);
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
      if (!this.canRecycle) {
        // A restarted pod could not be found again, so leave the link alone: it may still work.
        this.cancelIdleReset = undefined;
        this.setStuck('No button pressed for a while. If the buttons no longer respond, click Reconnect.');
        return;
      }
      this.send(POD_RESET);
      // A pod that restarts drops the link. One that doesn't is stuck, or came back without
      // our subscriptions; either way only a fresh connection brings the buttons back.
      this.cancelIdleReset = this.clock.after(this.config.resetGraceMs, () => {
        this.cancelIdleReset = undefined;
        this.recycleLink('no button frames, and the pod did not restart');
      });
    });
  }

  private send(frame: Uint8Array): void {
    this.link
      ?.write(this.service, ZWIFT_CLICK.syncRx, frame)
      .catch((error: unknown) => console.warn('Zwift Click write failed', error));
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => this.clock.after(ms, resolve));
  }
}

/** The first Zwift service the device offers (SPEC §5.3). */
async function zwiftService(connection: BleConnection): Promise<BleUuid> {
  for (const service of ZWIFT_CLICK.services) {
    if (await connection.hasService(service)) return service;
  }
  throw new Error(
    `${connection.deviceName} offers none of the Zwift services (${ZWIFT_CLICK.services.map(uuidLabel).join(', ')}). Is it a Zwift Click?`,
  );
}
