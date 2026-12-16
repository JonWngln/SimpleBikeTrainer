/**
 * Strava API calls (OAuth and uploads). Strava answers browser requests with CORS headers, so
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
    scope: `read,${UPLOAD_SCOPE}`,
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

/** Starts an upload. The activity type comes from the FIT file (cycling / virtual activity → Virtual Ride). */
export async function startUpload(fetch: Fetch, accessToken: string, request: UploadRequest): Promise<UploadStatus> {
  const form = new FormData();
  form.append('file', new Blob([request.file as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), request.fileName);
  form.append('data_type', 'fit');
  form.append('name', request.name);
  form.append('description', request.description);
  form.append('trainer', '1');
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
