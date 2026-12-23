import type { BleConnection, BleConnector, BleDeviceRequest } from '../../ble/transport';
import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { ConnectionState, Device } from '../types';

export interface ReconnectConfig {
  initialDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
}

/**
 * Shared lifecycle for Bluetooth devices: device chooser on first connect, protocol
 * setup, and automatic reconnects with backoff when the link drops (SPEC §5.4).
 */
export abstract class BleDevice implements Device {
  private currentState: ConnectionState = 'disconnected';
  private readonly stateEmitter = new Emitter<ConnectionState>();
  private readonly errorEmitter = new Emitter<string | null>();
  private connection: BleConnection | null = null;
  private unsubscribeDisconnect: Unsubscribe | undefined;
  private cancelReconnect: Unsubscribe | undefined;
  private reconnectDelayMs: number;
  private currentError: string | null = null;

  protected constructor(
    private readonly fallbackName: string,
    private readonly connector: BleConnector,
    private readonly request: BleDeviceRequest,
    protected readonly clock: Clock,
    private readonly reconnect: ReconnectConfig,
  ) {
    this.reconnectDelayMs = reconnect.initialDelayMs;
  }

  get name(): string {
    return this.connection?.deviceName ?? this.fallbackName;
  }

  get state(): ConnectionState {
    return this.currentState;
  }

  /** Last error shown to the user, or null. */
  get lastError(): string | null {
    return this.currentError;
  }

  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe {
    return this.stateEmitter.on(listener);
  }

  onError(listener: (message: string | null) => void): Unsubscribe {
    return this.errorEmitter.on(listener);
  }

  /** First call opens the browser's device chooser, so it must run inside a click handler. */
  async connect(): Promise<void> {
    if (this.currentState !== 'disconnected') return;
    this.setError(null);
    this.setState('connecting');
    let choosing = false;
    try {
      if (!this.connection) {
        choosing = true;
        this.connection = await this.connector(this.request);
        choosing = false;
        this.unsubscribeDisconnect = this.connection.onDisconnected(() => this.handleLinkLoss());
      }
      await this.establish(this.connection);
      this.setState('connected');
    } catch (error) {
      // Drop the device: the next click opens the chooser again instead of retrying a device
      // that may be busy, out of range (e.g. still held by a page that was just reloaded) or
      // the wrong one (e.g. one of two Zwift Click pods).
      this.connection?.forget?.();
      this.connection?.disconnect();
      this.unsubscribeDisconnect?.();
      this.connection = null;
      this.setState('disconnected');
      // Closing the chooser is not an error worth showing. A NotFoundError after the chooser
      // (a missing service or characteristic) is.
      const chooserClosed = choosing && error instanceof DOMException && error.name === 'NotFoundError';
      if (!chooserClosed) this.setError(messageOf(error));
    }
  }

  async disconnect(): Promise<void> {
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    this.onLinkDown();
    this.connection?.disconnect();
    this.setState('disconnected');
  }

  /** Subscribes, requests control etc. Runs on every (re)connect. */
  protected abstract setup(connection: BleConnection): Promise<void>;

  /** Called whenever the link goes down (user or link loss). Reset protocol state here. */
  protected onLinkDown(): void {}

  protected setError(message: string | null): void {
    if (message === this.currentError) return;
    this.currentError = message;
    this.errorEmitter.emit(message);
  }

  /** Drops a link that is up but no longer works, and reconnects as after a link loss. */
  protected recycleLink(reason: string): void {
    if (this.currentState !== 'connected' || !this.connection) return;
    this.connection.note?.(`reconnecting: ${reason}`);
    this.connection.disconnect();
    this.handleLinkLoss();
  }

  private async establish(connection: BleConnection): Promise<void> {
    await connection.connect();
    await this.setup(connection);
    this.reconnectDelayMs = this.reconnect.initialDelayMs;
  }

  private handleLinkLoss(): void {
    this.onLinkDown();
    if (this.currentState === 'disconnected') return;
    this.setState('connecting');
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    this.cancelReconnect?.();
    this.cancelReconnect = this.clock.after(this.reconnectDelayMs, () => {
      this.cancelReconnect = undefined;
      void this.attemptReconnect();
    });
  }

  private async attemptReconnect(): Promise<void> {
    const connection = this.connection;
    if (!connection || this.currentState !== 'connecting') return;
    try {
      await this.establish(connection);
      if (this.currentState !== 'connecting') return; // user disconnected meanwhile
      this.setError(null);
      this.setState('connected');
    } catch (error) {
      if (this.currentState !== 'connecting') return;
      this.setError(`Reconnecting… (${messageOf(error)})`);
      this.reconnectDelayMs = Math.min(this.reconnect.maxDelayMs, this.reconnectDelayMs * this.reconnect.backoffFactor);
      this.scheduleReconnect();
    }
  }

  private setState(state: ConnectionState): void {
    if (state === this.currentState) return;
    this.currentState = state;
    this.stateEmitter.emit(state);
  }

  /** Releases listeners; the device can't be used afterwards. */
  dispose(): void {
    void this.disconnect();
    this.unsubscribeDisconnect?.();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
