/**
 * Strava API calls (OAuth, uploads, routes, segments). Strava answers browser requests with CORS headers, so
 * the app talks to it directly with the user's own API application (SPEC §9).
 * `fetch` is injected for tests.
 */

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
const TOKEN_URL = 'https://www.strava.com/oauth/token';
const DEAUTHORIZE_URL = 'https://www.strava.com/oauth/deauthorize';
const API_URL = 'https://www.strava.com/api/v3';

/** Scope needed to upload activities. */
export const UPLOAD_SCOPE = 'activity:write';
/** Scope needed to read private routes and segments (SPEC §9 Strava routes and segments). */
export const READ_ALL_SCOPE = 'read_all';
/** Everything the app asks for: reading routes, segments and the PR activities, and uploading. */
export const REQUESTED_SCOPES = ['read', READ_ALL_SCOPE, 'activity:read_all', UPLOAD_SCOPE] as const;

export interface StravaApp {
  clientId: string;
  clientSecret: string;
}

export interface StravaTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
}

export interface StravaAthlete {
  id: number;
  name: string;
}

export class StravaError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'StravaError';
  }
}

export function authorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: REQUESTED_SCOPES.join(','),
    state,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  athlete?: { id: number; firstname?: string; lastname?: string; username?: string };
}

function toTokens(body: TokenResponse): StravaTokens {
  return { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: body.expires_at * 1000 };
}

/** Exchanges the code from the OAuth redirect for tokens and the athlete. */
export async function exchangeCode(fetch: Fetch, app: StravaApp, code: string): Promise<{ tokens: StravaTokens; athlete: StravaAthlete }> {
  const body = await postToken(fetch, { client_id: app.clientId, client_secret: app.clientSecret, code, grant_type: 'authorization_code' });
  const a = body.athlete;
  const name = a ? [a.firstname, a.lastname].filter(Boolean).join(' ') || a.username || `Athlete ${a.id}` : 'Strava athlete';
  return { tokens: toTokens(body), athlete: { id: a?.id ?? 0, name } };
}

export async function refreshTokens(fetch: Fetch, app: StravaApp, refreshToken: string): Promise<StravaTokens> {
  return toTokens(await postToken(fetch, { client_id: app.clientId, client_secret: app.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }));
}

/** Revokes the app's access for this athlete. */
export async function deauthorize(fetch: Fetch, accessToken: string): Promise<void> {
  const response = await fetch(DEAUTHORIZE_URL, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok && response.status !== 401) throw await errorFrom(response);
}

export interface UploadRequest {
  file: Uint8Array;
  fileName: string;
  name: string;
  description: string;
  /** Lets Strava recognise the same ride uploaded twice. */
  externalId: string;
}

export interface UploadStatus {
  id: number;
  /** Strava's text, e.g. "Your activity is still being processed." */
  status: string;
  error: string | null;
  activityId: number | null;
}

interface UploadResponse {
  id: number;
  status: string;
  error: string | null;
  activity_id: number | null;
}

const toStatus = (body: UploadResponse): UploadStatus => ({ id: body.id, status: body.status, error: body.error ?? null, activityId: body.activity_id ?? null });

/**
 * Starts an upload. The activity type comes from the FIT file (cycling / virtual activity → Virtual Ride).
 * No `trainer` flag: Strava hides the map of activities marked as trainer rides.
 */
