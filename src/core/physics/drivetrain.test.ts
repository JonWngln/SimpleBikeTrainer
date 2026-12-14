import { describe, expect, it } from 'vitest';
import drivetrainsJson from '../../config/drivetrains.json';
import { buildDrivetrain, closestGear, gearLabel, gearSpeedMps, type DrivetrainPreset } from './drivetrain';

const axs: DrivetrainPreset = {
  id: 'axs',
  name: '48/35 10–33',
  kind: 'chainrings',
  chainrings: [48, 35],
  cassette: [10, 11, 12, 13, 14, 15, 17, 19, 21, 24, 28, 33],
};

describe('buildDrivetrain', () => {
  it('rides the small ring first, then the big ring only for harder gears', () => {
    const { gears } = buildDrivetrain(axs);
    expect(gears[0]).toEqual({ ratio: 35 / 33, chainring: 35, cog: 33 });
    expect(gears[11]).toMatchObject({ chainring: 35, cog: 10 });
    // 35/10 = 3.5 is the small ring's hardest; 48/13 = 3.69 is the first big-ring gear above it.
    expect(gears[12]).toMatchObject({ chainring: 48, cog: 13 });
    expect(gears.at(-1)).toMatchObject({ chainring: 48, cog: 10 });
    expect(gears).toHaveLength(16);
  });

  it('is strictly increasing in ratio', () => {
    const { gears } = buildDrivetrain(axs);
    for (let i = 1; i < gears.length; i++) expect(gears[i]!.ratio).toBeGreaterThan(gears[i - 1]!.ratio);
  });

  it('spaces virtual gears geometrically between the end ratios', () => {
    const { gears } = buildDrivetrain({ id: 'v', name: 'Virtual', kind: 'virtual', count: 24, minRatio: 1, maxRatio: 4 });
    expect(gears).toHaveLength(24);
    expect(gears[0]!.ratio).toBeCloseTo(1);
    expect(gears[23]!.ratio).toBeCloseTo(4);
    expect(gears[2]!.ratio / gears[1]!.ratio).toBeCloseTo(gears[1]!.ratio / gears[0]!.ratio);
  });

  it('rejects broken presets', () => {
    expect(() => buildDrivetrain({ id: 'v', name: 'x', kind: 'virtual', count: 1, minRatio: 1, maxRatio: 2 })).toThrow();
    expect(() => buildDrivetrain({ id: 'c', name: 'x', kind: 'chainrings', chainrings: [], cassette: [11] })).toThrow();
  });

  it('builds every shipped preset', () => {
    const presets = drivetrainsJson.presets as DrivetrainPreset[];
    for (const preset of presets) expect(buildDrivetrain(preset).gears.length).toBeGreaterThan(10);
    expect(presets.map((p) => p.id)).toContain(drivetrainsJson.defaultId);
  });
});

describe('gear helpers', () => {
  it('finds the closest gear and labels it', () => {
    const drivetrain = buildDrivetrain(axs);
    const index = closestGear(drivetrain, 35 / 21);
    expect(gearLabel(drivetrain.gears[index]!)).toBe('35×21');
    expect(gearLabel({ ratio: 2.345, chainring: null, cog: null })).toBe('2.35');
  });

  it('turns cadence into speed', () => {
    // 90 rpm in 48×12 (4.0) on a 2.1 m wheel: 1.5 rev/s × 4 × 2.1 = 12.6 m/s
    expect(gearSpeedMps(90, 4, 2.1)).toBeCloseTo(12.6);
    expect(gearSpeedMps(-5, 4, 2.1)).toBe(0);
  });
});
