import type { ButtonEvent, ControllerButton } from '../devices/types';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';

export type Gesture = 'short' | 'long';

export interface GestureEvent {
  button: ControllerButton;
  gesture: Gesture;
}

interface Held {
  hasLong: boolean;
  longFired: boolean;
  cancelTimer: Unsubscribe | undefined;
}

/**
 * Turns press/release edges into short and long presses (SPEC §5.3).
 * Buttons without a long-press action fire on press, so they feel instant. Buttons with one
 * fire "short" on release, or "long" once the hold reaches `longPressMs` (release then does nothing).
 */
export class ButtonGestures {
  private readonly held = new Map<ControllerButton, Held>();
  private readonly gestures = new Emitter<GestureEvent>();

  constructor(
    private readonly clock: Clock,
    private readonly longPressMs: number,
    /** Asked at press time, because the mapping depends on the current mode. */
    private readonly hasLong: (button: ControllerButton) => boolean,
  ) {}

  onGesture(listener: (event: GestureEvent) => void): Unsubscribe {
    return this.gestures.on(listener);
  }

  handle({ button, pressed }: Pick<ButtonEvent, 'button' | 'pressed'>): void {
    if (pressed) this.press(button);
    else this.release(button);
  }

  /** Forget held buttons without firing, e.g. when the window loses focus. */
  releaseAll(): void {
    for (const held of this.held.values()) held.cancelTimer?.();
    this.held.clear();
  }

  private press(button: ControllerButton): void {
    if (this.held.has(button)) return;
    const hasLong = this.hasLong(button);
    const held: Held = { hasLong, longFired: false, cancelTimer: undefined };
    this.held.set(button, held);
    if (!hasLong) {
      this.gestures.emit({ button, gesture: 'short' });
      return;
    }
    held.cancelTimer = this.clock.after(this.longPressMs, () => {
      held.cancelTimer = undefined;
      held.longFired = true;
      this.gestures.emit({ button, gesture: 'long' });
    });
  }

  private release(button: ControllerButton): void {
    const held = this.held.get(button);
    if (!held) return;
    this.held.delete(button);
    held.cancelTimer?.();
    if (held.hasLong && !held.longFired) this.gestures.emit({ button, gesture: 'short' });
  }
}
