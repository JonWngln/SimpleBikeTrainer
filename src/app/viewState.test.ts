import { describe, expect, it } from 'vitest';
import { ViewState } from './viewState';

describe('ViewState', () => {
  it('toggles orientation and 3D independently and notifies', () => {
    const view = new ViewState({ headingUp: true, threeD: false });
    let notified = 0;
    view.subscribe(() => notified++);

    view.toggleThreeD();
    expect(view.getSnapshot()).toEqual({ headingUp: true, threeD: true });
    view.toggleHeadingUp();
    expect(view.getSnapshot()).toEqual({ headingUp: false, threeD: true });
    view.toggleThreeD();
    expect(view.getSnapshot()).toEqual({ headingUp: false, threeD: false });
    expect(notified).toBe(3);
  });
});
