import type { ControllerInput } from '../core/control/controllerInput';

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
}

/** Keyboard fallback for the Click (SPEC §5.3). Returns a function that removes the listeners. */
export function installKeyboard(target: Window, input: ControllerInput): () => void {
  const down = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    if (input.keyDown(event.code, event.repeat)) event.preventDefault();
  };
  const up = (event: KeyboardEvent) => {
    if (input.keyUp(event.code)) event.preventDefault();
  };
  const blur = () => input.releaseAll();
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  target.addEventListener('blur', blur);
  return () => {
    target.removeEventListener('keydown', down);
    target.removeEventListener('keyup', up);
    target.removeEventListener('blur', blur);
  };
}
