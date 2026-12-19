import { describe, expect, it } from 'vitest';
import { BodyValueError, guideStep, Onboarding, parseBodyValue, type OnboardingPhase, type OnboardingPersistence, type ScreenFacts } from './onboarding';

function memory(initial: unknown): OnboardingPersistence & { stored: unknown } {
  const store = {
    stored: initial,
    load: async () => store.stored,
    save: async (phase: OnboardingPhase | null) => {
      store.stored = phase;
    },
  };
  return store;
}

async function loaded(initial: unknown) {
  const persistence = memory(initial);
  const onboarding = new Onboarding(persistence);
  await onboarding.load();
  return { onboarding, persistence };
}

const facts = (patch: Partial<ScreenFacts> = {}): ScreenFacts => ({
  profileOpen: false,
  profileTab: 'rider',
  stravaConfigured: false,
  stravaConnected: false,
  ...patch,
});

describe('guideStep', () => {
  it('leads to the profile, the Connections tab, the API form and the connect button in turn', () => {
    expect(guideStep(facts())).toBe('openProfile');
    expect(guideStep(facts({ profileOpen: true }))).toBe('openConnections');
    expect(guideStep(facts({ profileOpen: true, profileTab: 'connections' }))).toBe('stravaApp');
    expect(guideStep(facts({ profileOpen: true, profileTab: 'connections', stravaConfigured: true }))).toBe('stravaConnect');
  });

  it('goes back a step when the rider closes the profile or switches tab', () => {
    expect(guideStep(facts({ profileOpen: false, profileTab: 'connections', stravaConfigured: true }))).toBe('openProfile');
    expect(guideStep(facts({ profileOpen: true, profileTab: 'rides', stravaConfigured: true }))).toBe('openConnections');
  });

  it('is done once Strava is connected, wherever the rider is', () => {
    expect(guideStep(facts({ stravaConfigured: true, stravaConnected: true }))).toBe('done');
  });
});

describe('Onboarding', () => {
  it('is off when nothing or something unknown is stored', async () => {
    expect((await loaded(undefined)).onboarding.getSnapshot()).toEqual({ loaded: true, phase: null });
    expect((await loaded('bogus')).onboarding.getSnapshot().phase).toBeNull();
  });

  it('walks through the cards and the guided Strava setup, storing each phase', async () => {
    const { onboarding, persistence } = await loaded('welcome');
    await onboarding.start();
    expect(persistence.stored).toBe('about');
    await onboarding.aboutSaved();
    expect(persistence.stored).toBe('stravaIntro');
    await onboarding.setUpStrava();
    expect(onboarding.getSnapshot().phase).toBe('strava');
    await onboarding.observe(facts({ profileOpen: true, profileTab: 'connections', stravaConfigured: true }));
    expect(onboarding.getSnapshot().phase).toBe('strava');
    await onboarding.observe(facts({ stravaConfigured: true, stravaConnected: true }));
    expect(persistence.stored).toBe('done');
    await onboarding.finish();
    expect(onboarding.getSnapshot().phase).toBeNull();
    expect(persistence.stored).toBeNull();
  });

  it('skips the Strava setup with "Later"', async () => {
    const { onboarding } = await loaded('stravaIntro');
    await onboarding.stravaLater();
    expect(onboarding.getSnapshot().phase).toBe('done');
  });

  it('resumes the guided setup after the Strava redirect reloaded the page', async () => {
    const { onboarding } = await loaded('strava');
    expect(onboarding.getSnapshot().phase).toBe('strava');
    await onboarding.observe(facts({ stravaConfigured: true, stravaConnected: true }));
    expect(onboarding.getSnapshot().phase).toBe('done');
  });

  it('ignores actions that belong to another phase', async () => {
    const { onboarding, persistence } = await loaded('welcome');
    await onboarding.aboutSaved();
    await onboarding.setUpStrava();
    await onboarding.observe(facts({ stravaConnected: true }));
    expect(onboarding.getSnapshot().phase).toBe('welcome');
    expect(persistence.stored).toBe('welcome');
  });

  it('can be skipped from any phase', async () => {
    const { onboarding, persistence } = await loaded('about');
    await onboarding.finish();
    expect(onboarding.getSnapshot().phase).toBeNull();
    expect(persistence.stored).toBeNull();
  });
});

describe('parseBodyValue', () => {
  it('accepts numbers within the limits, with a decimal comma too', () => {
    expect(parseBodyValue('72,5', [30, 200], 'weight', 'kg')).toBe(72.5);
    expect(parseBodyValue(' 180 ', [120, 220], 'height', 'cm')).toBe(180);
  });

  it('rejects empty, invalid and out-of-range values', () => {
    expect(() => parseBodyValue('', [30, 200], 'weight', 'kg')).toThrow('Enter your weight.');
    expect(() => parseBodyValue('abc', [30, 200], 'weight', 'kg')).toThrow(BodyValueError);
    expect(() => parseBodyValue('250', [30, 200], 'weight', 'kg')).toThrow('between 30 and 200 kg');
  });
});
