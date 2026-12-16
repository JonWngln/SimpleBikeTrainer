import { describe, expect, it } from 'vitest';
import type { RideStatus } from '../core/engine/rideEngine';
import { rideActionHandler } from './rideActions';

function targets(status: RideStatus = 'riding') {
  const calls: string[] = [];
  const log = (name: string) => (...args: unknown[]) => void calls.push(args.length ? `${name}(${args.join(',')})` : name);
  const handle = rideActionHandler({
    engine: { getSnapshot: () => ({ status }) as never, pause: log('pause'), resume: log('resume'), markLap: () => (calls.push('markLap'), true) },
    wattLock: { enable: log('enable'), disable: log('disable'), toggle: log('toggle'), step: log('step'), largeStep: log('largeStep') },
    shifting: { shift: log('shift'), shiftMany: log('shiftMany') },
    view: { toggleHeadingUp: log('toggleHeadingUp') },
    workout: { adjustIntensity: log('intensity'), skipStep: log('skip') },
  });
  return { handle, calls };
}

describe('rideActionHandler', () => {
  it('maps actions to shifting, watt lock, view and engine', () => {
    const { handle, calls } = targets();
    handle('shiftHarder');
    handle('shiftEasierMany');
    handle('wattLockOn');
    handle('wattDown');
    handle('wattUpLarge');
    handle('wattLockOff');
    handle('toggleMapOrientation');
    handle('markLap');
    expect(calls).toEqual(['shift(1)', 'shiftMany(-1)', 'enable', 'step(-1)', 'largeStep(1)', 'disable', 'toggleHeadingUp', 'markLap']);
  });

  it('maps workout actions', () => {
    const { handle, calls } = targets();
    handle('intensityUp');
    handle('intensityDown');
    handle('skipInterval');
    expect(calls).toEqual(['intensity(1)', 'intensity(-1)', 'skip']);
  });

  it('toggles pause only during a ride', () => {
    for (const [status, expected] of [
      ['riding', ['pause']],
      ['paused', ['resume']],
      ['idle', []],
    ] as const) {
      const { handle, calls } = targets(status);
      handle('togglePause');
      expect(calls).toEqual(expected);
    }
  });
});
