import type { Unsubscribe } from '../util/emitter';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface Device {
  readonly name: string;
  readonly state: ConnectionState;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe;
}

export interface TrainerData {
  /** Epoch milliseconds when the measurement was received. */
  timestamp: number;
  powerW: number;
  cadenceRpm: number;
}

export interface Trainer extends Device {
  onData(listener: (data: TrainerData) => void): Unsubscribe;
  /**
   * Put the trainer into ERG mode holding `watts`, or release ERG control with `null`.
   * All riding modes in SBT drive the trainer through ERG (see SPEC §3).
   */
  setErgTarget(watts: number | null): Promise<void>;
}

export interface HeartRateData {
  timestamp: number;
  bpm: number;
}

export interface HeartRateMonitor extends Device {
  onData(listener: (data: HeartRateData) => void): Unsubscribe;
}

/** Physical buttons of the Zwift Click v2 right pod. Mapping to actions is config (SPEC §5.3). */
export type ControllerButton = 'plus' | 'a' | 'b' | 'y' | 'z';

export interface ButtonEvent {
  timestamp: number;
  button: ControllerButton;
  /** true on press, false on release. Gestures (long press) are derived later from these edges. */
  pressed: boolean;
}

export interface Controller extends Device {
  onButton(listener: (event: ButtonEvent) => void): Unsubscribe;
}
