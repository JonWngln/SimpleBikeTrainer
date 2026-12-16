import type { RideEngine, RideStatus } from '../engine/rideEngine';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import type { RideHistory } from './rideHistory';
import type { RideCheckpoint } from './types';

export interface RecorderConfig {
  /** How often the ride in progress is saved (SPEC §9: every 5–10 s). */
  checkpointIntervalS: number;
}

export interface RouteInfo {
  id: number | null;
  name: string | null;
}

export interface RecorderState {
  /** A ride interrupted by a crash or closed tab, waiting to be resumed, saved or discarded. */
  interrupted: RideCheckpoint | null;
  /** Id of the ride saved when the last ride finished. */
  lastSavedRideId: number | null;
  /** Last storage error, shown to the user. */
  error: string | null;
}

type Engine = Pick<RideEngine, 'subscribe' | 'getSnapshot' | 'getSamples' | 'getLapMarks' | 'restore'>;

/** Default name of a saved ride. */
export function rideName(routeName: string | null): string {
  return routeName ? `Virtual ride: ${routeName}` : 'Virtual ride';
}

/**
 * Saves the ride in progress every few seconds and moves it into the history when it
 * finishes (SPEC §9). On startup it offers an interrupted ride for resuming or saving.
 */
export class RideRecorder {
  private state: RecorderState = { interrupted: null, lastSavedRideId: null, error: null };
  private readonly changes = new Emitter<RecorderState>();
  private lastStatus: RideStatus;
  private route: RouteInfo = { id: null, name: null };
  private stopCheckpoints: Unsubscribe | undefined;
  /** Storage writes run one after another, so a late checkpoint can't follow the final save. */
  private queue: Promise<void> = Promise.resolve();
  private readonly unsubscribe: Unsubscribe;

  constructor(
    private readonly engine: Engine,
    private readonly clock: Clock,
    private readonly history: RideHistory,
    private readonly config: RecorderConfig,
    private readonly routeInfo: () => Promise<RouteInfo>,
  ) {
    this.lastStatus = engine.getSnapshot().status;
    this.unsubscribe = engine.subscribe(() => this.onEngine());
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): RecorderState => this.state;

  /** Loads an interrupted ride, if any. Call once on startup. */
  async init(): Promise<void> {
    await this.run(async () => {
      const checkpoint = await this.history.loadCheckpoint();
      if (checkpoint && checkpoint.samples.length > 0) this.set({ interrupted: checkpoint });
      else if (checkpoint) await this.history.clearCheckpoint();
    });
  }

  /** Continues the interrupted ride. Select its route in the engine first. */
  resumeInterrupted(): boolean {
    const checkpoint = this.state.interrupted;
    if (!checkpoint) return false;
    this.route = { id: checkpoint.routeId, name: checkpoint.routeName };
    this.set({ interrupted: null });
    // restore() makes the engine report 'paused', which starts the checkpoints again.
    return this.engine.restore(checkpoint);
  }

  async saveInterrupted(): Promise<void> {
    const checkpoint = this.state.interrupted;
    if (!checkpoint) return;
    await this.run(async () => {
      const ride = await this.history.add({
        name: rideName(checkpoint.routeName),
        routeName: checkpoint.routeName,
        startedAt: checkpoint.startedAt,
        endedAt: checkpoint.savedAt,
        samples: checkpoint.samples,
        laps: checkpoint.laps,
      });
      await this.history.clearCheckpoint();
      this.set({ interrupted: null, lastSavedRideId: ride.id });
    });
  }

  async discardInterrupted(): Promise<void> {
    if (!this.state.interrupted) return;
    await this.run(async () => {
      await this.history.clearCheckpoint();
      this.set({ interrupted: null });
    });
  }

  /** Resolves when every pending storage write has finished. */
  async idle(): Promise<void> {
    let pending: Promise<void>;
    do {
      pending = this.queue;
      await pending;
    } while (pending !== this.queue);
  }

  dispose(): void {
    this.unsubscribe();
    this.stopCheckpoints?.();
  }

  private onEngine(): void {
    const { status } = this.engine.getSnapshot();
    const previous = this.lastStatus;
    this.lastStatus = status;
    if (status === previous) return;

    if (previous === 'idle' && (status === 'riding' || status === 'paused')) this.onStart(status === 'riding');
    if (status === 'finished') this.onFinish();
  }

  private onStart(fresh: boolean): void {
    if (fresh) {
      // Starting a new ride while an interrupted one waits: keep it rather than overwrite it.
      if (this.state.interrupted) void this.saveInterrupted();
      this.set({ lastSavedRideId: null });
      void this.routeInfo().then((info) => (this.route = info));
    }
    this.stopCheckpoints?.();
    this.stopCheckpoints = this.clock.every(this.config.checkpointIntervalS * 1000, () => this.checkpoint());
  }

  private checkpoint(): void {
    const snapshot = this.engine.getSnapshot();
    if (snapshot.startedAt === null || (snapshot.status !== 'riding' && snapshot.status !== 'paused')) return;
    const checkpoint = {
      savedAt: this.clock.now(),
      startedAt: snapshot.startedAt,
      routeId: this.route.id,
      routeName: this.route.name,
      snapshot,
      samples: [...this.engine.getSamples()],
      laps: [...this.engine.getLapMarks()],
    };
    void this.run(() => this.history.saveCheckpoint(checkpoint));
  }

  private onFinish(): void {
    this.stopCheckpoints?.();
    this.stopCheckpoints = undefined;
    const snapshot = this.engine.getSnapshot();
    const samples = [...this.engine.getSamples()];
    const laps = [...this.engine.getLapMarks()];
    const route = this.route;
    void this.run(async () => {
      if (samples.length > 0 && snapshot.startedAt !== null) {
        const ride = await this.history.add({
          name: rideName(route.name),
          routeName: route.name,
          startedAt: snapshot.startedAt,
          endedAt: this.clock.now(),
          samples,
          laps,
        });
        this.set({ lastSavedRideId: ride.id });
      }
      await this.history.clearCheckpoint();
    });
  }

  private run(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task).catch((error: unknown) => {
      this.set({ error: error instanceof Error ? error.message : String(error) });
    });
    this.queue = next;
    return next;
  }

  private set(patch: Partial<RecorderState>): void {
    this.state = { ...this.state, ...patch };
    this.changes.emit(this.state);
  }
}
