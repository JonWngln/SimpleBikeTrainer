import type { SbtDatabase } from '../storage/db';
import { Emitter, type Unsubscribe } from '../util/emitter';

/** Rider settings edited in the UI (SPEC §6). Everything else is JSON config. */
export interface RiderSettings {
  riderMassKg: number;
  bikeMassKg: number;
  /** Scales the rider's CdA (see `riderCdaM2`). */
  heightCm: number;
  /** Used by workouts (milestone 8). */
  ftpW: number;
  drivetrainId: string;
}

export interface RiderSettingsLimits {
  riderMassKg: [number, number];
  bikeMassKg: [number, number];
  heightCm: [number, number];
  ftpW: [number, number];
}

const KEY = 'rider';

/** Clamps numbers to the limits and drops unknown drivetrains; invalid values fall back to the defaults. */
export function sanitizeRiderSettings(
  value: Partial<RiderSettings>,
  defaults: RiderSettings,
  limits: RiderSettingsLimits,
  drivetrainIds: readonly string[],
): RiderSettings {
  const number = (key: keyof RiderSettingsLimits) => {
    const raw = value[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return defaults[key];
    const [min, max] = limits[key];
    return Math.min(max, Math.max(min, raw));
  };
  const drivetrainId =
    typeof value.drivetrainId === 'string' && drivetrainIds.includes(value.drivetrainId)
      ? value.drivetrainId
      : defaults.drivetrainId;
  return {
    riderMassKg: number('riderMassKg'),
    bikeMassKg: number('bikeMassKg'),
    heightCm: number('heightCm'),
    ftpW: number('ftpW'),
    drivetrainId,
  };
}

/** Rider settings persisted in IndexedDB. Starts with the defaults until `load()` resolves. */
export class RiderSettingsStore {
  private settings: RiderSettings;
  private readonly changes = new Emitter<RiderSettings>();

  constructor(
    private readonly db: SbtDatabase,
    private readonly defaults: RiderSettings,
    private readonly limits: RiderSettingsLimits,
    private readonly drivetrainIds: readonly string[],
  ) {
    this.settings = sanitizeRiderSettings(defaults, defaults, limits, drivetrainIds);
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): RiderSettings => this.settings;

  get totalMassKg(): number {
    return this.settings.riderMassKg + this.settings.bikeMassKg;
  }

  async load(): Promise<void> {
    const stored = await this.db.settings.get(KEY);
    if (stored && typeof stored.value === 'object' && stored.value !== null) {
      this.set(sanitizeRiderSettings(stored.value as Partial<RiderSettings>, this.defaults, this.limits, this.drivetrainIds));
    }
  }

  async update(patch: Partial<RiderSettings>): Promise<void> {
    const next = sanitizeRiderSettings({ ...this.settings, ...patch }, this.defaults, this.limits, this.drivetrainIds);
    this.set(next);
    await this.db.settings.put({ key: KEY, value: next });
  }

  private set(next: RiderSettings): void {
    const same = (Object.keys(next) as (keyof RiderSettings)[]).every((key) => next[key] === this.settings[key]);
    if (same) return;
    this.settings = next;
    this.changes.emit(next);
  }
}
