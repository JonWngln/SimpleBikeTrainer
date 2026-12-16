export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatKm(meters: number): string {
  return (meters / 1000).toFixed(2);
}

export function formatKmh(metersPerSecond: number): string {
  return (metersPerSecond * 3.6).toFixed(1);
}

/** A time difference with its sign: "+0:05", "−1:02" (minus sign, not hyphen); "±0:00" when equal. */
export function formatGap(seconds: number): string {
  const rounded = Math.round(seconds);
  const abs = Math.abs(rounded);
  const text = `${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
  return rounded > 0 ? `+${text}` : rounded < 0 ? `\u2212${text}` : `\u00b1${text}`;
}
