import type { RideSample, RideSnapshot } from '../engine/rideEngine';
import { RollingAverage } from '../engine/rollingAverage';
import { Emitter, type Unsubscribe } from '../util/emitter';

/** Energy estimate tunables (SPEC §4.2, `src/config/energy.json`). */
export interface EnergyConfig {
  /** Share of the metabolic energy that ends up at the pedals. */
  grossEfficiency: number;
  /** Intensity is the average power over this many seconds of moving time. */
  intensityAverageS: number;
  /** [power / FTP, carbohydrate share of the energy], ascending; linear in between, flat outside. */
  carbShareByIntensity: ReadonlyArray<readonly [number, number]>;
  carbKcalPerG: number;
  fatKcalPerG: number;
  /** Carbs per hour are shown only after this much moving time. */
  ratesAfterS: number;
}

export interface EnergyState {
  /** Active energy: no resting metabolism. */
  energyKcal: number;
  carbsG: number;
  fatG: number;
  /** Carbs over moving time; null before `ratesAfterS`. */
  carbsPerHourG: number | null;
}

const JOULES_PER_KCAL = 4184;

export const EMPTY_ENERGY: EnergyState = { energyKcal: 0, carbsG: 0, fatG: 0, carbsPerHourG: null };

/** Checks the config once, so a broken table fails at startup. */
export function validateEnergyConfig(config: EnergyConfig): EnergyConfig {
  const table = config.carbShareByIntensity;
  if (table.length === 0) throw new Error('carbShareByIntensity must not be empty');
  table.forEach(([intensity, share], i) => {
    if (share < 0 || share > 1) throw new Error(`carb share ${share} is outside 0–1`);
    if (i > 0 && intensity <= table[i - 1]![0]) throw new Error('carbShareByIntensity must be ascending');
  });
  if (!(config.grossEfficiency > 0 && config.grossEfficiency <= 1)) throw new Error('grossEfficiency must be in (0, 1]');
  return config;
}

/** Carbohydrate share of the energy at `intensity` (power / FTP). */
export function carbShare(intensity: number, table: EnergyConfig['carbShareByIntensity']): number {
  const first = table[0]!;
  const last = table.at(-1)!;
  if (intensity <= first[0]) return first[1];
  if (intensity >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i]!;
    if (intensity <= x1) {
      const [x0, y0] = table[i - 1]!;
      return y0 + ((intensity - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return last[1];
}

/** Metabolic energy (kcal) behind `workJ` at the pedals. */
export function workToKcal(workJ: number, config: Pick<EnergyConfig, 'grossEfficiency'>): number {
  return workJ / config.grossEfficiency / JOULES_PER_KCAL;
}

/** Running totals; one `add` per recorded second. */
export class EnergySums {
  private readonly intensityPower: RollingAverage;
  private carbKcal = 0;
  private fatKcal = 0;

  constructor(private readonly config: EnergyConfig) {
    this.intensityPower = new RollingAverage(Math.max(1, Math.round(config.intensityAverageS)));
  }

  add(powerW: number, dtS: number, ftpW: number): void {
    this.intensityPower.push(powerW);
    const kcal = workToKcal(powerW * dtS, this.config);
    if (kcal <= 0) return;
    const share = ftpW > 0 ? carbShare(this.intensityPower.value / ftpW, this.config.carbShareByIntensity) : 0;
    this.carbKcal += kcal * share;
    this.fatKcal += kcal * (1 - share);
  }

  state(movingTimeS: number): EnergyState {
    const carbsG = this.carbKcal / this.config.carbKcalPerG;
    return {
      energyKcal: this.carbKcal + this.fatKcal,
      carbsG,
      fatG: this.fatKcal / this.config.fatKcalPerG,
      carbsPerHourG: movingTimeS >= this.config.ratesAfterS && movingTimeS > 0 ? (carbsG * 3600) / movingTimeS : null,
    };
  }
}

type EngineSource = {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): RideSnapshot;
  getSamples(): readonly RideSample[];
};

/**
 * Energy, carbs and fat burned in the ride (SPEC §4.2), for the effort panel. Works incrementally
 * like the lap tracker: each tick adds the new samples; a new, reset or restored ride is rebuilt
 * from the engine's samples. FTP is read per sample, so a change applies from then on.
 */
export class EnergyTracker {
  private state: EnergyState = EMPTY_ENERGY;
  private readonly changes = new Emitter<EnergyState>();
  private startedAt: number | null = null;
  private nextSample = 0;
  private lastMovingS = 0;
  private sums: EnergySums;

  constructor(
    private readonly engine: EngineSource,
    private readonly config: EnergyConfig,
    private readonly ftpW: () => number,
  ) {
    this.sums = new EnergySums(config);
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): EnergyState => this.state;

  start(): Unsubscribe {
    this.update();
    return this.engine.subscribe(() => this.update());
  }

  private update(): void {
    const snap = this.engine.getSnapshot();
    const samples = this.engine.getSamples();
    let rebuilt = false;
    if (snap.startedAt !== this.startedAt || samples.length < this.nextSample) {
      this.nextSample = 0;
      this.lastMovingS = 0;
      this.sums = new EnergySums(this.config);
      this.startedAt = snap.startedAt;
      rebuilt = true;
    }
    if (snap.startedAt === null) {
      if (this.state !== EMPTY_ENERGY) this.publish(EMPTY_ENERGY);
      return;
    }
    if (!rebuilt && this.nextSample === samples.length) return;
    const ftpW = this.ftpW();
    for (; this.nextSample < samples.length; this.nextSample++) {
      const sample = samples[this.nextSample]!;
      this.sums.add(sample.powerW, Math.max(0, sample.movingTimeS - this.lastMovingS), ftpW);
      this.lastMovingS = sample.movingTimeS;
    }
    this.publish(this.sums.state(this.lastMovingS));
  }

  private publish(state: EnergyState): void {
    this.state = state;
    this.changes.emit(state);
  }
}
