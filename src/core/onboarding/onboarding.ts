import { Emitter, type Unsubscribe } from '../util/emitter';

/**
 * The first-start tutorial (SPEC §2.2). Framework-free store.
 *
 * Only the phase is stored. Inside the Strava phase the step on screen is derived from what the
 * app shows (profile open, which tab, Strava state), so the tutorial follows the rider's clicks
 * and recovers when they close the profile or come back from the Strava OAuth redirect.
 */

/** Stored progress. Cards: welcome, about, stravaIntro, done. `strava` is the guided setup. */
export type OnboardingPhase = 'welcome' | 'about' | 'stravaIntro' | 'strava' | 'done';

/** What is on screen during the guided Strava setup. */
export type StravaGuideStep = 'openProfile' | 'openConnections' | 'stravaApp' | 'stravaConnect';

export interface ScreenFacts {
  profileOpen: boolean;
  /** The profile overlay's tab; ignored while the profile is closed. */
  profileTab: string;
  stravaConfigured: boolean;
  stravaConnected: boolean;
}

/** Key in the shared database's `meta` table. Absent or null: no tutorial. */
export const ONBOARDING_KEY = 'onboarding';
export const FIRST_PHASE: OnboardingPhase = 'welcome';

const PHASES: readonly OnboardingPhase[] = ['welcome', 'about', 'stravaIntro', 'strava', 'done'];

export function isOnboardingPhase(value: unknown): value is OnboardingPhase {
  return typeof value === 'string' && (PHASES as readonly string[]).includes(value);
}

/** The guided step for what is on screen, or `done` once Strava is connected. */
export function guideStep(facts: ScreenFacts): StravaGuideStep | 'done' {
  if (facts.stravaConnected) return 'done';
  if (!facts.profileOpen) return 'openProfile';
  if (facts.profileTab !== 'connections') return 'openConnections';
  return facts.stravaConfigured ? 'stravaConnect' : 'stravaApp';
}

export interface OnboardingPersistence {
  load(): Promise<unknown>;
  /** null clears the tutorial for good. */
  save(phase: OnboardingPhase | null): Promise<void>;
}

export interface OnboardingState {
  loaded: boolean;
  /** null: no tutorial (never started, finished or skipped). */
  phase: OnboardingPhase | null;
}

export class Onboarding {
  private state: OnboardingState = { loaded: false, phase: null };
  private readonly changes = new Emitter<OnboardingState>();

  constructor(private readonly persistence: OnboardingPersistence) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): OnboardingState => this.state;

  async load(): Promise<void> {
    const stored = await this.persistence.load();
    const phase = isOnboardingPhase(stored) ? stored : null;
    this.set({ loaded: true, phase });
  }

  /** welcome → about. */
  start(): Promise<void> {
    return this.from('welcome', 'about');
  }

  /** about → stravaIntro, after the rider's name, weight and height are saved. */
  aboutSaved(): Promise<void> {
    return this.from('about', 'stravaIntro');
  }

  /** stravaIntro → guided setup. */
  setUpStrava(): Promise<void> {
    return this.from('stravaIntro', 'strava');
  }

  /** stravaIntro → done, without Strava. */
  stravaLater(): Promise<void> {
    return this.from('stravaIntro', 'done');
  }

  /** Feed what is on screen; the guided setup moves to `done` once Strava is connected. */
  observe(facts: ScreenFacts): Promise<void> {
    if (this.state.phase !== 'strava' || guideStep(facts) !== 'done') return Promise.resolve();
    return this.go('done');
  }

  /** Ends the tutorial for good: "Start riding" on the last card or "Skip tutorial" anywhere. */
  async finish(): Promise<void> {
    if (this.state.phase === null) return;
    this.set({ ...this.state, phase: null });
    await this.persistence.save(null);
  }

  private async from(expected: OnboardingPhase, next: OnboardingPhase): Promise<void> {
    if (this.state.phase !== expected) return;
    await this.go(next);
  }

  private async go(phase: OnboardingPhase): Promise<void> {
    this.set({ ...this.state, phase });
    await this.persistence.save(phase);
  }

  private set(next: OnboardingState): void {
    this.state = next;
    this.changes.emit(next);
  }
}

/** Stores the phase in the shared database, so it holds for this computer, not per user. */
export function sharedMetaPersistence(meta: {
  get(key: string): PromiseLike<{ value: unknown } | undefined>;
  put(row: { key: string; value: unknown }): PromiseLike<unknown>;
  delete(key: string): PromiseLike<unknown>;
}): OnboardingPersistence {
  return {
    load: async () => (await meta.get(ONBOARDING_KEY))?.value,
    save: async (phase) => {
      if (phase === null) await meta.delete(ONBOARDING_KEY);
      else await meta.put({ key: ONBOARDING_KEY, value: phase });
    },
  };
}

export class BodyValueError extends Error {}

/** Parses a weight or height typed in the "About you" card; accepts a decimal comma. */
export function parseBodyValue(text: string, [min, max]: readonly [number, number], label: string, unit: string): number {
  const value = Number(text.trim().replace(',', '.'));
  if (text.trim() === '' || !Number.isFinite(value)) throw new BodyValueError(`Enter your ${label}.`);
  if (value < min || value > max) throw new BodyValueError(`Enter a ${label} between ${min} and ${max} ${unit}.`);
  return value;
}
