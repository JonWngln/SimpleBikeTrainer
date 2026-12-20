import { useMemo } from 'react';
import { powerHistory, type PowerChartConfig } from '../../core/charts/powerHistory';
import type { RideSample } from '../../core/engine/rideEngine';
import { zoneClass } from './WorkoutChart';

const HEIGHT = 100;
const ZONES = ['zone-1', 'zone-2', 'zone-3', 'zone-4', 'zone-5', 'zone-6'];

/**
 * Power and heart rate of the last minutes of moving time (SPEC §4.1): power as bars coloured by
 * FTP zone, heart rate as a line on its own scale. `sampleCount` changes with every new sample.
 */
export function PowerChart({
  samples,
  sampleCount,
  ftpW,
  config,
}: {
  samples: readonly RideSample[];
  sampleCount: number;
  ftpW: number;
  config: PowerChartConfig;
}) {
  const { windowS } = config;
  const chart = useMemo(() => {
    const history = powerHistory(samples, ftpW, config);
    const n = history.powerW.length;
    // Newest on the right: the window fills from the right edge.
    const x0 = windowS - n;
    const yPower = (w: number) => HEIGHT - (w / history.powerScaleW) * (HEIGHT - 4);
    const [hrLow, hrHigh] = config.heartRateScaleBpm;
    const yHr = (bpm: number) => HEIGHT - ((Math.min(hrHigh, Math.max(hrLow, bpm)) - hrLow) / (hrHigh - hrLow)) * (HEIGHT - 4);

    // One path per zone keeps the DOM small (300 bars → at most 6 paths).
    const bars = new Map<string, string>(ZONES.map((z) => [z, '']));
    history.powerW.forEach((w, i) => {
      if (w <= 0) return;
      const zone = zoneClass(w / ftpW);
      bars.set(zone, `${bars.get(zone) ?? ''}M${x0 + i},${HEIGHT}V${yPower(w).toFixed(1)}h1V${HEIGHT}Z`);
    });

    let hr = '';
    let pen = false;
    history.heartRateBpm.forEach((bpm, i) => {
      if (bpm === null) {
        pen = false;
        return;
      }
      hr += `${pen ? 'L' : 'M'}${x0 + i + 0.5},${yHr(bpm).toFixed(1)}`;
      pen = true;
    });
    return { n, bars, hr, ftpY: yPower(ftpW) };
    // `samples` is the engine's live array, so `sampleCount` is what tells us it grew.
  }, [samples, sampleCount, ftpW, config, windowS]);

  const minutes = Math.round(windowS / 60);
  return (
    <div className="power-chart" aria-label={`Power and heart rate, last ${minutes} minutes`}>
      <div className="power-chart__labels">
        <span>
          <span className="power-chart__power">Power</span> · <span className="power-chart__hr">Heart rate</span> · last {minutes} min
        </span>
        <span>FTP {Math.round(ftpW)} W</span>
      </div>
      {chart.n === 0 ? (
        <div className="power-chart__empty">Starts when you ride</div>
      ) : (
        <svg viewBox={`0 0 ${windowS} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          {[...chart.bars].map(([zone, d]) => d && <path key={zone} d={d} className={`power-chart__bars ${zone}`} />)}
          <line x1="0" x2={windowS} y1={chart.ftpY} y2={chart.ftpY} className="power-chart__ftp" vectorEffect="non-scaling-stroke" />
          {chart.hr && <path d={chart.hr} className="power-chart__hr-line" vectorEffect="non-scaling-stroke" />}
        </svg>
      )}
    </div>
  );
}
