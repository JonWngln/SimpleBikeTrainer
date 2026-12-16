import type { Workout, WorkoutStep } from '../../core/workout/zwo';

/** Colour by intensity, like the usual training zones (fraction of FTP). */
export function zoneClass(power: number | null): string {
  if (power === null) return 'zone-free';
  if (power < 0.6) return 'zone-1';
  if (power < 0.76) return 'zone-2';
  if (power < 0.9) return 'zone-3';
  if (power < 1.05) return 'zone-4';
  if (power < 1.19) return 'zone-5';
  return 'zone-6';
}

const stepTop = (step: WorkoutStep) => Math.max(step.startPower ?? 0.5, step.endPower ?? 0.5);

/**
 * Interval chart: one shape per step, width = duration, height = target (ramps as slopes).
 * `elapsedS` draws the progress cursor and dims what is done.
 */
export function WorkoutChart({ workout, elapsedS = null, height = 56 }: { workout: Workout; elapsedS?: number | null; height?: number }) {
  const width = 200;
  const max = Math.max(1.2, ...workout.steps.map(stepTop));
  const x = (s: number) => (s / workout.totalDurationS) * width;
  const y = (p: number) => height - (p / max) * (height - 2);
  let t = 0;
  const shapes = workout.steps.map((step, i) => {
    const x0 = x(t);
    const x1 = x(t + step.durationS);
    t += step.durationS;
    const p0 = step.startPower ?? 0.5;
    const p1 = step.endPower ?? 0.5;
    const average = step.startPower === null ? null : (p0 + p1) / 2;
    return (
      <path
        key={i}
        className={`workout-chart__step ${zoneClass(average)}`}
        d={`M${x0.toFixed(2)},${height} L${x0.toFixed(2)},${y(p0).toFixed(2)} L${x1.toFixed(2)},${y(p1).toFixed(2)} L${x1.toFixed(2)},${height} Z`}
      />
    );
  });
  const ftp = y(1);
  return (
    <svg className="workout-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Workout intervals">
      {shapes}
      <line className="workout-chart__ftp" x1={0} x2={width} y1={ftp} y2={ftp} />
      {elapsedS !== null && (
        <>
          <rect className="workout-chart__done" x={0} y={0} width={x(elapsedS)} height={height} />
          <line className="workout-chart__cursor" x1={x(elapsedS)} x2={x(elapsedS)} y1={0} y2={height} />
        </>
      )}
    </svg>
  );
}
