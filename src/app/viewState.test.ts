import { describe, expect, it } from 'vitest';
import { ViewState } from './viewState';

describe('ViewState', () => {
  it('switches orientation and 3D world independently and notifies', () => {
    const view = new ViewState({ headingUp: true, world: false });
    let notified = 0;
    view.subscribe(() => notified++);

    view.setWorld(true);
    expect(view.getSnapshot()).toEqual({ headingUp: true, world: true });
    view.toggleHeadingUp();
    expect(view.getSnapshot()).toEqual({ headingUp: false, world: true });
    view.setWorld(false);
    expect(view.getSnapshot()).toEqual({ headingUp: false, world: false });
    expect(notified).toBe(3);
  });
});
