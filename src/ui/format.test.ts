import { describe, expect, it } from 'vitest';
import { formatDuration, formatGap, formatKm, formatKmh } from './format';

describe('format', () => {
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65.9)).toBe('01:05');
    expect(formatDuration(3725)).toBe('1:02:05');
  });

  it('formats signed time gaps', () => {
    expect(formatGap(5.4)).toBe('+0:05');
    expect(formatGap(-62)).toBe('\u22121:02');
    expect(formatGap(0.2)).toBe('\u00b10:00');
  });

  it('formats distance and speed', () => {
    expect(formatKm(12345)).toBe('12.35');
    expect(formatKmh(10)).toBe('36.0');
  });
});
