import { describe, expect, it } from 'vitest';
import type { ControllerButton } from '../devices/types';
import { ManualClock } from '../time/clock';
import { ButtonGestures, type GestureEvent } from './buttonGestures';

function setup(withLong: ControllerButton[] = ['plus', 'b']) {
  const clock = new ManualClock(0);
  const gestures = new ButtonGestures(clock, 500, (button) => withLong.includes(button));
  const events: string[] = [];
  gestures.onGesture((e: GestureEvent) => events.push(`${e.button}:${e.gesture}`));
  return { clock, gestures, events };
}

describe('ButtonGestures', () => {
  it('fires buttons without a long action immediately on press', () => {
    const { gestures, events } = setup();
    gestures.handle({ button: 'a', pressed: true });
    expect(events).toEqual(['a:short']);
    gestures.handle({ button: 'a', pressed: false });
    expect(events).toEqual(['a:short']);
  });

  it('fires short on release before the threshold', () => {
    const { clock, gestures, events } = setup();
    gestures.handle({ button: 'plus', pressed: true });
    clock.advance(300);
    expect(events).toEqual([]);
    gestures.handle({ button: 'plus', pressed: false });
    expect(events).toEqual(['plus:short']);
  });

  it('fires long once at the threshold and nothing on release', () => {
    const { clock, gestures, events } = setup();
    gestures.handle({ button: 'b', pressed: true });
    clock.advance(2000);
    gestures.handle({ button: 'b', pressed: false });
    expect(events).toEqual(['b:long']);
  });

  it('ignores repeated presses and stray releases', () => {
    const { gestures, events } = setup();
    gestures.handle({ button: 'z', pressed: true });
    gestures.handle({ button: 'z', pressed: true });
    gestures.handle({ button: 'y', pressed: false });
    expect(events).toEqual(['z:short']);
  });

  it('tracks buttons independently', () => {
    const { clock, gestures, events } = setup();
    gestures.handle({ button: 'plus', pressed: true });
    clock.advance(200);
    gestures.handle({ button: 'b', pressed: true });
    clock.advance(400); // plus held 600 ms, b 400 ms
    gestures.handle({ button: 'b', pressed: false });
    gestures.handle({ button: 'plus', pressed: false });
    expect(events).toEqual(['plus:long', 'b:short']);
  });

  it('releaseAll drops held buttons without firing', () => {
    const { clock, gestures, events } = setup();
    gestures.handle({ button: 'plus', pressed: true });
    gestures.releaseAll();
    clock.advance(1000);
    gestures.handle({ button: 'plus', pressed: false });
    expect(events).toEqual([]);
  });
});
