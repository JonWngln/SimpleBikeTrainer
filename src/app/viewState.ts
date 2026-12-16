import { Emitter, type Unsubscribe } from '../core/util/emitter';

export interface ViewSnapshot {
  headingUp: boolean;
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
    this.snapshot = { ...this.snapshot, headingUp: !this.snapshot.headingUp };
    this.changes.emit(this.snapshot);
  }
}
