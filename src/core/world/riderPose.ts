/** Position in the plane of the bike: up, and back (the rider looks towards −z). */
export interface SidePoint {
  y: number;
  z: number;
}

export interface LegPose {
  pedal: SidePoint;
  ankle: SidePoint;
  knee: SidePoint;
  hip: SidePoint;
  /** Rotation of the foot about the sideways axis; negative points the toes down. */
  footPitch: number;
}

/** Measures of the rider in meters. */
export const RIDER = {
  crankAxle: { y: 0.29, z: 0 },
  hip: { y: 0.965, z: 0.19 },
  crankM: 0.17,
  /** Thigh and shin are equally long. */
  legM: 0.46,
  /** From the pedal to the ankle with a level foot. */
  ankle: { y: 0.085, z: 0.115 },
} as const;

/** One leg for a crank angle (0 = pedal at the top, turning forwards). */
export function legPose(angle: number): LegPose {
  const { crankAxle, hip, crankM, legM } = RIDER;
  const pedal = { y: crankAxle.y + Math.cos(angle) * crankM, z: crankAxle.z - Math.sin(angle) * crankM };
  // The foot drops its toes a little, most of all on the way up.
  const footPitch = -0.22 - 0.16 * Math.sin(angle - 0.6);
  const [c, s] = [Math.cos(footPitch), Math.sin(footPitch)];
  const ankle = { y: pedal.y + RIDER.ankle.y * c - RIDER.ankle.z * s, z: pedal.z + RIDER.ankle.y * s + RIDER.ankle.z * c };
  // The knee follows from the two leg lengths; it always bends forwards.
  const [dy, dz] = [ankle.y - hip.y, ankle.z - hip.z];
  const reach = Math.hypot(dy, dz);
  const bend = Math.sqrt(Math.max(0, legM ** 2 - (reach / 2) ** 2));
  const knee = { y: hip.y + dy / 2 - (dz / reach) * bend, z: hip.z + dz / 2 + (dy / reach) * bend };
  return { pedal, ankle, knee, hip, footPitch };
}
