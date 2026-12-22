import type { HeightFn } from './shapedTerrain';

export interface PatchOptions {
  /** North-west corner; `sizeM` is a multiple of `spacingM`. */
  x0: number;
  z0: number;
  sizeM: number;
  spacingM: number;
  height: HeightFn;
  /** Writes the colour of one triangle, given its centre and `slope` (rise over run). */
  color: (x: number, z: number, height: number, slope: number, out: [number, number, number]) => void;
  /** Edges get a curtain this deep, which hides cracks towards patches with another spacing. */
  skirtM: number;
  /** Square left out because a finer patch covers it. */
  hole?: { x0: number; z0: number; sizeM: number };
}

/** Plain triangles without shared corners, so that every triangle has a single colour. */
export interface PatchGeometry {
  /** Relative to the patch corner (x, z) and sea level (y). */
  positions: Float32Array;
  colors: Float32Array;
}

/**
 * Builds one square of terrain. Every cell is split from its north-east to its south-west corner,
 * like the facets of `ShapedTerrain`. Yields after every row, so the caller can spread it over frames.
 */
export function* buildPatch(options: PatchOptions): Generator<void, PatchGeometry> {
  const { x0, z0, sizeM, spacingM: s, height, color, skirtM, hole } = options;
  const cells = Math.round(sizeM / s);
  const side = cells + 1;
  const inHole = (i: number, j: number): boolean => {
    if (!hole) return false;
    const x = x0 + (i + 0.5) * s;
    const z = z0 + (j + 0.5) * s;
    return x > hole.x0 && x < hole.x0 + hole.sizeM && z > hole.z0 && z < hole.z0 + hole.sizeM;
  };
  const present = (i: number, j: number) => i >= 0 && j >= 0 && i < cells && j < cells && !inHole(i, j);

  let triangles = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      if (!present(i, j)) continue;
      triangles += 2;
      for (const [a, b] of [[i, j - 1], [i, j + 1], [i - 1, j], [i + 1, j]] as const) if (!present(a, b)) triangles += 2;
    }
  }

  const heights = new Float32Array(side * side);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      if (present(i, j) || present(i - 1, j) || present(i, j - 1) || present(i - 1, j - 1)) heights[j * side + i] = height(x0 + i * s, z0 + j * s);
    }
    yield;
  }

  const positions = new Float32Array(triangles * 9);
  const colors = new Float32Array(triangles * 9);
  const rgb: [number, number, number] = [0, 0, 0];
  let at = 0;
  const corner = (i: number, j: number, drop: number) => {
    positions[at] = i * s;
    positions[at + 1] = heights[j * side + i]! - drop;
    positions[at + 2] = j * s;
    colors.set(rgb, at);
    at += 3;
  };
  const curtain = (ai: number, aj: number, bi: number, bj: number) => {
    corner(ai, aj, 0);
    corner(ai, aj, skirtM);
    corner(bi, bj, 0);
    corner(bi, bj, 0);
    corner(ai, aj, skirtM);
    corner(bi, bj, skirtM);
  };
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      if (!present(i, j)) continue;
      const nw = heights[j * side + i]!;
      const ne = heights[j * side + i + 1]!;
      const sw = heights[(j + 1) * side + i]!;
      const se = heights[(j + 1) * side + i + 1]!;
      color(x0 + (i + 1 / 3) * s, z0 + (j + 1 / 3) * s, (nw + ne + sw) / 3, Math.hypot(ne - nw, sw - nw) / s, rgb);
      corner(i, j, 0);
      corner(i, j + 1, 0);
      corner(i + 1, j, 0);
      if (!present(i, j - 1)) curtain(i, j, i + 1, j);
      if (!present(i - 1, j)) curtain(i, j, i, j + 1);
      color(x0 + (i + 2 / 3) * s, z0 + (j + 2 / 3) * s, (ne + sw + se) / 3, Math.hypot(se - sw, se - ne) / s, rgb);
      corner(i + 1, j, 0);
      corner(i, j + 1, 0);
      corner(i + 1, j + 1, 0);
      if (!present(i, j + 1)) curtain(i, j + 1, i + 1, j + 1);
      if (!present(i + 1, j)) curtain(i + 1, j, i + 1, j + 1);
    }
    yield;
  }
  return { positions, colors };
}
