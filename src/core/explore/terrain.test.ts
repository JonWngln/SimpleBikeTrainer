import { describe, expect, it, vi } from 'vitest';
import { TerrainSampler, terrariumHeight, tileCoords, tileUrl, type TerrainTile } from './terrain';

/** Inverse of the Terrarium encoding, for building test tiles. */
function encode(heightM: number): [number, number, number] {
  const v = heightM + 32768;
  const r = Math.floor(v / 256);
  const g = Math.floor(v - r * 256);
  const b = Math.round((v - r * 256 - g) * 256);
  return [r, g, b];
}

/** A tile whose height is `fn(global pixel x, global pixel y)` at each pixel centre. */
function tile(size: number, tx: number, ty: number, fn: (gx: number, gy: number) => number): TerrainTile {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = encode(fn(tx * size + x, ty * size + y));
      data.set([r, g, b, 255], (y * size + x) * 4);
    }
  }
  return { size, data };
}

/** Inverse of `tileCoords` for test points. */
function latLonAt(z: number, x: number, y: number) {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

describe('terrariumHeight', () => {
  it('decodes the Terrarium encoding', () => {
    expect(terrariumHeight(128, 0, 0)).toBe(0);
    expect(terrariumHeight(129, 194, 128)).toBe(450.5);
    expect(terrariumHeight(127, 255, 0)).toBe(-1);
  });
});

describe('tileCoords', () => {
  it('maps lat/lon to Web Mercator tiles', () => {
    expect(tileCoords({ lat: 0, lon: 0 }, 1)).toEqual({ x: 1, y: 1 });
    const munich = tileCoords({ lat: 48.137, lon: 11.575 }, 13);
    expect(Math.floor(munich.x)).toBe(4359);
    expect(Math.floor(munich.y)).toBe(2842);
  });

  it('fills the URL template', () => {
    expect(tileUrl('https://t/{z}/{x}/{y}.png', 13, 4359, 2843)).toBe('https://t/13/4359/2843.png');
  });
});

describe('TerrainSampler', () => {
  const z = 13;
  const size = 4;
  // A plane rising 10 m per pixel to the east: easy to check bilinear interpolation.
  const plane = (gx: number) => 500 + gx * 10 - 4359 * size * 10;
  const loader = vi.fn(async (_z: number, x: number, y: number) => tile(size, x, y, plane));

  it('interpolates between pixel centres, also across tile edges', async () => {
    const sampler = new TerrainSampler(loader, z);
    const centre = latLonAt(z, 4359 + 1.5 / size, 2843 + 1.5 / size); // centre of pixel (1, 1)
    const edge = latLonAt(z, 4360, 2843.5); // exactly on the boundary to the next tile
    await sampler.load([centre, edge]);
    expect(sampler.heightAt(centre)).toBeCloseTo(plane(4359 * size + 1), 1);
    // Halfway between the last pixel of one tile and the first of the next.
    expect(sampler.heightAt(edge)).toBeCloseTo(plane(4360 * size - 0.5), 1);
  });

  it('loads each tile only once', async () => {
    loader.mockClear();
    const sampler = new TerrainSampler(loader, z);
    const p = latLonAt(z, 4359.5, 2843.5);
    await Promise.all([sampler.load([p]), sampler.load([p])]);
    await sampler.load([p]);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('refuses points whose tiles were not loaded', () => {
    const sampler = new TerrainSampler(loader, z);
    expect(() => sampler.heightAt({ lat: 48, lon: 11 })).toThrow(/not loaded/);
  });

  it('rejects tiles with the wrong pixel count', async () => {
    const sampler = new TerrainSampler(async () => ({ size: 4, data: new Uint8ClampedArray(10) }), z);
    await expect(sampler.load([latLonAt(z, 4359.5, 2843.5)])).rejects.toThrow(/wrong size/);
  });
});
