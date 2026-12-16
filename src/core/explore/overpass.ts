import type { Clock } from '../time/clock';
import { overpassQuery, parseOverpass, type BBox, type OsmWay, type RoadFilterConfig } from './osm';

export interface OverpassConfig {
  /** Tried in turn; a busy or failing server moves on to the next. */
  endpoints: string[];
  /** Server-side query timeout. */
  timeoutS: number;
  /** Requests per call before giving up. */
  attempts: number;
  /** Wait before the second attempt; doubles after each further one. */
  retryBaseMs: number;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class OverpassError extends Error {
  override name = 'OverpassError';
}

/** Status codes that mean "busy, try again later" (Overpass usage policy: back off). */
const RETRYABLE = new Set([429, 502, 503, 504]);

/** Downloads roads from the Overpass API with backoff and server fallback (SPEC §7.1). */
export class OverpassClient {
  /** The server that answered last; tried first next time. */
  private preferred = 0;

  constructor(
    private readonly fetchFn: FetchFn,
    private readonly clock: Clock,
    private readonly config: OverpassConfig,
    private readonly roads: RoadFilterConfig,
  ) {}

  /** The query for a box; also used as the cache key part that changes with the road filter. */
  query(bbox: BBox): string {
    return overpassQuery(bbox, this.roads, this.config.timeoutS);
  }

  async fetchRoads(bbox: BBox): Promise<OsmWay[]> {
    const body = new URLSearchParams({ data: this.query(bbox) }).toString();
    let lastError = 'no Overpass server configured';
    for (let attempt = 0; attempt < this.config.attempts; attempt++) {
      if (attempt > 0) await this.sleep(this.config.retryBaseMs * 2 ** (attempt - 1));
      const index = (this.preferred + attempt) % this.config.endpoints.length;
      const endpoint = this.config.endpoints[index];
      if (endpoint === undefined) break;
      let response: Response;
      try {
        response = await this.fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        });
      } catch (error) {
        lastError = `network error (${error instanceof Error ? error.message : String(error)})`;
        continue;
      }
      if (RETRYABLE.has(response.status)) {
        lastError = `server busy (HTTP ${response.status})`;
        continue;
      }
      if (!response.ok) throw new OverpassError(`Overpass request failed: HTTP ${response.status}`);
      let json: unknown;
      try {
        json = await response.json();
      } catch {
        // Overpass reports runtime errors (e.g. timeouts) as HTML with status 200.
        lastError = 'unreadable response';
        continue;
      }
      // A query that ran out of time or memory comes back with partial data and a remark.
      const remark = typeof json === 'object' && json !== null ? (json as { remark?: unknown }).remark : undefined;
      if (typeof remark === 'string' && /error/i.test(remark)) {
        lastError = `incomplete response (${remark})`;
        continue;
      }
      const ways = parseOverpass(json, this.roads);
      this.preferred = index;
      return ways;
    }
    throw new OverpassError(`Could not load roads: ${lastError}. Try again in a minute.`);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.clock.after(ms, resolve));
  }
}
