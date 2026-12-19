import { describe, expect, it } from 'vitest';
import { DEBUG_KEY, readFlags } from './flags';

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe('readFlags', () => {
  it('uses the default without parameters or a stored choice', () => {
    expect(readFlags('', storage(), false)).toEqual({ flags: { debug: false, tutorial: false }, search: '' });
    expect(readFlags('', storage(), true).flags.debug).toBe(true);
  });

  it('remembers ?debug and ?debug=0, which override the default', () => {
    const store = storage();
    expect(readFlags('?debug', store, false).flags.debug).toBe(true);
    expect(store.values.get(DEBUG_KEY)).toBe('1');
    expect(readFlags('', store, false).flags.debug).toBe(true);
    expect(readFlags('?debug=0', store, true).flags.debug).toBe(false);
    expect(readFlags('', store, true).flags.debug).toBe(false);
  });

  it('reads ?tutorial for this load only', () => {
    const store = storage();
    expect(readFlags('?tutorial', store, false).flags.tutorial).toBe(true);
    expect(readFlags('?tutorial=0', store, false).flags.tutorial).toBe(false);
    expect(readFlags('', store, false).flags.tutorial).toBe(false);
  });

  it('removes its own parameters and keeps the others, e.g. the Strava redirect', () => {
    expect(readFlags('?debug&tutorial', storage(), false).search).toBe('');
    expect(readFlags('?state=abc&tutorial=1&code=42', storage(), false).search).toBe('?state=abc&code=42');
  });
});
