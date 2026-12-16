import type { RideSnapshot } from '../src/core/engine/rideEngine';
import { Emitter } from '../src/core/util/emitter';

export const baseRide: RideSnapshot = {
  status: 'idle',
  autoPaused: false,
  startedAt: null,
  elapsedTimeS: 0,
  movingTimeS: 0,
  distanceM: 0,
  speedMps: 0,
  powerW: 0,
  powerAvgW: 0,
  averagePowerW: 0,
  averageSpeedMps: 0,
  elevationGainM: 0,
  cadenceRpm: 90,
  heartRateBpm: null,
  sampleCount: 0,
  manualLap: 1,
  route: null,
};

/** A ride engine stand-in whose snapshot tests set directly. */
export class FakeRide {
  private snapshot = baseRide;
  private readonly changes = new Emitter<RideSnapshot>();
  subscribe = (listener: () => void) => this.changes.on(listener);
  getSnapshot = () => this.snapshot;
  set(patch: Partial<RideSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.changes.emit(this.snapshot);
  }
  /** Rides on for `seconds` of moving time, one engine tick per second. */
  ride(seconds: number) {
    for (let i = 0; i < seconds; i++) this.set({ movingTimeS: this.snapshot.movingTimeS + 1 });
  }
}
