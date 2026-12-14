import { describe, expect, it } from 'vitest';
import { WattLock, type WattLockConfig } from './wattLock';

const config: WattLockConfig = { stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 };

describe('WattLock', () => {
  it('starts off', () => {
    expect(new WattLock(config, () => 200).getSnapshot().enabled).toBe(false);
  });

  it('takes over the current power, rounded, when switched on', () => {
    const lock = new WattLock(config, () => 213);
    lock.toggle();
    expect(lock.getSnapshot()).toEqual({ enabled: true, targetW: 215 });
  });

  it('falls back to a default when not pedaling', () => {
    const lock = new WattLock(config, () => 0);
    lock.enable();
    expect(lock.getSnapshot().targetW).toBe(150);
  });

  it('steps in ±5 W and ±50 W, clamped to the range', () => {
    const lock = new WattLock(config, () => 200);
    lock.enable();
    lock.step(1);
    lock.step(-3);
    lock.largeStep(1);
    expect(lock.getSnapshot().targetW).toBe(240);
    lock.largeStep(-10);
    expect(lock.getSnapshot().targetW).toBe(50);
  });

  it('ignores steps while off and keeps the last target when switched off', () => {
    const lock = new WattLock(config, () => 200);
    lock.step(1);
    lock.enable(300);
    lock.toggle();
    expect(lock.getSnapshot()).toEqual({ enabled: false, targetW: 300 });
  });

  it('notifies subscribers only on changes', () => {
    const lock = new WattLock(config, () => 100);
    let calls = 0;
    lock.subscribe(() => calls++);
    lock.toggle();
    lock.step(1);
    lock.largeStep(-10);
    lock.step(-1); // already at min
    lock.toggle();
    expect(calls).toBe(4);
  });
});
