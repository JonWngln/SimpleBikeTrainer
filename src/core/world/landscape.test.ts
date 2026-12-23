import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import worldJson from '../../config/world.json';
import { tileCoords } from '../explore/terrain';
import { blocksRoad, buildHouses, buildingFrom, isAtBuilding, type Building, type BuildingColors, type Rgb } from './buildings';
import { Landscape } from './landscape';
import { centroid, decodeMapTile, fillPolygon, roadKind, tileToLatLon } from './mapTile';
import { LocalProjection, type GroundPoint } from './projection';

// Grimsel Pass with the lake Totesee. © OpenStreetMap contributors (ODbL), © OpenMapTiles, via OpenFreeMap.
const TILE = { z: 14, x: 8571, y: 5791 };
const bytes = new Uint8Array(readFileSync('test/fixtures/openmaptiles-grimsel-14-8571-5791.pbf')).buffer;

const config = worldJson.buildings;
const rect = (length: number, width: number, angleDeg = 0, x = 0, z = 0): GroundPoint[] => {
  const [c, s] = [Math.cos((angleDeg * Math.PI) / 180), Math.sin((angleDeg * Math.PI) / 180)];
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]] as const).map(([a, b]) => ({ x: x + (a * length * c - b * width * s) / 2, z: z + (a * length * s + b * width * c) / 2 }));
};

describe('decodeMapTile', () => {
  it('reads buildings, churches and water of a real tile', () => {
    const tile = decodeMapTile(bytes);
    expect(tile.buildings.length).toBeGreaterThan(5);
    expect(tile.buildings.every((b) => b.heightM > 0)).toBe(true);
    expect(tile.churches).toHaveLength(2);
    expect(tile.water.length).toBeGreaterThanOrEqual(6);
  });

  it('reads the roads of a real tile with their surface', () => {
    const { roads } = decodeMapTile(bytes);
    expect(new Set(roads.map((r) => r.kind))).toEqual(new Set(['main', 'minor', 'gravel']));
    expect(roads.every((r) => r.line.length >= 2)).toBe(true);
  });

  it('trusts the mapped surface and otherwise goes by the type of road', () => {
    expect(roadKind({ class: 'primary' })).toBe('main');
    expect(roadKind({ class: 'tertiary', surface: 'unpaved' })).toBe('gravel');
    expect(roadKind({ class: 'minor' })).toBe('minor');
    expect(roadKind({ class: 'track' })).toBe('gravel');
    expect(roadKind({ class: 'track', surface: 'paved' })).toBe('minor');
    expect(roadKind({ class: 'path', subclass: 'cycleway' })).toBe('minor');
    expect(roadKind({ class: 'path', subclass: 'steps' })).toBeNull();
    for (const type of ['motorway', 'rail', 'aerialway', 'ferry']) expect(roadKind({ class: type })).toBeNull();
  });

  it('treats a missing tile as empty', () => {
    expect(decodeMapTile(new ArrayBuffer(0))).toEqual({ buildings: [], churches: [], water: [], wood: [], roads: [] });
  });
});

describe('tile geometry', () => {
  it('converts tile positions back and forth', () => {
    const at = tileCoords(tileToLatLon(8571.25, 5791.75, 14), 14);
    expect(at.x).toBeCloseTo(8571.25, 6);
    expect(at.y).toBeCloseTo(5791.75, 6);
  });

  it('finds the centre in either direction of travel', () => {
    const ring = [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.1 }, { x: 0.3, y: 0.2 }, { x: 0.1, y: 0.2 }];
    for (const r of [ring, [...ring].reverse()]) {
      expect(centroid(r).x).toBeCloseTo(0.2);
      expect(centroid(r).y).toBeCloseTo(0.15);
    }
  });

  it('fills polygons, leaves holes open and cuts at the tile edge', () => {
    const square = (from: number, to: number) => [{ x: from, y: from }, { x: to, y: from }, { x: to, y: to }, { x: from, y: to }];
    const grid = new Uint8Array(100);
    fillPolygon(grid, 10, [square(0.1, 0.9), square(0.3, 0.5)], 1);
    expect(grid.reduce((a, b) => a + b)).toBe(64 - 4);
    expect(grid[3 * 10 + 3]).toBe(0);
    expect(grid[2 * 10 + 2]).toBe(1);
    const all = new Uint8Array(100);
    fillPolygon(all, 10, [square(-0.5, 1.5)], 1);
    expect(all.every((v) => v === 1)).toBe(true);
  });
});

