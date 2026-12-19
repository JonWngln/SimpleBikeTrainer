import { useState } from 'react';
import { stravaRedirectUri } from '../../app/strava';
import type { SegmentSync } from '../../core/strava/segmentSync';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import { REQUESTED_SCOPES } from '../../core/strava/stravaApi';
import { useStore } from '../hooks';
import { SegmentSyncSection } from './SegmentSyncSection';

/** Strava connection (SPEC §9): the user's own API application, OAuth, auto upload. */
export function StravaPanel({ account, segmentSync, canLeavePage }: { account: StravaAccount; segmentSync: SegmentSync; canLeavePage: boolean }) {
  const state = useStore(account);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const error = localError ?? state.error;

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setLocalError(null);
    account.dismissError();
    try {
      await task();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const connect = () =>
    run(async () => {
      window.location.assign(await account.beginConnect(stravaRedirectUri(window.location)));
    });

  if (!state.loaded) return null;

  return (
    <section className="settings strava">
      <h2>Strava</h2>
      {error && <p className="tile__error">{error}</p>}
      {!state.configured || editing ? (
        <AppForm
          initialClientId={state.clientId ?? ''}
          busy={busy}
          onCancel={state.configured ? () => setEditing(false) : null}
          onSave={(id, secret) =>
            run(async () => {
              await account.setApp(id, secret);
              setEditing(false);
            })
          }
        />
      ) : state.connected ? (
        <>
          <p className="strava__status">Connected as {state.athlete?.name ?? 'Strava athlete'}</p>
          <label className="strava__check">
            <input type="checkbox" checked={state.autoUpload} onChange={(e) => void run(() => account.setAutoUpload(e.target.checked))} />
            Upload every ride automatically
          </label>
          <div className="strava__actions">
            <button type="button" disabled={busy} onClick={() => void run(() => account.disconnect())}>
              Disconnect
            </button>
          </div>
          <SegmentSyncSection sync={segmentSync} canSync={canLeavePage} missingScopes={REQUESTED_SCOPES.some((s) => !state.scopes.includes(s))} />
        </>
      ) : (
        <>
          <p className="routes__hint">API application {state.clientId} saved.</p>
          <div className="strava__actions">
            <button
              type="button"
              className="primary"
              data-tour="strava-connect"
              disabled={busy || !canLeavePage}
              title={canLeavePage ? undefined : 'Finish the ride first: connecting leaves this page for strava.com'}
              onClick={() => void connect()}
            >
              Connect with Strava
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(true)}>
              Change app
            </button>
            <button type="button" disabled={busy} onClick={() => void run(() => account.forgetApp())}>
              Remove
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function AppForm({
  initialClientId,
  busy,
  onSave,
  onCancel,
}: {
  initialClientId: string;
  busy: boolean;
  onSave: (clientId: string, secret: string) => void;
  onCancel: (() => void) | null;
}) {
  const [clientId, setClientId] = useState(initialClientId);
  const [secret, setSecret] = useState('');
  return (
    <form
      className="strava__form"
      data-tour="strava-app"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(clientId, secret);
      }}
    >
      <p className="routes__hint">
        Uploads use your own Strava API application. Create one at{' '}
        <a href="https://www.strava.com/settings/api" target="_blank" rel="noreferrer">
          strava.com/settings/api
        </a>{' '}
        with Authorization Callback Domain <code>{window.location.hostname}</code>, then copy its client ID and secret here. They are stored
        only in this browser. Every rider needs their own application: Strava lets only its owner connect.
      </p>
      <label>
        Client ID
        <input value={clientId} inputMode="numeric" autoComplete="off" onChange={(e) => setClientId(e.target.value)} />
      </label>
      <label>
        Client secret
        <input type="password" value={secret} autoComplete="off" onChange={(e) => setSecret(e.target.value)} />
      </label>
      <div className="strava__actions">
        <button type="submit" className="primary" disabled={busy || !clientId || !secret}>
          Save
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
