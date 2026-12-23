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
  /** Bumped to make a reconnect attempt that is still running give up. */
  private attempt = 0;
  private isReconnecting = false;
  private isStuck = false;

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

  /** True while a lost link is being restored, as opposed to a first connect. */
  get reconnecting(): boolean {
    return this.isReconnecting;
  }

  /** True when the device probably won't come back by itself, so the user should reselect() it. */
  get needsReselect(): boolean {
    return this.isStuck || (this.isReconnecting && this.currentError !== null);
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
    const attempt = this.stopReconnect();
    this.setError(null);
    this.setState('connecting');
    let choosing = false;
    try {
      if (!this.connection) {
        choosing = true;
        this.adopt(await this.connector(this.request));
        choosing = false;
        if (attempt !== this.attempt) return; // cancelled while the chooser was open
      }
      if (this.connection) await this.establish(this.connection);
      if (attempt !== this.attempt) return; // cancelled meanwhile
      this.setState('connected');
    } catch (error) {
      if (attempt !== this.attempt) return; // cancelled; keep the device for the next connect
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
      if (!(choosing && chooserClosed(error))) this.setError(messageOf(error));
    }
  }

  /**
   * Opens the browser's chooser to bring back a lost or stuck device; must run inside a click
   * handler. Closing the chooser resumes the automatic reconnect.
   */
  async reselect(): Promise<void> {
    if (!this.connection || this.currentState === 'disconnected') return;
    if (this.currentState === 'connecting' && !this.isReconnecting) return;
    const attempt = this.stopReconnect();
    this.connection.disconnect();
    this.isStuck = false;
    this.onLinkDown();
    this.setState('connecting', true);
    try {
      const chosen = await this.connector({ ...this.request, chooseAgain: true });
      if (attempt !== this.attempt) return; // disconnected meanwhile
      this.adopt(chosen);
    } catch (error) {
      if (attempt !== this.attempt) return;
      this.setError(chooserClosed(error) ? 'Reconnecting… (no device chosen)' : `Reconnecting… (${messageOf(error)})`);
      this.scheduleReconnect();
      return;
    }
    await this.attemptReconnect();
  }

  async disconnect(): Promise<void> {
    this.stopReconnect();
    this.isStuck = false;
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

  /** Whether a dropped link can be restored without the user (see BleConnection.canRediscover). */
  protected get canRecycle(): boolean {
    return this.connection?.canRediscover ?? false;
  }

  /** Reports a link that is up but probably no longer works; null when it works after all. */
  protected setStuck(message: string | null): void {
    if (message === null && !this.isStuck) return;
    this.isStuck = message !== null;
    this.setError(message);
  }

  /** Drops a link that is up but no longer works, and reconnects as after a link loss. */
  protected recycleLink(reason: string): void {
    if (this.currentState !== 'connected' || !this.connection) return;
    this.connection.note?.(`reconnecting: ${reason}`);
    this.connection.disconnect();
    this.handleLinkLoss();
  }

  private adopt(connection: BleConnection): void {
    this.unsubscribeDisconnect?.();
    this.connection = connection;
    this.unsubscribeDisconnect = connection.onDisconnected(() => this.handleLinkLoss());
  }

  /** Cancels a scheduled reconnect and invalidates a running one. */
  private stopReconnect(): number {
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    return ++this.attempt;
  }

  private async establish(connection: BleConnection): Promise<void> {
    await connection.connect();
    await this.setup(connection);
    this.reconnectDelayMs = this.reconnect.initialDelayMs;
  }

  private handleLinkLoss(): void {
    this.onLinkDown();
    if (this.currentState === 'disconnected') return;
    if (this.currentState === 'connected') this.setStuck(null);
    this.setState('connecting', true);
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
    const attempt = this.stopReconnect();
    try {
      await this.establish(connection);
      if (attempt !== this.attempt) return; // disconnected or chosen again meanwhile
      this.setError(null);
      this.setState('connected');
    } catch (error) {
      if (attempt !== this.attempt) return;
      this.setError(`Reconnecting… (${messageOf(error)})`);
      this.reconnectDelayMs = Math.min(this.reconnect.maxDelayMs, this.reconnectDelayMs * this.reconnect.backoffFactor);
      this.scheduleReconnect();
    }
  }

  private setState(state: ConnectionState, reconnecting = false): void {
    if (state === this.currentState) return;
    this.isReconnecting = reconnecting;
    this.currentState = state;
    this.stateEmitter.emit(state);
  }

  /** Releases listeners; the device can't be used afterwards. */
  dispose(): void {
    void this.disconnect();
    this.unsubscribeDisconnect?.();
  }
}

/** Closing the chooser rejects with a NotFoundError. */
function chooserClosed(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
