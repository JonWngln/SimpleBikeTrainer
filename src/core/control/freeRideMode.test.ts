import { describe, expect, it } from 'vitest';
import type { ShiftingMode } from '../settings/riderSettings';
import { Emitter } from '../util/emitter';
import { FreeRideModes, type ShiftingModeSetting } from './freeRideMode';
import { WattLock } from './wattLock';

function setup(initial: ShiftingMode = 'virtual') {
  const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 212);
  let mode = initial;
  const changes = new Emitter<void>();
  const setting: ShiftingModeSetting = {
    subscribe: (listener) => changes.on(listener),
    get: () => mode,
    set: (next) => {
      mode = next;
      changes.emit();
    },
  };
  const modes = new FreeRideModes(wattLock, setting);
  return { modes, wattLock, mode: () => mode };
}

describe('FreeRideModes', () => {
  it('cycles virtual → manual → watt lock → virtual', () => {
    const { modes, wattLock, mode } = setup();
    const seen = [modes.getSnapshot()];
    for (let i = 0; i < 3; i++) {
      modes.cycle();
      seen.push(modes.getSnapshot());
    }
    expect(seen).toEqual(['virtual', 'manual', 'wattLock', 'virtual']);
    expect(mode()).toBe('virtual');
    expect(wattLock.getSnapshot().enabled).toBe(false);
  });

  it('takes over the current power when the watt lock is selected', () => {
    const { modes, wattLock } = setup('manual');
    modes.select('wattLock');
    expect(wattLock.getSnapshot()).toEqual({ enabled: true, targetW: 210 });
  });

  it('returns to the remembered shifting mode when the watt lock goes off elsewhere', () => {
    const { modes, wattLock } = setup('manual');
    modes.select('wattLock');
    wattLock.disable();
    expect(modes.getSnapshot()).toBe('manual');
  });

  it('selects a shifting mode directly from the watt lock', () => {
    const { modes, wattLock, mode } = setup('virtual');
    modes.select('wattLock');
    modes.select('manual');
    expect(modes.getSnapshot()).toBe('manual');
    expect(mode()).toBe('manual');
    expect(wattLock.getSnapshot().enabled).toBe(false);
  });

  it('notifies on watt lock and shifting mode changes', () => {
    const { modes } = setup();
    let calls = 0;
    modes.subscribe(() => calls++);
    modes.select('manual');
    modes.select('wattLock');
    expect(calls).toBe(2);
  });
});
