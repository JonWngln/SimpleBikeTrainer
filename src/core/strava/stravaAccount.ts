import type { SbtDatabase } from '../storage/db';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import {
  authorizeUrl,
  deauthorize,
  exchangeCode,
  refreshTokens,
  StravaError,
  UPLOAD_SCOPE,
  type Fetch,
  type StravaApp,
  type StravaAthlete,
  type StravaTokens,
} from './stravaApi';

export interface StravaConfig {
  /** Refresh the access token when it expires within this many seconds. */
  refreshMarginS: number;
  pollIntervalMs: number;
  /** Give up waiting for Strava to process an upload after this long. */
  pollTimeoutMs: number;
  /** Strava routes shown in the start dialog. */
  routeListSize: number;
  /** Routes fetched per list request; runs and other types are filtered out of these. */
  routeFetchSize: number;
  /** Reuse the fetched route list for this long. */
  routeListTtlMin: number;
}

/** What is stored in IndexedDB (SPEC §9: client id and secret are kept locally). */
interface StoredStrava {
  app: StravaApp | null;
  tokens: StravaTokens | null;
  athlete: StravaAthlete | null;
  /** Scopes the athlete granted. Missing for connections made before milestone 9. */
  scopes?: string[] | null;
  autoUpload: boolean;
  /** Random value sent with the authorize request, checked on the redirect. */
  pendingState: string | null;
}

export interface StravaAccountState {
  loaded: boolean;
  clientId: string | null;
  /** API application entered. */
  configured: boolean;
  connected: boolean;
  athlete: StravaAthlete | null;
  /** Scopes the athlete granted; empty when not connected. */
  scopes: string[];
  autoUpload: boolean;
  error: string | null;
}

const KEY = 'strava';
const EMPTY: StoredStrava = { app: null, tokens: null, athlete: null, scopes: null, autoUpload: false, pendingState: null };
/** What the app asked for before milestone 9; assumed for connections that stored no scope. */
const LEGACY_SCOPES = ['read', UPLOAD_SCOPE];

/** Strava connection: the user's API application, OAuth tokens and preferences. */
export class StravaAccount {
  private stored: StoredStrava = EMPTY;
  private state: StravaAccountState = this.describe(false, null);
  private readonly changes = new Emitter<StravaAccountState>();
  private refreshing: Promise<string> | null = null;

  constructor(
    private readonly db: SbtDatabase,
    private readonly fetch: Fetch,
    private readonly clock: Clock,
    private readonly config: StravaConfig,
    private readonly randomState: () => string = () => crypto.randomUUID(),
  ) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): StravaAccountState => this.state;

  async load(): Promise<void> {
    const value = (await this.db.settings.get(KEY))?.value as Partial<StoredStrava> | undefined;
    this.stored = { ...EMPTY, ...value };
    this.publish(null);
  }

  /** Saves the user's API application. A different client id drops the current connection. */
  async setApp(clientId: string, clientSecret: string): Promise<void> {
    const app = { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
    if (!/^\d+$/.test(app.clientId)) throw new StravaError('The client ID is a number, see strava.com/settings/api.');
    if (app.clientSecret.length < 10) throw new StravaError('The client secret looks too short.');
    const sameApp = this.stored.app?.clientId === app.clientId;
    await this.save({ ...this.stored, app, ...(sameApp ? {} : { tokens: null, athlete: null, scopes: null }) });
  }

  /** Removes app and connection. */
  async forgetApp(): Promise<void> {
    await this.disconnect();
    await this.save({ ...this.stored, app: null });
  }

  async setAutoUpload(autoUpload: boolean): Promise<void> {
    await this.save({ ...this.stored, autoUpload });
  }

  /** URL of Strava's consent page. The app navigates there; Strava redirects back with a code. */
  async beginConnect(redirectUri: string): Promise<string> {
    const app = this.stored.app;
    if (!app) throw new StravaError('Enter your Strava API application first.');
    const pendingState = this.randomState();
    await this.save({ ...this.stored, pendingState });
    return authorizeUrl(app.clientId, redirectUri, pendingState);
  }

  /**
   * Handles the redirect back from Strava (query parameters of the app URL).
   * Returns false if the parameters are not a Strava redirect for us.
   */
  async completeConnect(params: URLSearchParams): Promise<boolean> {
    const state = params.get('state');
    if (!state || state !== this.stored.pendingState) return false;
    await this.save({ ...this.stored, pendingState: null });
    try {
      const error = params.get('error');
      if (error) throw new StravaError(error === 'access_denied' ? 'Strava access was not granted.' : `Strava: ${error}`);
      const scopes = (params.get('scope') ?? '').split(',').filter(Boolean);
      if (!scopes.includes(UPLOAD_SCOPE)) {
        throw new StravaError('Uploading needs the permission to "upload your activities". Connect again and keep it ticked.');
      }
      const code = params.get('code');
      const app = this.stored.app;
      if (!code || !app) throw new StravaError('The Strava redirect was incomplete.');
      const { tokens, athlete } = await exchangeCode(this.fetch, app, code);
      await this.save({ ...this.stored, tokens, athlete, scopes });
    } catch (error) {
      this.publish(messageOf(error));
    }
    return true;
  }

  async disconnect(): Promise<void> {
    const tokens = this.stored.tokens;
    await this.save({ ...this.stored, tokens: null, athlete: null, scopes: null });
    // Best effort: the local tokens are gone either way.
    if (tokens) await deauthorize(this.fetch, tokens.accessToken).catch(() => undefined);
  }

  /** A valid access token, refreshed if it is about to expire. */
  async accessToken(): Promise<string> {
    const { tokens, app } = this.stored;
    if (!tokens || !app) throw new StravaError('Not connected to Strava.');
    if (tokens.expiresAt - this.clock.now() > this.config.refreshMarginS * 1000) return tokens.accessToken;
    this.refreshing ??= (async () => {
      try {
        const fresh = await refreshTokens(this.fetch, app, tokens.refreshToken);
        await this.save({ ...this.stored, tokens: fresh });
        return fresh.accessToken;
      } catch (error) {
        // A revoked or invalid refresh token: the user has to connect again.
        if (error instanceof StravaError && (error.status === 400 || error.status === 401)) {
          await this.save({ ...this.stored, tokens: null, athlete: null, scopes: null });
        }
        throw error;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  dismissError(): void {
    this.publish(null);
  }

  private async save(next: StoredStrava): Promise<void> {
    this.stored = next;
    await this.db.settings.put({ key: KEY, value: next });
    this.publish(this.state.error);
  }

  private describe(loaded: boolean, error: string | null): StravaAccountState {
    return {
      loaded,
      clientId: this.stored.app?.clientId ?? null,
      configured: this.stored.app !== null,
      connected: this.stored.tokens !== null,
      athlete: this.stored.athlete,
      scopes: this.stored.tokens ? (this.stored.scopes ?? LEGACY_SCOPES) : [],
      autoUpload: this.stored.autoUpload,
      error,
    };
  }

  private publish(error: string | null): void {
    this.state = this.describe(true, error);
    this.changes.emit(this.state);
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
