import { describe, expect, it } from 'vitest';
import type { Trainer } from '../devices/types';
import { WattLock, type WattLockConfig } from './wattLock';

const config: WattLockConfig = { stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 };

function fakeTrainer() {
  const targets: (number | null)[] = [];
  const trainer = { setErgTarget: async (w: number | null) => void targets.push(w) } as unknown as Trainer;
  return { trainer, targets };
}

describe('WattLock', () => {
  it('starts off and releases ERG on the attached trainer', () => {
    const { trainer, targets } = fakeTrainer();
    const lock = new WattLock(config, () => 200);
    lock.setTrainer(trainer);
    expect(lock.getSnapshot().enabled).toBe(false);
    expect(targets).toEqual([null]);
  });

  it('takes over the current power, rounded, when switched on', () => {
    const { trainer, targets } = fakeTrainer();
    const lock = new WattLock(config, () => 213);
    lock.setTrainer(trainer);
    lock.toggle();
    expect(lock.getSnapshot()).toEqual({ enabled: true, targetW: 215 });
    expect(targets.at(-1)).toBe(215);
  });

  it('falls back to a default when not pedaling', () => {
    const lock = new WattLock(config, () => 0);
    lock.enable();
    expect(lock.getSnapshot().targetW).toBe(150);
  });

  it('steps in ±5 W and ±50 W, clamped to the range', () => {
    const { trainer, targets } = fakeTrainer();
    const lock = new WattLock(config, () => 200);
    lock.setTrainer(trainer);
    lock.enable();
    lock.step(1);
    lock.step(-3);
    lock.largeStep(1);
    expect(lock.getSnapshot().targetW).toBe(240);
    lock.largeStep(-10);
    expect(lock.getSnapshot().targetW).toBe(50);
    lock.step(-1); // already at min: no new command
    expect(targets).toEqual([null, 200, 205, 190, 240, 50]);
  });

  it('ignores steps while off and releases ERG when switched off', () => {
    const { trainer, targets } = fakeTrainer();
    const lock = new WattLock(config, () => 200);
    lock.setTrainer(trainer);
    lock.step(1);
    lock.enable(300);
    lock.toggle();
    expect(lock.getSnapshot()).toEqual({ enabled: false, targetW: 300 });
    expect(targets).toEqual([null, 300, null]);
  });

  it('applies the current lock to a newly attached trainer', () => {
    const lock = new WattLock(config, () => 0);
    lock.enable(250);
    const { trainer, targets } = fakeTrainer();
    lock.setTrainer(trainer);
    expect(targets).toEqual([250]);
  });

  it('notifies subscribers', () => {
    const lock = new WattLock(config, () => 100);
    let calls = 0;
    lock.subscribe(() => calls++);
    lock.toggle();
    lock.step(1);
    lock.toggle();
    expect(calls).toBe(3);
  });
});
