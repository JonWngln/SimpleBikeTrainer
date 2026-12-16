import type { Controller, ControllerButton } from '../devices/types';
import type { Clock } from '../time/clock';
import type { Unsubscribe } from '../util/emitter';
import { ButtonGestures } from './buttonGestures';
import type { ButtonMapping, ControlMode, RideAction } from './buttonMapping';

/**
 * Routes the Click's buttons and the keyboard through one gesture detector and the
 * config mapping into ride actions.
 */
export class ControllerInput {
  private readonly gestures: ButtonGestures;
  private unsubscribeController: Unsubscribe | undefined;

  constructor(
    clock: Clock,
    private readonly mapping: ButtonMapping,
    private readonly mode: () => ControlMode,
    private readonly perform: (action: RideAction) => void,
  ) {
    this.gestures = new ButtonGestures(clock, mapping.longPressMs, (button) => this.binding(button)?.long !== undefined);
    this.gestures.onGesture(({ button, gesture }) => {
      const action = this.binding(button)?.[gesture];
      if (action) this.perform(action);
    });
  }

  /** Listen to this controller's buttons (replaces the previous one). */
  attach(controller: Controller | null): void {
    this.unsubscribeController?.();
    this.gestures.releaseAll();
    this.unsubscribeController = controller?.onButton((event) => this.gestures.handle(event));
  }

  /** Returns true if the key is mapped (the caller should then preventDefault). Auto-repeat is ignored. */
  keyDown(code: string, repeat: boolean): boolean {
    const button = this.mapping.keyboard.buttons[code];
    if (button) {
      if (!repeat) this.gestures.handle({ button, pressed: true });
      return true;
    }
    const action = this.mapping.keyboard.actions[code];
    if (action) {
      if (!repeat) this.perform(action);
      return true;
    }
    return false;
  }

  keyUp(code: string): boolean {
    const button = this.mapping.keyboard.buttons[code];
    if (!button) return false;
    this.gestures.handle({ button, pressed: false });
    return true;
  }

  /** E.g. when the window loses focus mid-press. */
  releaseAll(): void {
    this.gestures.releaseAll();
  }

  private binding(button: ControllerButton) {
    return this.mapping.modes[this.mode()][button];
  }
}
