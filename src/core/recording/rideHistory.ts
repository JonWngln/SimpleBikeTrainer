import type { SbtDatabase } from '../storage/db';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { summarize } from './summary';
import type { RideCheckpoint, RideData, RideRecord } from './types';

export interface NewRide extends Omit<RideRecord, 'id' | 'summary' | 'sampleCount'>, Omit<RideData, 'rideId'> {}

/** Finished rides in IndexedDB (SPEC §9). */
export class RideHistory {
  private readonly changes = new Emitter<void>();

  constructor(private readonly db: SbtDatabase) {}

  /** Fires after a ride was added or deleted. */
  onChange(listener: () => void): Unsubscribe {
    return this.changes.on(listener);
  }

  /** Newest first. */
  async list(): Promise<RideRecord[]> {
    return this.db.rides.orderBy('startedAt').reverse().toArray();
  }

  async get(id: number): Promise<{ ride: RideRecord; data: RideData } | null> {
    const [ride, data] = await Promise.all([this.db.rides.get(id), this.db.rideData.get(id)]);
    return ride && data ? { ride, data } : null;
  }

  async add(ride: NewRide): Promise<RideRecord> {
    const { samples, laps, ...meta } = ride;
    const summary = summarize(samples, (ride.endedAt - ride.startedAt) / 1000);
    const record = await this.db.transaction('rw', this.db.rides, this.db.rideData, async () => {
      const id = await this.db.rides.add({ ...meta, summary, sampleCount: samples.length } as RideRecord);
      await this.db.rideData.put({ rideId: id, samples, laps });
      return { ...meta, id, summary, sampleCount: samples.length };
    });
    this.changes.emit();
    return record;
  }

  /** Changes a ride's metadata (not its samples). */
  async update(id: number, patch: Partial<Omit<RideRecord, 'id'>>): Promise<void> {
    await this.db.rides.update(id, patch);
    this.changes.emit();
  }

  async remove(id: number): Promise<void> {
    await this.db.transaction('rw', this.db.rides, this.db.rideData, async () => {
      await this.db.rides.delete(id);
      await this.db.rideData.delete(id);
    });
    this.changes.emit();
  }

  // --- Checkpoint of the ride in progress ------------------------------------------------

  async saveCheckpoint(checkpoint: Omit<RideCheckpoint, 'key'>): Promise<void> {
    await this.db.checkpoints.put({ ...checkpoint, key: 'current' });
  }

  async loadCheckpoint(): Promise<RideCheckpoint | null> {
    return (await this.db.checkpoints.get('current')) ?? null;
  }

  async clearCheckpoint(): Promise<void> {
    await this.db.checkpoints.delete('current');
  }
}
