/** A drivetrain preset from `drivetrains.json` (SPEC §6). */
export type DrivetrainPreset =
  | {
      id: string;
      name: string;
      kind: 'chainrings';
      /** Teeth, any order. */
      chainrings: number[];
      /** Teeth, any order. */
      cassette: number[];
    }
  | {
      id: string;
      name: string;
      kind: 'virtual';
      count: number;
      /** Easiest and hardest ratio; the gears in between are spaced geometrically. */
      minRatio: number;
      maxRatio: number;
    };

export interface Gear {
  /** Front / rear ratio. */
  ratio: number;
  /** Teeth, for real chainring/cassette presets. */
  chainring: number | null;
  cog: number | null;
}

export interface Drivetrain {
  id: string;
  name: string;
  /** Sequential shift order used by the shift buttons, easiest first. */
  gears: Gear[];
  /** Teeth, smallest first. Empty for virtual drivetrains. */
  chainrings: number[];
  /** Teeth, smallest first. Empty for virtual drivetrains. */
  cassette: number[];
}

/**
 * Builds the shift sequence for a preset. A single "harder/easier" pair of buttons needs one
 * ordered list, so 2× drivetrains are ridden like a synchro shift: every cog on the small ring,
 * then the big ring only for the gears harder than the small ring's hardest one. On screen,
 * chainring and cog can also be picked freely (any combination).
 */
export function buildDrivetrain(preset: DrivetrainPreset): Drivetrain {
  if (preset.kind === 'virtual') {
    if (preset.count < 2 || preset.minRatio <= 0 || preset.maxRatio <= preset.minRatio) {
      throw new Error(`Invalid virtual drivetrain "${preset.id}"`);
    }
    const factor = Math.pow(preset.maxRatio / preset.minRatio, 1 / (preset.count - 1));
    const gears = Array.from({ length: preset.count }, (_, i) => ({
      ratio: preset.minRatio * Math.pow(factor, i),
      chainring: null,
      cog: null,
    }));
    return { id: preset.id, name: preset.name, gears, chainrings: [], cassette: [] };
  }

  if (preset.chainrings.length === 0 || preset.cassette.length === 0) {
    throw new Error(`Drivetrain "${preset.id}" needs chainrings and a cassette`);
  }
  const rings = [...preset.chainrings].sort((a, b) => a - b);
  const cogs = [...preset.cassette].sort((a, b) => b - a); // largest cog (easiest) first
  const gears: Gear[] = [];
  for (const ring of rings) {
    const hardest = gears.at(-1)?.ratio ?? 0;
    for (const cog of cogs) {
      const ratio = ring / cog;
      if (ratio > hardest + 1e-9) gears.push({ ratio, chainring: ring, cog });
    }
  }
  return { id: preset.id, name: preset.name, gears, chainrings: rings, cassette: [...cogs].reverse() };
}

/** Index of the gear whose ratio is closest to `ratio`. */
export function closestGear(drivetrain: Drivetrain, ratio: number): number {
  let best = 0;
  drivetrain.gears.forEach((gear, i) => {
    if (Math.abs(gear.ratio - ratio) < Math.abs((drivetrain.gears[best]?.ratio ?? Infinity) - ratio)) best = i;
  });
  return best;
}

/** "34×21" for real gears, the ratio for virtual ones. */
export function gearLabel(gear: Gear): string {
  return gear.chainring !== null && gear.cog !== null ? `${gear.chainring}×${gear.cog}` : gear.ratio.toFixed(2);
}

/** Road speed for a cadence in a gear (rigid drivetrain, no slip). */
export function gearSpeedMps(cadenceRpm: number, ratio: number, wheelCircumferenceM: number): number {
  return (Math.max(0, cadenceRpm) / 60) * ratio * wheelCircumferenceM;
}
