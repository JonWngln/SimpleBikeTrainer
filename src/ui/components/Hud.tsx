import type { TrainerControlState } from '../../core/control/trainerControl';
import type { ShiftingState } from '../../core/control/virtualShifting';
import type { RideSnapshot } from '../../core/engine/rideEngine';
import { formatDuration, formatKm, formatKmh } from '../format';

function Metric({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="metric">
      <span className="metric__label">{label}</span>
      <span className="metric__value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
    </div>
  );
}

function Headline({ label, value, unit, accent = false }: { label: string; value: string; unit: string; accent?: boolean }) {
  return (
    <div className={`hud-panel__head${accent ? ' hud-panel__head--accent' : ''}`}>
      <span className="metric__label">{label}</span>
      <span className="hud-panel__big">
        {value}
        <small>{unit}</small>
      </span>
    </div>
  );
}

/** Ride data in two floating panels over the map (SPEC §4): effort on the left, progress on the right. */
export function Hud({ ride, control, gear }: { ride: RideSnapshot; control: TrainerControlState; gear: ShiftingState }) {
  const target = control.targetW === null ? '–' : control.targetW.toString();
  return (
    <>
      <section className="hud-panel hud-panel--left" aria-label="Effort">
        <Headline label="Power 3 s" value={Math.round(ride.powerAvgW).toString()} unit="W" accent />
        <Metric label="Avg power" value={Math.round(ride.averagePowerW).toString()} unit="W" />
        <Metric label="Heart rate" value={ride.heartRateBpm === null ? '–' : ride.heartRateBpm.toString()} unit="bpm" />
        <Metric label="Cadence" value={Math.round(ride.cadenceRpm).toString()} unit="rpm" />
        {control.mode === 'wattLock' ? <Metric label="Watt lock" value={target} unit="W" /> : <Metric label="Gear" value={gear.label} />}
        <Metric label="Target" value={target} unit={control.targetW === null ? '' : 'W'} />
      </section>
      <section className="hud-panel hud-panel--right" aria-label="Progress">
        <Headline label="Speed" value={formatKmh(ride.speedMps)} unit="km/h" />
        <Metric label="Avg speed" value={formatKmh(ride.averageSpeedMps)} unit="km/h" />
        <Metric label="Distance" value={formatKm(ride.distanceM)} unit="km" />
        <Metric label="Elevation gain" value={Math.round(ride.elevationGainM).toString()} unit="m" />
        <Metric label="Grade" value={ride.route ? ride.route.gradePct.toFixed(1) : '–'} unit="%" />
        <Metric label="Moving time" value={formatDuration(ride.movingTimeS)} />
      </section>
    </>
  );
}
