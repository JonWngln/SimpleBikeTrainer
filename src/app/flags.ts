/**
 * Developer flags from the URL (SPEC §2.3).
 *
 * - `?debug` / `?debug=1` turns debug mode on, `?debug=0` off. The choice is remembered in this
 *   browser, so an installed app keeps it. Without a stored choice, debug is on on the dev server.
 * - `?tutorial` restarts the first-start tutorial on this page load (one-shot).
 *
 * Both parameters are removed from the address bar after reading, so a reload or the Strava
 * OAuth redirect does not apply them again.
 */
export interface AppFlags {
  /** Shows the simulated devices. */
  debug: boolean;
  /** Restart the tutorial now. */
  tutorial: boolean;
}

export const DEBUG_KEY = 'sbt.debug';
const PARAMS = ['debug', 'tutorial'] as const;

const isOn = (value: string | null) => value !== null && value !== '0' && value !== 'false';

/** Reads the flags and returns the query string without them. Stores a `?debug` choice. */
export function readFlags(
  search: string,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  debugByDefault: boolean,
): { flags: AppFlags; search: string } {
  const params = new URLSearchParams(search);
  if (params.has('debug')) storage.setItem(DEBUG_KEY, isOn(params.get('debug')) ? '1' : '0');
  const stored = storage.getItem(DEBUG_KEY);
  const flags = {
    debug: stored === null ? debugByDefault : stored === '1',
    tutorial: params.has('tutorial') && isOn(params.get('tutorial')),
  };
  for (const name of PARAMS) params.delete(name);
  const rest = params.toString();
  return { flags, search: rest ? `?${rest}` : '' };
}

/** Reads the flags of this page load and cleans them out of the address bar. */
export function loadFlags(win: Pick<Window, 'location' | 'history' | 'localStorage'> = window): AppFlags {
  const { flags, search } = readFlags(win.location.search, win.localStorage, import.meta.env.DEV);
  if (search !== win.location.search) win.history.replaceState(null, '', `${win.location.pathname}${search}${win.location.hash}`);
  return flags;
}
