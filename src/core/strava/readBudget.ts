import type { SbtDatabase } from '../storage/db';
import type { Clock } from '../time/clock';
import { StravaError, type Fetch } from './stravaApi';

export interface ReadBudgetConfig {
  /** Strava's read limit per 15-minute window. */
  readLimit15Min: number;
  /** Strava's read limit per UTC day. */
  readLimitDay: number;
  /** Calls the background sync leaves free for route imports and other user actions. */
  reserveCalls: number;
}

/** Foreground: the user is waiting (route list, import). Background: segment sync, which keeps the reserve free. */
export type ReadPriority = 'foreground' | 'background';

interface BudgetState {
  windowStart: number;
  windowCount: number;
  dayStart: number;
  dayCount: number;
  /** After a 429: no reads before this time (epoch ms). */
  blockedUntil: number;
}

const KEY = 'stravaReadBudget';
const WINDOW_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const READ_USAGE_HEADER = 'X-ReadRateLimit-Usage';

/** Thrown instead of calling Strava when the budget is used up. */
export class ReadBudgetExhausted extends StravaError {
  constructor(readonly retryAt: number, now: number) {
    super(`Strava's read limit is used up. Try again in ${Math.max(1, Math.ceil((retryAt - now) / 60_000))} min.`, 429);
    this.name = 'ReadBudgetExhausted';
  }
}

/**
 * Counts Strava reads per 15-minute window and per UTC day (SPEC §9), persisted so a reload
 * doesn't reset them. Strava's own usage header wins when the browser can read it, and a 429
 * blocks all reads until the window resets.
 */
export class StravaReadBudget {
  private state: BudgetState = { windowStart: 0, windowCount: 0, dayStart: 0, dayCount: 0, blockedUntil: 0 };

  constructor(
    private readonly db: SbtDatabase,
    private readonly clock: Clock,
    private readonly config: ReadBudgetConfig,
  ) {}

  async load(): Promise<void> {
    const stored = (await this.db.settings.get(KEY))?.value as Partial<BudgetState> | undefined;
    this.state = { ...this.state, ...stored };
  }

  /** Reads still allowed now at this priority. */
  remaining(priority: ReadPriority): number {
    this.roll();
    const now = this.clock.now();
    if (now < this.state.blockedUntil) return 0;
    const reserve = priority === 'background' ? this.config.reserveCalls : 0;
    return Math.max(0, Math.min(this.config.readLimit15Min - this.state.windowCount - reserve, this.config.readLimitDay - this.state.dayCount - reserve));
  }

  /** When background reads are possible again (epoch ms); now if they are. */
  nextAvailableAt(priority: ReadPriority = 'background'): number {
    if (this.remaining(priority) > 0) return this.clock.now();
    const reserve = priority === 'background' ? this.config.reserveCalls : 0;
    if (this.state.dayCount + reserve >= this.config.readLimitDay) return this.state.dayStart + DAY_MS;
    return Math.max(this.state.blockedUntil, this.state.windowStart + WINDOW_MS);
  }

  /** A fetch that goes through the budget. Throws ReadBudgetExhausted instead of calling Strava. */
  fetchFor(priority: ReadPriority, fetch: Fetch): Fetch {
    return async (input, init) => {
      if (this.remaining(priority) <= 0) throw new ReadBudgetExhausted(this.nextAvailableAt(priority), this.clock.now());
      this.state.windowCount++;
      this.state.dayCount++;
      await this.save();
      const response = await fetch(input, init);
      this.applyUsageHeader(response.headers.get(READ_USAGE_HEADER));
      if (response.status === 429) {
        const dayFull = this.state.dayCount >= this.config.readLimitDay;
        this.state.blockedUntil = dayFull ? this.state.dayStart + DAY_MS : this.state.windowStart + WINDOW_MS;
      }
      await this.save();
      return response;
    };
  }

  /** "15-min usage,daily usage", e.g. "12,340". */
  private applyUsageHeader(value: string | null): void {
    const [window, day] = (value ?? '').split(',').map((v) => Number(v.trim()));
    if (Number.isFinite(window)) this.state.windowCount = Math.max(this.state.windowCount, window!);
    if (Number.isFinite(day)) this.state.dayCount = Math.max(this.state.dayCount, day!);
  }

  private roll(): void {
    const now = this.clock.now();
    const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
    const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
    if (windowStart !== this.state.windowStart) this.state = { ...this.state, windowStart, windowCount: 0 };
    if (dayStart !== this.state.dayStart) this.state = { ...this.state, dayStart, dayCount: 0 };
  }

  private async save(): Promise<void> {
    await this.db.settings.put({ key: KEY, value: { ...this.state } });
  }
}
