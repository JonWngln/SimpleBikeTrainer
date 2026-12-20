/** Tunables of the power / heart-rate chart (SPEC §4.1), from charts.json. */
export interface PowerChartConfig {
  /** Seconds of moving time shown. */
  windowS: number;
  /** Power bars are a trailing average over this many samples (like the power figure). */
  smoothingS: number;
  /** The power scale reaches at least this multiple of the rider's FTP. */
  powerScaleFtpFactor: number;
  /** Fixed heart-rate scale [bottom, top]. */
  heartRateScaleBpm: [number, number];
}

interface Sample {
  powerW: number;
  heartRateBpm: number | null;
}

export interface PowerHistory {
  /** Smoothed power per sample, oldest first; at most `windowS` values. */
  powerW: number[];
  /** Heart rate per sample, aligned with `powerW`; null where no monitor sent data. */
  heartRateBpm: (number | null)[];
  /** Top of the power scale. */
  powerScaleW: number;
}

/**
 * The last `windowS` samples for the chart. The engine records one sample per second of moving
 * time only, so pauses and auto-pause are already left out.
 */
export function powerHistory(samples: readonly Sample[], ftpW: number, config: PowerChartConfig): PowerHistory {
  const { windowS, smoothingS, powerScaleFtpFactor } = config;
  const first = Math.max(0, samples.length - windowS);
  // Start the running sum early enough that the first shown bar is smoothed too.
  const warmUp = Math.max(0, first - (smoothingS - 1));
  const powerW: number[] = [];
  const heartRateBpm: (number | null)[] = [];
  let sum = 0;
  for (let i = warmUp; i < samples.length; i++) {
    sum += samples[i]!.powerW;
    if (i - smoothingS >= warmUp) sum -= samples[i - smoothingS]!.powerW;
    if (i < first) continue;
    const count = Math.min(smoothingS, i - warmUp + 1);
    powerW.push(sum / count);
    heartRateBpm.push(samples[i]!.heartRateBpm);
  }
  const powerScaleW = Math.max(ftpW * powerScaleFtpFactor, ...powerW);
  return { powerW, heartRateBpm, powerScaleW };
}
