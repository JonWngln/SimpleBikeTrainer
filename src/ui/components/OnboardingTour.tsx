import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { riderSettingsLimits, usersConfig } from '../../config';
import { guideStep, parseBodyValue, type Onboarding, type ScreenFacts, type StravaGuideStep } from '../../core/onboarding/onboarding';
import type { RiderSettingsStore } from '../../core/settings/riderSettings';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { UserRegistry } from '../../core/users/userRegistry';
import { stravaRedirectUri } from '../../app/strava';
import { useStore } from '../hooks';

/** First-start tutorial (SPEC §2.2): cards, then a guided Strava setup over the real UI. */
export function OnboardingTour({
  onboarding,
  users,
  userId,
  settings,
  strava,
  facts,
}: {
  onboarding: Onboarding;
  users: UserRegistry;
  userId: number;
  settings: RiderSettingsStore;
  strava: StravaAccount;
  /** Profile overlay state from the app; the Strava fields are filled in here. */
  facts: Pick<ScreenFacts, 'profileOpen' | 'profileTab'>;
}) {
  const { phase } = useStore(onboarding);
  const account = useStore(strava);
  const screen: ScreenFacts = { ...facts, stravaConfigured: account.configured, stravaConnected: account.connected };
  const step = guideStep(screen);

  useEffect(() => {
    if (phase === 'strava' && account.loaded) void onboarding.observe(screen);
    // `screen` is rebuilt every render; `step` changes whenever the facts that matter do.
  }, [onboarding, phase, account.loaded, step]);

  if (phase === null) return null;
  const skip = () => void onboarding.finish();

  return (
    <div className="tour">
      {phase === 'welcome' && (
        <Card title="Welcome to SimpleBikeTrainer">
          <p>SimpleBikeTrainer turns your smart trainer into a simple indoor ride, right here in the browser.</p>
          <ul className="tour__list">
            <li>Connect your trainer, heart-rate strap and Zwift Click over Bluetooth.</li>
            <li>Ride GPX routes, your Strava routes or open roads in Explore, on a map.</li>
            <li>Train with structured workouts in ERG mode, or shift virtual gears.</li>
            <li>Upload your rides to Strava.</li>
          </ul>
          <p className="tour__muted">No account and no cloud: everything stays in this browser.</p>
          <div className="tour__actions">
            <button type="button" className="primary" autoFocus onClick={() => void onboarding.start()}>
              Get started
            </button>
          </div>
        </Card>
      )}
      {phase === 'about' && <AboutYou users={users} userId={userId} settings={settings} onSaved={() => void onboarding.aboutSaved()} />}
      {phase === 'stravaIntro' && (
        <Card title="Connect Strava">
          <p>With Strava connected, SimpleBikeTrainer uploads your rides, imports your Strava routes and shows your starred segments on the route.</p>
          <p>
            Strava only lets apps like this one in through an <strong>API application of your own</strong>. Setting it up takes about two
            minutes, and this tutorial walks you through it. Every rider needs their own.
          </p>
          <div className="tour__actions">
            <button type="button" className="primary" autoFocus onClick={() => void onboarding.setUpStrava()}>
              Set up Strava
            </button>
            <button type="button" onClick={() => void onboarding.stravaLater()}>
              Later
            </button>
          </div>
        </Card>
      )}
      {phase === 'strava' && account.loaded && step !== 'done' && <Guide step={step} />}
      {phase === 'done' && (
        <Card title="You're all set">
          <p>{account.connected ? 'Strava is connected.' : 'You can connect Strava any time under Profile → Connections.'}</p>
          <ul className="tour__list">
            <li>Connect your trainer and heart-rate strap with the buttons in the top bar, or try the simulator first.</li>
            <li>Pick a route, a workout or Explore, and start the ride.</li>
          </ul>
          <div className="tour__actions">
            <button type="button" className="primary" autoFocus onClick={skip}>
              Start riding
            </button>
          </div>
        </Card>
      )}
      {phase !== 'done' && (
        <button type="button" className="tour__skip" onClick={skip}>
          Skip tutorial
        </button>
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <div className="tour__scrim tour__scrim--full" />
      <div className="tour__card" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </>
  );
}

function AboutYou({ users, userId, settings, onSaved }: { users: UserRegistry; userId: number; settings: RiderSettingsStore; onSaved: () => void }) {
  const initial = settings.getSnapshot();
  // A re-run (`?tutorial`) keeps a name chosen before; the automatic first name is not offered.
  const current = users.getSnapshot().users.find((u) => u.id === userId)?.name ?? '';
  const [name, setName] = useState(current === usersConfig.firstUserName ? '' : current);
  const [weight, setWeight] = useState(String(initial.riderMassKg));
  const [height, setHeight] = useState(String(initial.heightCm));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      const riderMassKg = parseBodyValue(weight, riderSettingsLimits.riderMassKg, 'weight', 'kg');
      const heightCm = parseBodyValue(height, riderSettingsLimits.heightCm, 'height', 'cm');
      await users.rename(userId, name);
      await settings.update({ riderMassKg, heightCm });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="About you">
      <form
        className="tour__form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Name
          <input value={name} autoFocus autoComplete="given-name" placeholder="Your name" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="tour__row">
          <label>
            Weight
            <span className="settings__input">
              <input value={weight} inputMode="decimal" onChange={(e) => setWeight(e.target.value)} />
              <span>kg</span>
            </span>
          </label>
          <label>
            Height
            <span className="settings__input">
              <input value={height} inputMode="numeric" onChange={(e) => setHeight(e.target.value)} />
              <span>cm</span>
            </span>
          </label>
        </div>
        <p className="tour__muted">
          Weight and height are used to calculate your speed: weight on climbs, height for the air resistance on the flat. You can change them
          later under Profile → Rider.
        </p>
        {error && <p className="tour__error">{error}</p>}
        <div className="tour__actions">
          <button type="submit" className="primary" disabled={busy}>
            Continue
          </button>
        </div>
      </form>
    </Card>
  );
}

const TARGETS: Record<StravaGuideStep, string> = {
  openProfile: 'profile-button',
  openConnections: 'tab-connections',
  stravaApp: 'strava-app',
  stravaConnect: 'strava-connect',
};

function Guide({ step }: { step: StravaGuideStep }) {
  return (
    <Spotlight target={TARGETS[step]} key={step}>
      {step === 'openProfile' && (
        <>
          <p className="tour__lead">Click here to open your profile.</p>
          <p className="tour__muted">Strava is set up under Profile → Connections.</p>
        </>
      )}
      {step === 'openConnections' && <p className="tour__lead">Click here to open Connections.</p>}
      {step === 'stravaApp' && <StravaAppSteps />}
      {step === 'stravaConnect' && (
        <>
          <p className="tour__lead">Now click Connect with Strava.</p>
          <p className="tour__muted">Strava asks you to allow access. Afterwards it sends you back here.</p>
        </>
      )}
    </Spotlight>
  );
}

function StravaAppSteps() {
  const website = stravaRedirectUri(window.location);
  const domain = window.location.hostname;
  return (
    <>
      <p className="tour__lead">Create your Strava API application</p>
      <ol className="tour__steps">
        <li>
          Open{' '}
          <a href="https://www.strava.com/settings/api" target="_blank" rel="noreferrer">
            strava.com/settings/api
          </a>{' '}
          in a new tab and sign in.
        </li>
        <li>
          Fill in the form:
          <dl className="tour__fields">
            <dt>Application Name</dt>
            <dd>anything, e.g. SimpleBikeTrainer</dd>
            <dt>Category</dt>
            <dd>anything, e.g. Training</dd>
            <dt>Website</dt>
            <dd>
              <CopyValue value={website} />
            </dd>
            <dt>Authorization Callback Domain</dt>
            <dd>
              <CopyValue value={domain} />
            </dd>
          </dl>
          Agree to Strava's API terms and click <strong>Create</strong>.
        </li>
        <li>Strava then asks for an app icon: any small image will do.</li>
        <li>
          On “My API Application”, copy the <strong>Client ID</strong> and the <strong>Client Secret</strong> (click “show”) into the form,
          then click <strong>Save</strong>.
        </li>
      </ol>
    </>
  );
}

function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="tour__copy">
      <code>{value}</code>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 6;
const GAP = 56;
const MARGIN = 12;

/**
 * Dims everything but one element (found by its `data-tour` attribute), which stays clickable,
 * and puts a hint with an arrow next to it. Follows the element every frame, so panel
 * animations and window resizes need no special handling.
 */
function Spotlight({ target, children }: { target: string; children: ReactNode }) {
  const [hole, setHole] = useState<Box | null>(null);
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight });
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [bubbleSize, setBubbleSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    let frame = 0;
    const tick = () => {
      const element = document.querySelector(`[data-tour="${target}"]`);
      const r = element?.getBoundingClientRect();
      const next = r && r.width > 0 ? { top: r.top - PAD, left: r.left - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD } : null;
      setHole((prev) => (sameBox(prev, next) ? prev : next));
      setView((prev) => (prev.width === window.innerWidth && prev.height === window.innerHeight ? prev : { width: window.innerWidth, height: window.innerHeight }));
      const b = bubbleRef.current;
      if (b) setBubbleSize((prev) => (prev.width === b.offsetWidth && prev.height === b.offsetHeight ? prev : { width: b.offsetWidth, height: b.offsetHeight }));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [target]);

  if (!hole) return <div className="tour__scrim tour__scrim--full" />;

  const side = hole.top < 80 ? 'below' : hole.left > bubbleSize.width + GAP + MARGIN ? 'left' : 'right';
  const centerX = hole.left + hole.width / 2;
  const centerY = hole.top + hole.height / 2;
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
  const bubble =
    side === 'below'
      ? { top: hole.top + hole.height + GAP, left: clamp(centerX - bubbleSize.width / 2, MARGIN, view.width - bubbleSize.width - MARGIN) }
      : {
          top: clamp(centerY - bubbleSize.height / 2, MARGIN, view.height - bubbleSize.height - MARGIN),
          left: side === 'left' ? hole.left - GAP - bubbleSize.width : hole.left + hole.width + GAP,
        };
  const arrow =
    side === 'below'
      ? { top: hole.top + hole.height + 6, left: centerX - 22, rotate: -90 }
      : { top: centerY - 22, left: side === 'left' ? hole.left - GAP + 6 : hole.left + hole.width + 6, rotate: side === 'left' ? 0 : 180 };

  return (
    <>
      {/* Four panels around the hole block clicks everywhere else. */}
      <div className="tour__scrim" style={{ top: 0, left: 0, right: 0, height: Math.max(0, hole.top) }} />
      <div className="tour__scrim" style={{ top: hole.top + hole.height, left: 0, right: 0, bottom: 0 }} />
      <div className="tour__scrim" style={{ top: hole.top, left: 0, width: Math.max(0, hole.left), height: hole.height }} />
      <div className="tour__scrim" style={{ top: hole.top, left: hole.left + hole.width, right: 0, height: hole.height }} />
      <div className="tour__ring" style={hole} />
      <svg className={`tour__arrow tour__arrow--${side}`} style={{ top: arrow.top, left: arrow.left }} width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <g transform={`rotate(${arrow.rotate} 22 22)`}>
          <path d="M4 22 H36 M26 11 L37 22 L26 33" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </svg>
      <div ref={bubbleRef} className="tour__bubble" role="dialog" aria-label="Tutorial" style={bubble}>
        {children}
      </div>
    </>
  );
}

function sameBox(a: Box | null, b: Box | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.round(a.top) === Math.round(b.top) && Math.round(a.left) === Math.round(b.left) && Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height);
}
