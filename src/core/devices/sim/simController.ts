import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { ButtonEvent, Controller, ControllerButton } from '../types';
import { SimDevice } from './simDevice';

/** Simulated controller: button edges are injected via press/release (e.g. from on-screen buttons). */
export class SimController extends SimDevice implements Controller {
  private readonly buttonEmitter = new Emitter<ButtonEvent>();

  constructor(private readonly clock: Clock) {
    super('Simulated controller');
  }

  onButton(listener: (event: ButtonEvent) => void): Unsubscribe {
    return this.buttonEmitter.on(listener);
  }

  press(button: ControllerButton): void {
    this.emit(button, true);
  }

  release(button: ControllerButton): void {
    this.emit(button, false);
  }

  private emit(button: ControllerButton, pressed: boolean): void {
    if (this.state !== 'connected') return;
    this.buttonEmitter.emit({ timestamp: this.clock.now(), button, pressed });
  }
}
