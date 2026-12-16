import type { RideRecorder } from '../core/recording/recorder';
import type { RideHistory } from '../core/recording/rideHistory';
import type { StravaAccount } from '../core/strava/stravaAccount';
import type { StravaUploader } from '../core/strava/stravaUploader';

/** Where Strava sends the user back to: this page, without query or hash. */
export function stravaRedirectUri(location: Pick<Location, 'origin' | 'pathname'>): string {
  return `${location.origin}${location.pathname}`;
}

/**
 * Finishes the OAuth flow if this page load is Strava's redirect, then removes the code from
 * the address bar so a reload doesn't reuse it.
 */
export async function handleStravaRedirect(account: StravaAccount, win: Pick<Window, 'location' | 'history'> = window): Promise<void> {
  const params = new URLSearchParams(win.location.search);
  if (!params.has('state') || !(params.has('code') || params.has('error'))) return;
  const handled = await account.completeConnect(params);
  if (!handled) return;
  win.history.replaceState(null, '', stravaRedirectUri(win.location) + win.location.hash);
}

/** Uploads every newly saved ride when the user turned on automatic uploads. */
export function autoUpload(recorder: RideRecorder, history: RideHistory, account: StravaAccount, uploader: StravaUploader): () => void {
  let last = recorder.getSnapshot().lastSavedRideId;
  return recorder.subscribe(() => {
    const id = recorder.getSnapshot().lastSavedRideId;
    if (id === last) return;
    last = id;
    const { connected, autoUpload: enabled } = account.getSnapshot();
    if (id === null || !connected || !enabled) return;
    void history.get(id).then((stored) => {
      if (stored && !stored.ride.strava) void uploader.upload(id, { name: stored.ride.name, description: '' });
    });
  });
}
