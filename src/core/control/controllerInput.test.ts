import { describe, expect, it } from 'vitest';
import buttonsJson from '../../config/buttons.json';
import { SimController } from '../devices/sim/simController';
import { ManualClock } from '../time/clock';
import { ButtonMappingError, parseButtonMapping, type ControlMode, type RideAction } from './buttonMapping';
import { ControllerInput } from './controllerInput';

const mapping = parseButtonMapping(buttonsJson);

async function setup(initialMode: ControlMode = 'shifting') {
  const clock = new ManualClock(0);
  let mode = initialMode;
  const actions: RideAction[] = [];
  const input = new ControllerInput(clock, mapping, () => mode, (a) => actions.push(a));
  const controller = new SimController(clock);
  await controller.connect();
  input.attach(controller);
  const tap = (button: Parameters<SimController['press']>[0], holdMs = 100) => {
    controller.press(button);
    clock.advance(holdMs);
    controller.release(button);
  };
  return { clock, input, controller, actions, tap, setMode: (m: ControlMode) => (mode = m) };
}

describe('shipped button mapping (SPEC §5.3)', () => {
  it('shifts with + / B, several gears on long press', async () => {
    const { tap, actions } = await setup();
    tap('plus');
    tap('b');
    tap('plus', 800);
    tap('b', 800);
    expect(actions).toEqual(['shiftHarder', 'shiftEasier', 'shiftHarderMany', 'shiftEasierMany']);
  });

  it('A cycles the free-ride mode; in watt lock mode + / B change watts', async () => {
    const { tap, actions, setMode } = await setup();
    tap('a');
    setMode('manual');
    tap('a');
    setMode('wattLock');
    tap('plus');
    tap('b', 800);
    tap('a');
    expect(actions).toEqual(['cycleFreeRideMode', 'cycleFreeRideMode', 'wattUp', 'wattDownLarge', 'cycleFreeRideMode']);
  });

  it('+ / B do nothing in manual shifting (the rider shifts on the bike)', async () => {
    const { tap, actions } = await setup('manual');
    tap('plus');
    tap('b', 800);
    expect(actions).toEqual([]);
  });

  it('Y toggles the map orientation, Z marks a lap, in every free-ride mode', async () => {
    const { tap, actions, setMode } = await setup();
    for (const mode of ['shifting', 'manual', 'wattLock'] as const) {
      setMode(mode);
      tap('y');
      tap('z');
    }
    expect(actions).toEqual(Array(3).fill(['toggleMapOrientation', 'markLap']).flat());
  });

  it('maps the keyboard: arrows like + / B, W like A, Space pauses', async () => {
    const { input, clock, actions } = await setup();
    expect(input.keyDown('ArrowUp', false)).toBe(true);
    expect(input.keyDown('ArrowUp', true)).toBe(true); // auto-repeat ignored
    clock.advance(100);
    expect(input.keyUp('ArrowUp')).toBe(true);
    input.keyDown('ArrowDown', false);
    clock.advance(700);
    input.keyUp('ArrowDown');
    input.keyDown('KeyW', false);
    input.keyUp('KeyW');
    input.keyDown('Space', false);
    expect(input.keyDown('KeyQ', false)).toBe(false);
    expect(actions).toEqual(['shiftHarder', 'shiftEasierMany', 'cycleFreeRideMode', 'togglePause']);
  });

  it('stops listening to a detached controller', async () => {
    const { input, tap, actions } = await setup();
    input.attach(null);
    tap('plus');
    expect(actions).toEqual([]);
  });
});

describe('parseButtonMapping', () => {
  it('rejects unknown actions, buttons and gestures', () => {
    const broken = (patch: (m: typeof buttonsJson) => void) => {
      const copy = structuredClone(buttonsJson) as typeof buttonsJson;
      patch(copy);
      return () => parseButtonMapping(copy);
    };
    expect(broken((m) => ((m.modes.shifting.plus as Record<string, string>).short = 'shiftHarderr'))).toThrow(ButtonMappingError);
    expect(broken((m) => ((m.modes.shifting as Record<string, unknown>).x = { short: 'markLap' }))).toThrow(/unknown button/);
    expect(broken((m) => ((m.modes.shifting.z as Record<string, string>).double = 'markLap'))).toThrow(/unknown gesture/);
    expect(broken((m) => ((m.keyboard.buttons as Record<string, string>).KeyQ = 'left'))).toThrow(/unknown button/);
    expect(broken((m) => ((m as { longPressMs: number }).longPressMs = 0))).toThrow(/longPressMs/);
  });
});