describe('buildingFrom', () => {
  it('finds length, width and direction of a turned house', () => {
    const b = buildingFrom([rect(14, 9, 30, 50, -20)], 7, false, config)!;
    expect(b.shape).toBe('house');
    expect([b.x, b.z]).toEqual([expect.closeTo(50), expect.closeTo(-20)]);
    expect([b.lengthM, b.widthM]).toEqual([expect.closeTo(14), expect.closeTo(9)]);
    expect(Math.abs(b.ux * Math.cos(Math.PI / 6) + b.uz * Math.sin(Math.PI / 6))).toBeCloseTo(1);
  });

  it('leaves out sheds and keeps the outline of large, tall and winding buildings', () => {
    expect(buildingFrom([rect(4, 4)], 3, false, config)).toBeNull();
    expect(buildingFrom([rect(40, 30)], 8, false, config)?.shape).toBe('block');
    expect(buildingFrom([rect(12, 10)], 40, false, config)?.shape).toBe('block');
    const courtyard = buildingFrom([rect(22, 22), rect(16, 16)], 8, false, config)!;
    expect(courtyard.shape).toBe('block');
    expect(courtyard.areaM2).toBeCloseTo(22 * 22 - 16 * 16);
  });

  it('knows its own ground and when it stands on the road', () => {
    const b = buildingFrom([rect(14, 9)], 7, false, config)!;
    expect(isAtBuilding(b, 6, 4, 0)).toBe(true);
    expect(isAtBuilding(b, 6, 6, 0)).toBe(false);
    expect(isAtBuilding(b, 6, 6, 3)).toBe(true);
    const roadAt = (z: number) => (_x: number, pz: number) => Math.abs(pz - z);
    expect(blocksRoad(b, roadAt(4), 4)).toBe(true);
    expect(blocksRoad(b, roadAt(20), 4)).toBe(false);
  });
});

describe('buildHouses', () => {
  const c: Rgb = [1, 1, 1];
  const window: Rgb = [0, 0, 1];
  const colors: BuildingColors = { walls: [c], roofs: [c], blocks: [c], blockRoof: c, church: c, churchRoof: c, window };
  const run = (b: Building, height = (_x: number, _z: number) => 100) => {
    const work = buildHouses([b], { x0: 0, z0: 0 }, height, colors, config, () => [[0, 1, 2], [0, 2, 3]]);
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  };
  const ys = (p: Float32Array) => Array.from(p).filter((_, i) => i % 3 === 1);

  it('stands on the ground, also on a slope', () => {
    const b = buildingFrom([rect(14, 9)], 7, false, config)!;
    const flat = ys(run(b).positions);
    expect(Math.min(...flat)).toBeCloseTo(99.5);
    expect(Math.max(...flat)).toBeCloseTo(107 + (9 * config.roofPitch) / 2, 1);
    const slope = ys(run(b, (x) => 100 + x / 2).positions);
    expect(Math.min(...slope)).toBeCloseTo(100 - 3.5 - 0.5);
  });

  it('gives churches a tower and faces every wall and window outwards', () => {
    const church = buildingFrom([rect(20, 10)], 8, true, config)!;
    expect(Math.max(...ys(run(church).positions))).toBeGreaterThan(100 + config.towerHeightM);
    for (const outline of [rect(14, 9, 20), rect(40, 30, 20), rect(40, 30, 20).reverse()]) {
      const b = buildingFrom([outline], 9, false, config)!;
      const { positions: p, colors: rgb } = run(b);
      let windows = 0;
      for (let i = 0; i < p.length; i += 9) {
        const v = (k: number) => [p[i + 3 * k]!, p[i + 3 * k + 1]!, p[i + 3 * k + 2]!] as const;
        const [q, r, s] = [v(0), v(1), v(2)];
        const nx = (r[1] - q[1]) * (s[2] - q[2]) - (r[2] - q[2]) * (s[1] - q[1]);
        const nz = (r[0] - q[0]) * (s[1] - q[1]) - (r[1] - q[1]) * (s[0] - q[0]);
        const [mx, mz] = [(q[0] + r[0] + s[0]) / 3, (q[2] + r[2] + s[2]) / 3];
        const isWindow = rgb[i] === 0;
        if (isWindow) windows++;
        if (isWindow || Math.hypot(nx, nz) > 1) expect(nx * mx + nz * mz).toBeGreaterThan(-1e-3);
        // Windows must be in front of the wall, not behind it.
        if (isWindow) expect(isAtBuilding(b, mx, mz, 0)).toBe(false);
      }
      expect(windows).toBeGreaterThan(0);
    }
  });
});

describe('Landscape', () => {
  const centre = tileToLatLon(TILE.x + 0.5, TILE.y + 0.5, TILE.z);
  const projection = new LocalProjection(centre);
  const small = { x0: -400, z0: -400, sizeM: 800 };
  const loader = async (z: number, x: number, y: number) => (z === TILE.z && x === TILE.x && y === TILE.y ? bytes : new ArrayBuffer(0));

  it('puts lake, houses and chapel where they are', async () => {
    const land = new Landscape(loader, projection, worldJson.landscape, config);
    expect(land.coverAt(0, 0)).toBeNull();
    expect(await land.load(small, small, small)).toBe(true);
    // The label of the Totesee in OpenStreetMap.
    const lake = projection.toGround({ lat: 46.56063, lon: 8.33983 });
    expect(land.coverAt(lake.x, lake.z)).toBe('water');
    const area = { x0: -1000, z0: -1000, sizeM: 2000 };
    expect(land.waterIn(area).length).toBeGreaterThan(0);
    expect(land.buildingsIn(area).some((b) => b.shape === 'church')).toBe(true);
  });

  it('reports missing tiles and fetches only those again', async () => {
    let online = false;
    let requests = 0;
    const flaky = async (z: number, x: number, y: number) => {
      requests++;
      if (!online && z === 14) throw new Error('offline');
      return loader(z, x, y);
    };
    const land = new Landscape(flaky, projection, worldJson.landscape, config);
    expect(await land.load(small, small, small)).toBe(false);
    const before = requests;
    online = true;
    expect(await land.load(small, small, small)).toBe(true);
    expect(requests - before).toBe(1);
    await land.load(small, small, small);
    expect(requests - before).toBe(1);
  });
});
