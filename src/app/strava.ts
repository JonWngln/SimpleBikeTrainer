import type { RideRecorder } from '../core/recording/recorder';
import type { Route } from '../core/route/route';
import type { StoredSegment } from '../core/storage/db';
import type { SegmentTracker } from '../core/strava/segmentTracker';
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

/** Sync priority: 1 for segments starting within the selected route's bounding box (plus a margin), else 0. */
export function nearRoutePriority(getRoute: () => Route | null, marginDeg = 0.01): (segment: StoredSegment) => number {
  let cached: { route: Route; box: [number, number, number, number] } | null = null;
  return (segment) => {
    const route = getRoute();
    if (!route || !segment.start) return 0;
    if (cached?.route !== route) {
      const lats = route.points.map((p) => p.lat);
      const lons = route.points.map((p) => p.lon);
      cached = { route, box: [Math.min(...lats) - marginDeg, Math.max(...lats) + marginDeg, Math.min(...lons) - marginDeg, Math.max(...lons) + marginDeg] };
    }
    const [lat, lon] = segment.start;
    const [minLat, maxLat, minLon, maxLon] = cached.box;
    return lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon ? 1 : 0;
  };
}

/** Stores the segments ridden on the ride the recorder just saved (SPEC §9 milestone 12). */
export function saveSegmentEfforts(recorder: RideRecorder, history: RideHistory, tracker: SegmentTracker): () => void {
  let last = recorder.getSnapshot().lastSavedRideId;
  return recorder.subscribe(() => {
    const id = recorder.getSnapshot().lastSavedRideId;
    if (id === last) return;
    last = id;
    const efforts = tracker.getSnapshot().finished;
    if (id !== null && efforts.length > 0) void history.update(id, { segmentEfforts: efforts });
  });
}
