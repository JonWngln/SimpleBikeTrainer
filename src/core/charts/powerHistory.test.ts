import { describe, expect, it } from 'vitest';
import { powerHistory, type PowerChartConfig } from './powerHistory';

const config: PowerChartConfig = { windowS: 5, smoothingS: 3, powerScaleFtpFactor: 1.5, heartRateScaleBpm: [60, 200] };
const samples = (powers: number[], hr: number | null = 140) => powers.map((powerW) => ({ powerW, heartRateBpm: hr }));

describe('powerHistory', () => {
  it('is empty before the first sample', () => {
    expect(powerHistory([], 200, config)).toEqual({ powerW: [], heartRateBpm: [], powerScaleW: 300 });
  });

  it('smooths over fewer samples while filling up', () => {
    expect(powerHistory(samples([90, 120, 150, 300]), 200, config).powerW).toEqual([90, 105, 120, 190]);
  });

  it('keeps only the last window and smooths its first bar with older samples', () => {
    const h = powerHistory(samples([0, 30, 60, 90, 120, 150, 180]), 200, config);
    expect(h.powerW).toEqual([30, 60, 90, 120, 150]);
  });

  it('carries heart rate through, including gaps', () => {
    const data = [...samples([100, 100], 130), ...samples([100], null)];
    expect(powerHistory(data, 200, config).heartRateBpm).toEqual([130, 130, null]);
  });

  it('scales power to 1.5 × FTP or the highest bar, whichever is larger', () => {
    expect(powerHistory(samples([100, 100, 100]), 200, config).powerScaleW).toBe(300);
    expect(powerHistory(samples([600, 600, 600]), 200, config).powerScaleW).toBe(600);
  });
});
