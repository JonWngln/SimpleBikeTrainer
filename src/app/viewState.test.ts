import { describe, expect, it } from 'vitest';
import { ViewState } from './viewState';

describe('ViewState', () => {
  it('toggles orientation and 3D independently and notifies', () => {
    const view = new ViewState({ headingUp: true, threeD: false, world: false });
    let notified = 0;
    view.subscribe(() => notified++);

    view.toggleThreeD();
    expect(view.getSnapshot()).toEqual({ headingUp: true, threeD: true, world: false });
    view.toggleHeadingUp();
    expect(view.getSnapshot()).toEqual({ headingUp: false, threeD: true, world: false });
    view.toggleThreeD();
    expect(view.getSnapshot()).toEqual({ headingUp: false, threeD: false, world: false });
    expect(notified).toBe(3);
  });

  it('switches the 3D world without losing the map settings', () => {
    const view = new ViewState({ headingUp: false, threeD: true, world: false });
    view.setWorld(true);
    expect(view.getSnapshot()).toEqual({ headingUp: false, threeD: true, world: true });
    view.setWorld(false);
    expect(view.getSnapshot()).toEqual({ headingUp: false, threeD: true, world: false });
  });
});
