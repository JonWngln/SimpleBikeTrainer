import type { ControllerButton } from '../devices/types';
import type { Gesture } from './buttonGestures';

/** Everything a button or key can trigger. */
export const RIDE_ACTIONS = [
  'shiftHarder',
  'shiftEasier',
  'shiftHarderMany',
  'shiftEasierMany',
  'wattLockOn',
  'wattLockOff',
  'wattLockToggle',
  'cycleFreeRideMode',
  'wattUp',
  'wattDown',
  'wattUpLarge',
  'wattDownLarge',
  'toggleMapOrientation',
  'markLap',
  'togglePause',
  'intensityUp',
  'intensityDown',
  'skipInterval',
  'junctionLeft',
  'junctionRight',
] as const;

export type RideAction = (typeof RIDE_ACTIONS)[number];

/** Which column of the mapping table applies (SPEC §5.3); `shifting` is virtual shifting, `manual` manual shifting. */
export type ControlMode = 'shifting' | 'manual' | 'wattLock' | 'workout';

export type ButtonBinding = Partial<Record<Gesture, RideAction>>;

export interface ButtonMapping {
  longPressMs: number;
  modes: Record<ControlMode, Partial<Record<ControllerButton, ButtonBinding>>>;
  keyboard: {
    /** KeyboardEvent.code → controller button, so keys get the same short/long behaviour. */
    buttons: Record<string, ControllerButton>;
    /** KeyboardEvent.code → action, for keys without a button equivalent. */
    actions: Record<string, RideAction>;
  };
}

const BUTTONS: readonly string[] = ['plus', 'a', 'b', 'y', 'z'] satisfies ControllerButton[];
const MODES: readonly ControlMode[] = ['shifting', 'manual', 'wattLock', 'workout'];
const GESTURES: readonly string[] = ['short', 'long'] satisfies Gesture[];

export class ButtonMappingError extends Error {
  override name = 'ButtonMappingError';
}

/** Checks the JSON mapping, so a typo in buttons.json fails loudly at startup instead of silently doing nothing. */
export function parseButtonMapping(value: unknown): ButtonMapping {
  const fail = (message: string): never => {
    throw new ButtonMappingError(`buttons.json: ${message}`);
  };
  const object = (v: unknown, path: string): Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(`${path} must be an object`);
  const action = (v: unknown, path: string): RideAction =>
    typeof v === 'string' && (RIDE_ACTIONS as readonly string[]).includes(v) ? (v as RideAction) : fail(`${path}: unknown action "${String(v)}"`);
  const button = (v: unknown, path: string): ControllerButton =>
    typeof v === 'string' && BUTTONS.includes(v) ? (v as ControllerButton) : fail(`${path}: unknown button "${String(v)}"`);

  const root = object(value, 'root');
  const longPressMs = root.longPressMs;
  if (typeof longPressMs !== 'number' || !(longPressMs > 0)) fail('longPressMs must be a positive number');

  const modesIn = object(root.modes, 'modes');
  const modes = {} as ButtonMapping['modes'];
  for (const mode of MODES) {
    const bindingsIn = object(modesIn[mode], `modes.${mode}`);
    const bindings: Partial<Record<ControllerButton, ButtonBinding>> = {};
    for (const [name, bindingIn] of Object.entries(bindingsIn)) {
      const b = button(name, `modes.${mode}`);
      const binding: ButtonBinding = {};
      for (const [gesture, a] of Object.entries(object(bindingIn, `modes.${mode}.${name}`))) {
        if (!GESTURES.includes(gesture)) fail(`modes.${mode}.${name}: unknown gesture "${gesture}"`);
        binding[gesture as Gesture] = action(a, `modes.${mode}.${name}.${gesture}`);
      }
      bindings[b] = binding;
    }
    modes[mode] = bindings;
  }

  const keyboardIn = object(root.keyboard, 'keyboard');
  const buttons: Record<string, ControllerButton> = {};
  for (const [code, b] of Object.entries(object(keyboardIn.buttons, 'keyboard.buttons'))) buttons[code] = button(b, `keyboard.buttons.${code}`);
  const actions: Record<string, RideAction> = {};
  for (const [code, a] of Object.entries(object(keyboardIn.actions, 'keyboard.actions'))) actions[code] = action(a, `keyboard.actions.${code}`);

  return { longPressMs: longPressMs as number, modes, keyboard: { buttons, actions } };
}
