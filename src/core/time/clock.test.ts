import { describe, expect, it } from 'vitest';
import { ManualClock } from './clock';

describe('ManualClock', () => {
  it('fires timers in chronological order and sets now() to the firing time', () => {
    const clock = new ManualClock(1000);
    const fired: string[] = [];
    clock.every(300, () => fired.push(`a@${clock.now()}`));
    clock.every(500, () => fired.push(`b@${clock.now()}`));

    clock.advance(1000);

    expect(fired).toEqual(['a@1300', 'b@1500', 'a@1600', 'a@1900', 'b@2000']);
    expect(clock.now()).toBe(2000);
  });

  it('stops firing after unsubscribe', () => {
    const clock = new ManualClock();
    let count = 0;
    const stop = clock.every(100, () => count++);
    clock.advance(250);
    stop();
    clock.advance(1000);
    expect(count).toBe(2);
  });
});