export async function startUpload(fetch: Fetch, accessToken: string, request: UploadRequest): Promise<UploadStatus> {
  const form = new FormData();
  form.append('file', new Blob([request.file as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), request.fileName);
  form.append('data_type', 'fit');
  form.append('name', request.name);
  form.append('description', request.description);
  form.append('external_id', request.externalId);
  const response = await fetch(`${API_URL}/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: form });
  if (!response.ok) throw await errorFrom(response);
  return toStatus((await response.json()) as UploadResponse);
}

export async function getUpload(fetch: Fetch, accessToken: string, uploadId: number): Promise<UploadStatus> {
  const response = await fetch(`${API_URL}/uploads/${uploadId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw await errorFrom(response);
  return toStatus((await response.json()) as UploadResponse);
}

/** Strava reports a re-upload as an error naming the existing activity. */
export function duplicateActivityId(error: string | null): number | null {
  const match = error?.match(/duplicate of .*?(\d+)/i);
  return match ? Number(match[1]) : null;
}

export function activityUrl(activityId: number): string {
  return `https://www.strava.com/activities/${activityId}`;
}

/** A route as Strava lists it. Ids exceed safe integers, so only the string form is kept. */
export interface StravaRouteSummary {
  id: string;
  name: string;
  distanceM: number;
  elevationGainM: number;
  /** Strava's route type: 1 ride, 2 run. */
  type: number;
  /** Encoded polyline of the whole route, for thumbnails. */
  summaryPolyline: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RouteResponse {
  id_str: string;
  name?: string;
  distance?: number;
  elevation_gain?: number;
  type?: number;
  created_at?: string;
  updated_at?: string;
  map?: { summary_polyline?: string | null };
}

export const STRAVA_ROUTE_TYPE_RIDE = 1;

/** One page of the athlete's routes. */
export async function listRoutes(fetch: Fetch, accessToken: string, athleteId: number, perPage: number): Promise<StravaRouteSummary[]> {
  const body = await getJson<RouteResponse[]>(fetch, accessToken, `/athletes/${athleteId}/routes?page=1&per_page=${perPage}`);
  return body.map((r) => ({
    id: r.id_str,
    name: r.name?.trim() || `Strava route ${r.id_str}`,
    distanceM: r.distance ?? 0,
    elevationGainM: r.elevation_gain ?? 0,
    type: r.type ?? 0,
    summaryPolyline: r.map?.summary_polyline ?? null,
    createdAt: r.created_at ?? '',
    updatedAt: r.updated_at ?? r.created_at ?? '',
  }));
}

/** The route as GPX text. */
export async function exportRouteGpx(fetch: Fetch, accessToken: string, routeId: string): Promise<string> {
  const response = await fetch(`${API_URL}/routes/${routeId}/export_gpx`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw await errorFrom(response);
  return response.text();
}

export interface RouteStreams {
  latlng: [number, number][];
  altitude: number[] | null;
}

type StreamList = { type: string; data: unknown[] }[];

/** Position and altitude streams of a route (fallback when the GPX carries no elevation). */
export async function routeStreams(fetch: Fetch, accessToken: string, routeId: string): Promise<RouteStreams> {
  const body = await getJson<StreamList | Record<string, { data: unknown[] }>>(fetch, accessToken, `/routes/${routeId}/streams`);
  // Strava answers with a list of streams, or with an object keyed by type when asked to.
  const byType = (type: string) => (Array.isArray(body) ? body.find((s) => s.type === type) : body[type])?.data;
  const latlng = byType('latlng') as [number, number][] | undefined;
  if (!latlng || latlng.length < 2) throw new StravaError('Strava sent no positions for this route.');
  const altitude = byType('altitude') as number[] | undefined;
  return { latlng, altitude: altitude && altitude.length === latlng.length ? altitude : null };
}

/** A starred segment as the starred list reports it, including the athlete's PR (free with the list). */
export interface StarredSegment {
  id: number;
  name: string;
  activityType: string;
  distanceM: number;
  averageGradePct: number;
  start: LatLonPair | null;
  end: LatLonPair | null;
  private: boolean;
  prElapsedS: number | null;
  /** ISO date of the PR. */
  prDate: string | null;
  prActivityId: number | null;
  effortCount: number | null;
}

export type LatLonPair = [number, number];

interface PrStats {
  pr_elapsed_time?: number | null;
  pr_date?: string | null;
  pr_activity_id?: number | null;
  effort_count?: number | null;
}

interface SegmentResponse {
  id: number;
  name?: string;
  activity_type?: string;
  distance?: number;
  average_grade?: number;
  start_latlng?: number[] | null;
  end_latlng?: number[] | null;
  private?: boolean;
  athlete_segment_stats?: PrStats | null;
  athlete_pr_effort?: (PrStats & { elapsed_time?: number; start_date?: string; activity_id?: number }) | null;
  map?: { polyline?: string | null };
  xoms?: { kom?: string | null; qom?: string | null; overall?: string | null } | null;
}

const pair = (v: number[] | null | undefined): LatLonPair | null => (v && v.length === 2 ? [v[0]!, v[1]!] : null);

function toStarred(s: SegmentResponse): StarredSegment {
  // Strava has reported the PR under both names; take whatever is there.
  const stats = s.athlete_segment_stats ?? {};
  const effort = s.athlete_pr_effort ?? {};
  return {
    id: s.id,
    name: s.name?.trim() || `Segment ${s.id}`,
    activityType: s.activity_type ?? '',
    distanceM: s.distance ?? 0,
    averageGradePct: s.average_grade ?? 0,
    start: pair(s.start_latlng),
    end: pair(s.end_latlng),
    private: s.private ?? false,
    prElapsedS: stats.pr_elapsed_time ?? effort.pr_elapsed_time ?? effort.elapsed_time ?? null,
    prDate: stats.pr_date ?? effort.pr_date ?? effort.start_date ?? null,
    prActivityId: effort.pr_activity_id ?? effort.activity_id ?? stats.pr_activity_id ?? null,
    effortCount: stats.effort_count ?? effort.effort_count ?? null,
  };
}

/** One page of the athlete's starred segments. */
export async function listStarredSegments(fetch: Fetch, accessToken: string, page: number, perPage: number): Promise<StarredSegment[]> {
  const body = await getJson<SegmentResponse[]>(fetch, accessToken, `/segments/starred?page=${page}&per_page=${perPage}`);
  return body.map(toStarred);
}

export interface SegmentDetail extends StarredSegment {
  /** Encoded polyline of the segment. */
  polyline: string | null;
  /** KOM time in seconds; null if Strava didn't send one (`xoms` is undocumented). */
  komS: number | null;
}

export async function getSegment(fetch: Fetch, accessToken: string, segmentId: number): Promise<SegmentDetail> {
  const body = await getJson<SegmentResponse>(fetch, accessToken, `/segments/${segmentId}`);
  return { ...toStarred(body), polyline: body.map?.polyline ?? null, komS: parseDuration(body.xoms?.kom ?? body.xoms?.overall ?? null) };
}

export interface SegmentEffort {
  segmentId: number;
  elapsedS: number;
  averageWatts: number | null;
  /** False when Strava estimated the power instead of reading a power meter. */
  deviceWatts: boolean;
}

interface ActivityResponse {
  segment_efforts?: { elapsed_time?: number; average_watts?: number | null; device_watts?: boolean; segment?: { id?: number } }[];
}

/** The segment efforts of one of the athlete's activities. */
export async function getActivityEfforts(fetch: Fetch, accessToken: string, activityId: number): Promise<SegmentEffort[]> {
  const body = await getJson<ActivityResponse>(fetch, accessToken, `/activities/${activityId}?include_all_efforts=true`);
  return (body.segment_efforts ?? []).flatMap((e) =>
    e.segment?.id === undefined
      ? []
      : [{ segmentId: e.segment.id, elapsedS: e.elapsed_time ?? 0, averageWatts: e.average_watts ?? null, deviceWatts: e.device_watts ?? false }],
  );
}

/** Strava's KOM strings: "4:12", "1:02:03", "52s", "52". Null if unreadable. */
export function parseDuration(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = text.trim().replace(/s$/i, '');
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return null;
  return t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

async function getJson<T>(fetch: Fetch, accessToken: string, path: string): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as T;
}

async function postToken(fetch: Fetch, params: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as TokenResponse;
}

async function errorFrom(response: Response): Promise<StravaError> {
  let detail = '';
  try {
    const body = (await response.json()) as { message?: string; errors?: { field?: string; code?: string }[] };
    const errors = (body.errors ?? []).map((e) => [e.field, e.code].filter(Boolean).join(' ')).filter(Boolean);
    detail = [body.message, ...errors].filter(Boolean).join(': ');
  } catch {
    // not JSON
  }
  const hint =
    response.status === 401 ? 'Strava rejected the authorization. Connect again.' : response.status === 429 ? 'Strava rate limit reached. Try again later.' : null;
  return new StravaError(hint ?? `Strava error ${response.status}${detail ? `: ${detail}` : ''}`, response.status);
}
