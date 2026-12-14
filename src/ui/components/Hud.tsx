import type { WattLockState } from '../../core/control/wattLock';
import type { RideSnapshot } from '../../core/engine/rideEngine';
import { formatDuration, formatKm, formatKmh } from '../format';

function Metric({ label, value, unit, primary = false }: { label: string; value: string; unit?: string; primary?: boolean }) {
  return (
    <div className={`metric${primary ? ' metric--primary' : ''}`}>
      <span className="metric__label">{label}</span>
      <span className="metric__value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
    </div>
  );
}

export function Hud({ ride, wattLock }: { ride: RideSnapshot; wattLock: WattLockState }) {
  return (
    <div className="hud">
      <Metric label="Power (3 s)" value={Math.round(ride.powerAvgW).toString()} unit="W" primary />
      <Metric label="Target" value={wattLock.enabled ? wattLock.targetW.toString() : '–'} unit={wattLock.enabled ? 'W' : ''} />
      <Metric label="Heart rate" value={ride.heartRateBpm === null ? '–' : ride.heartRateBpm.toString()} unit="bpm" />
      <Metric label="Cadence" value={Math.round(ride.cadenceRpm).toString()} unit="rpm" />
      <Metric label="Speed" value={formatKmh(ride.speedMps)} unit="km/h" />
      <Metric label="Grade" value={ride.route ? ride.route.gradePct.toFixed(1) : '–'} unit="%" />
      <Metric label="Distance" value={formatKm(ride.distanceM)} unit="km" />
      <Metric label="Moving time" value={formatDuration(ride.movingTimeS)} />
      <Metric label="Elapsed" value={formatDuration(ride.elapsedTimeS)} />
    </div>
  );
}
