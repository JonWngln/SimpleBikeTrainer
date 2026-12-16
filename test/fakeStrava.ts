import type { Fetch } from '../src/core/strava/stravaApi';

export interface FakeRequest {
  method: string;
  url: string;
  auth: string | null;
  body: URLSearchParams | FormData | null;
}

/**
 * Minimal stand-in for Strava's API: token exchange/refresh and uploads that need
 * `processingPolls` status requests before they turn into an activity.
 */
export class FakeStrava {
  readonly requests: FakeRequest[] = [];
  /** Expiry (epoch s) handed out with new tokens. */
  expiresAt = 2_000_000_000;
  processingPolls = 1;
  /** Error Strava reports for the next upload, e.g. a duplicate. */
  uploadError: string | null = null;
  /** HTTP status to answer the next token request with instead. */
  tokenStatus = 200;
  /** Routes returned by `/athletes/{id}/routes` (raw API shape). */
  routes: Record<string, unknown>[] = [];
  /** GPX per route `id_str`. */
  routeGpx = new Map<string, string>();
  /** Streams per route `id_str` (raw API shape). */
  routeStreams = new Map<string, unknown>();
  /** Starred segments (raw API shape), served in pages. */
  starred: Record<string, unknown>[] = [];
  /** Segment details per id (raw API shape). */
  segmentDetails = new Map<number, Record<string, unknown>>();
  /** Activities per id (raw API shape, with `segment_efforts`). */
  activities = new Map<number, Record<string, unknown>>();
  /** Answer the next this-many API reads with 429. */
  rateLimitNext = 0;
  /** Value for `X-ReadRateLimit-Usage`, if set. */
  readUsage: string | null = null;
  private tokenCount = 0;
  private readonly uploads = new Map<number, number>();
  private nextUploadId = 100;

  fetch: Fetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = init?.body instanceof FormData ? init.body : typeof init?.body === 'string' ? new URLSearchParams(init.body) : null;
    this.requests.push({ method, url, auth: headers.get('Authorization'), body });

    if (url === 'https://www.strava.com/oauth/token') {
      if (this.tokenStatus !== 200) return json({ message: 'Bad Request', errors: [{ field: 'refresh_token', code: 'invalid' }] }, this.tokenStatus);
      this.tokenCount++;
      return json({
        access_token: `access-${this.tokenCount}`,
        refresh_token: `refresh-${this.tokenCount}`,
        expires_at: this.expiresAt,
        athlete: { id: 42, firstname: 'Test', lastname: 'Rider' },
      });
    }
    if (url === 'https://www.strava.com/oauth/deauthorize') return json({});
    if (url === 'https://www.strava.com/api/v3/uploads' && method === 'POST') {
      const id = this.nextUploadId++;
      if (this.uploadError) {
        const error = this.uploadError;
        this.uploadError = null;
        return json({ id, status: 'There was an error processing your activity.', error, activity_id: null }, 201);
      }
      this.uploads.set(id, this.processingPolls);
      return json({ id, status: 'Your activity is still being processed.', error: null, activity_id: null }, 201);
    }
    const match = url.match(/\/api\/v3\/uploads\/(\d+)$/);
    if (match) {
      const id = Number(match[1]);
      const remaining = this.uploads.get(id) ?? 0;
      this.uploads.set(id, remaining - 1);
      return remaining > 1
        ? json({ id, status: 'Your activity is still being processed.', error: null, activity_id: null })
        : json({ id, status: 'Your activity is ready.', error: null, activity_id: 9000 + id });
    }
    if (url.startsWith('https://www.strava.com/api/v3/') && method === 'GET') {
      if (this.rateLimitNext > 0) {
        this.rateLimitNext--;
        return json({ message: 'Rate Limit Exceeded' }, 429);
      }
      const response = this.read(url);
      if (this.readUsage !== null) response.headers.set('X-ReadRateLimit-Usage', this.readUsage);
      return response;
    }
    return json({ message: 'Not Found' }, 404);
  };

  private read(url: string): Response {
    if (/\/api\/v3\/athletes\/\d+\/routes\?/.test(url)) return json(this.routes);
    const starred = url.match(/\/api\/v3\/segments\/starred\?page=(\d+)&per_page=(\d+)$/);
    if (starred) {
      const [page, perPage] = [Number(starred[1]), Number(starred[2])];
      return json(this.starred.slice((page - 1) * perPage, page * perPage));
    }
    const segment = url.match(/\/api\/v3\/segments\/(\d+)$/);
    if (segment) {
      const detail = this.segmentDetails.get(Number(segment[1]));
      return detail ? json(detail) : json({ message: 'Record Not Found' }, 404);
    }
    const activity = url.match(/\/api\/v3\/activities\/(\d+)\?include_all_efforts=true$/);
    if (activity) {
      const body = this.activities.get(Number(activity[1]));
      return body ? json(body) : json({ message: 'Record Not Found' }, 404);
    }
    const gpx = url.match(/\/api\/v3\/routes\/(\d+)\/export_gpx$/);
    if (gpx) {
      const xml = this.routeGpx.get(gpx[1]!);
      return xml === undefined ? json({ message: 'Record Not Found' }, 404) : new Response(xml, { status: 200, headers: { 'Content-Type': 'application/gpx+xml' } });
    }
    const streams = url.match(/\/api\/v3\/routes\/(\d+)\/streams$/);
    if (streams && this.routeStreams.has(streams[1]!)) return json(this.routeStreams.get(streams[1]!));
    return json({ message: 'Not Found' }, 404);
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
