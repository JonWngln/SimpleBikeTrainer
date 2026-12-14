import type { TrainerControlState } from '../../core/control/trainerControl';
import type { ShiftingState } from '../../core/control/virtualShifting';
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

export function Hud({ ride, control, gear }: { ride: RideSnapshot; control: TrainerControlState; gear: ShiftingState }) {
  const target = control.targetW === null ? '–' : control.targetW.toString();
  return (
    <div className="hud">
      <Metric label="Power (3 s)" value={Math.round(ride.powerAvgW).toString()} unit="W" primary />
      {control.mode === 'wattLock' ? (
        <Metric label="Watt lock" value={target} unit="W" />
      ) : (
        <Metric label={`Gear ${gear.gearIndex + 1}/${gear.gearCount}`} value={gear.label} />
      )}
      <Metric label="Target" value={target} unit={control.targetW === null ? '' : 'W'} />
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
