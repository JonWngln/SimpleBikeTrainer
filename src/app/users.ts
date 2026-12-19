import type { UserRegistry } from '../core/users/userRegistry';

/**
 * Set once a user is chosen in this tab. sessionStorage survives reloads and the same-tab Strava
 * OAuth redirect but not a new tab or browser restart, which is when "Who's riding?" asks again.
 */
const CHOSEN_KEY = 'sbt.userChosen';

export function chosenInThisTab(storage: Pick<Storage, 'getItem'>): boolean {
  return storage.getItem(CHOSEN_KEY) !== null;
}

export function markChosen(storage: Pick<Storage, 'setItem'>): void {
  storage.setItem(CHOSEN_KEY, '1');
}

/** Makes another user active and reloads, so no state of the previous user survives (SPEC §2.1). */
export async function switchUser(users: UserRegistry, id: number, win: Pick<Window, 'sessionStorage' | 'location'> = window): Promise<void> {
  await users.setActive(id);
  markChosen(win.sessionStorage);
  win.location.reload();
}
