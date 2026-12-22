import { Emitter, type Unsubscribe } from '../core/util/emitter';

export interface ViewSnapshot {
  headingUp: boolean;
  /** Third-person 3D view with terrain instead of the top-down map. */
  threeD: boolean;
  /** Experimental 3D world instead of the map; wins over `threeD`. */
  world: boolean;
}

/** UI state that controller buttons can change (map orientation, SPEC §5.3 Y button). */
export class ViewState {
  private snapshot: ViewSnapshot;
  private readonly changes = new Emitter<ViewSnapshot>();

  constructor(initial: ViewSnapshot) {
    this.snapshot = initial;
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): ViewSnapshot => this.snapshot;

  toggleHeadingUp(): void {
    this.update({ headingUp: !this.snapshot.headingUp });
  }

  toggleThreeD(): void {
    this.update({ threeD: !this.snapshot.threeD });
  }

  setWorld(world: boolean): void {
    this.update({ world });
  }

  private update(patch: Partial<ViewSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.changes.emit(this.snapshot);
  }
}
