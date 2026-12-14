import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { ConnectionState, Device } from '../types';

/** Shared connection-state handling for simulated devices. Connecting is instant. */
export abstract class SimDevice implements Device {
  private currentState: ConnectionState = 'disconnected';
  private readonly stateEmitter = new Emitter<ConnectionState>();

  protected constructor(readonly name: string) {}

  get state(): ConnectionState {
    return this.currentState;
  }

  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe {
    return this.stateEmitter.on(listener);
  }

  async connect(): Promise<void> {
    if (this.currentState === 'connected') return;
    this.onConnect();
    this.setState('connected');
  }

  async disconnect(): Promise<void> {
    if (this.currentState === 'disconnected') return;
    this.onDisconnect();
    this.setState('disconnected');
  }

  protected onConnect(): void {}
  protected onDisconnect(): void {}

  private setState(state: ConnectionState): void {
    this.currentState = state;
    this.stateEmitter.emit(state);
  }
}
