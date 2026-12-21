import type { ReactNode } from 'react';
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

/**
 * Ride data in two floating panels over the map (SPEC §4): effort on the left, progress on the
 * right. `belowEffort` goes under the effort panel (the workout overlay), `belowProgress` under
 * the progress panel (the map orientation toggle).
 */
export function Hud({
  ride,
  control,
  gear,
  intensityPct = null,
  belowEffort,
  belowProgress,
}: {
  ride: RideSnapshot;
  control: TrainerControlState;
  gear: ShiftingState;
  /** Workout intensity while a workout sets the target. */
  intensityPct?: number | null;
  belowEffort?: ReactNode;
  belowProgress?: ReactNode;
}) {
  const target = control.targetW === null ? '–' : control.targetW.toString();
  return (
    <>
      <div className="hud-column hud-column--left">
        <section className="hud-panel hud-panel--left" aria-label="Effort">
          <Headline label="Power 3 s" value={Math.round(ride.powerAvgW).toString()} unit="W" accent />
          <Metric label="Avg power" value={Math.round(ride.averagePowerW).toString()} unit="W" />
          <Metric label="Heart rate" value={ride.heartRateBpm === null ? '–' : ride.heartRateBpm.toString()} unit="bpm" />
          <Metric label="Cadence" value={Math.round(ride.cadenceRpm).toString()} unit="rpm" />
          {control.mode === 'wattLock' ? (
            <Metric label="Watt lock" value={target} unit="W" />
          ) : control.mode === 'workout' ? (
            <Metric label="Intensity" value={String(intensityPct ?? 100)} unit="%" />
          ) : (
            <Metric label="Gear" value={control.mode === 'manual' ? 'Manual' : gear.label} />
          )}
          {control.mode === 'manual' ? (
            <Metric label="Sim grade" value={control.gradePct === null ? '–' : control.gradePct.toFixed(1)} unit="%" />
          ) : (
            <Metric label="Target" value={target} unit={control.targetW === null ? '' : 'W'} />
          )}
        </section>
        {belowEffort}
      </div>
      <div className="hud-column hud-column--right">
        <section className="hud-panel hud-panel--right" aria-label="Progress">
          <Headline label="Speed" value={formatKmh(ride.speedMps)} unit="km/h" />
          <Metric label="Avg speed" value={formatKmh(ride.averageSpeedMps)} unit="km/h" />
          <Metric label="Distance" value={formatKm(ride.distanceM)} unit="km" />
          <Metric label="Elevation gain" value={Math.round(ride.elevationGainM).toString()} unit="m" />
          <Metric label="Grade" value={ride.route ? ride.route.gradePct.toFixed(1) : '–'} unit="%" />
          <Metric label="Moving time" value={formatDuration(ride.movingTimeS)} />
        </section>
        {belowProgress}
      </div>
    </>
  );
}
