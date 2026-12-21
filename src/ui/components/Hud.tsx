import type { ReactNode } from 'react';
import type { TrainerControlState } from '../../core/control/trainerControl';
import type { ShiftingState } from '../../core/control/virtualShifting';
import type { RideSnapshot } from '../../core/engine/rideEngine';
import type { EnergyState } from '../../core/physiology/energy';
import { formatDuration, formatKm, formatKmh } from '../format';

function Metric({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) {
  return (
    <div className="metric">
      <span className="metric__label">{label}</span>
      <span className="metric__value">
        {note && <span className="metric__note">{note}</span>}
        {value}
        {unit && <small>{unit}</small>}
      </span>
    </div>
  );
}

function Headline({
  label,
  value,
  unit,
  accent = false,
  aside,
}: {
  label: string;
  value: string;
  unit: string;
  accent?: boolean;
  /** A small figure next to the label, e.g. the ERG target. */
  aside?: { label: string; value: string };
}) {
  return (
    <div className={`hud-panel__head${accent ? ' hud-panel__head--accent' : ''}`}>
      <span className="hud-panel__head-row">
        <span className="metric__label">{label}</span>
        {aside && (
          <span className="hud-panel__aside">
            <span className="metric__label">{aside.label}</span> {aside.value}
          </span>
        )}
      </span>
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
  energy,
  intensityPct = null,
  belowEffort,
  belowProgress,
}: {
  ride: RideSnapshot;
  control: TrainerControlState;
  gear: ShiftingState;
  /** Energy estimate (SPEC §4.2). */
  energy: EnergyState;
  /** Workout intensity while a workout sets the target. */
  intensityPct?: number | null;
  belowEffort?: ReactNode;
  belowProgress?: ReactNode;
}) {
  const target = control.targetW === null ? '–' : control.targetW.toString();
  // The ERG target sits small beside the power (SPEC §4); manual shifting shows the simulated grade there.
  const aside =
    control.mode === 'manual'
      ? { label: 'Sim', value: control.gradePct === null ? '–' : `${control.gradePct.toFixed(1)} %` }
      : { label: 'Target', value: control.targetW === null ? '–' : `${control.targetW} W` };
  const carbsPerHour = energy.carbsPerHourG === null ? '– g/h' : `${Math.round(energy.carbsPerHourG)} g/h`;
  return (
    <>
      <div className="hud-column hud-column--left">
        <section className="hud-panel hud-panel--left" aria-label="Effort">
          <Headline label="Power 3 s" value={Math.round(ride.powerAvgW).toString()} unit="W" accent aside={aside} />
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
          <Metric label="Energy" value={Math.round(energy.energyKcal).toString()} unit="kcal" />
          <Metric
            label="Carbs · Fat"
            value={`${Math.round(energy.carbsG)} · ${Math.round(energy.fatG)}`}
            unit="g"
            note={carbsPerHour}
          />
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
