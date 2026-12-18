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

/** Road parameters for a trainer's simulation mode (FTMS Indoor Bike Simulation). */
export interface TrainerSimulation {
  windSpeedMps: number;
  gradePct: number;
  crr: number;
  /** Wind resistance coefficient (0.5 · ρ · CdA) in kg/m. */
  cwKgPerM: number;
}

/**
 * How the trainer sets its resistance (SPEC §5.1):
 * - `erg`: hold `watts` regardless of cadence (workouts, virtual shifting, watt lock);
 * - `simulation`: resist like the given road, so the bike's own gears matter (manual shifting);
 * - `released`: no control from SBT (outside a ride or paused); the trainer rides like a flat road.
 */
export type ResistanceCommand =
  | { kind: 'erg'; watts: number }
  | { kind: 'simulation'; simulation: TrainerSimulation }
  | { kind: 'released' };

export interface Trainer extends Device {
  onData(listener: (data: TrainerData) => void): Unsubscribe;
  /** Applies the command now, or on connect; the latest command is re-applied after a reconnect. */
  setResistance(command: ResistanceCommand): Promise<void>;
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
