import { describe, expect, it } from 'vitest';
import { legPose, RIDER, type SidePoint } from './riderPose';

const distance = (a: SidePoint, b: SidePoint) => Math.hypot(a.y - b.y, a.z - b.z);
const turn = Array.from({ length: 73 }, (_, i) => (i / 72) * Math.PI * 2);

describe('legPose', () => {
  it('keeps the leg lengths and never overstretches', () => {
    for (const angle of turn) {
      const { hip, knee, ankle, pedal } = legPose(angle);
      expect(distance(hip, knee)).toBeCloseTo(RIDER.legM, 9);
      expect(distance(knee, ankle)).toBeCloseTo(RIDER.legM, 9);
      expect(distance(hip, ankle)).toBeLessThan(2 * RIDER.legM * 0.99);
      expect(distance(pedal, RIDER.crankAxle)).toBeCloseTo(RIDER.crankM, 9);
    }
  });

  it('bends the knee forwards and moves without jumps', () => {
    turn.forEach((angle, i) => {
      const { hip, knee, ankle } = legPose(angle);
      const share = (knee.y - hip.y) / (ankle.y - hip.y);
      expect(knee.z).toBeLessThan(hip.z + (ankle.z - hip.z) * share);
      if (i > 0) expect(distance(knee, legPose(turn[i - 1]!).knee)).toBeLessThan(0.04);
    });
  });

  it('starts at the top and turns forwards', () => {
    expect(legPose(0).pedal.y).toBeCloseTo(RIDER.crankAxle.y + RIDER.crankM);
    expect(legPose(Math.PI / 2).pedal.z).toBeCloseTo(RIDER.crankAxle.z - RIDER.crankM);
  });
});
