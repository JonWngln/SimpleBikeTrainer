import type { LatLon } from '../route/geo';

/** Ground position in the local world: meters east (x) and south (z) of the origin. */
export interface GroundPoint {
  x: number;
  z: number;
}

const M_PER_DEG = (Math.PI / 180) * 6_371_008.8;

/** Flat local projection around `origin`; accurate to ~1 % within some 50 km. */
export class LocalProjection {
  private readonly mPerDegLon: number;

  constructor(private readonly origin: LatLon) {
    this.mPerDegLon = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  }

  toGround(p: LatLon): GroundPoint {
    return { x: (p.lon - this.origin.lon) * this.mPerDegLon, z: (this.origin.lat - p.lat) * M_PER_DEG };
  }

  toLatLon(x: number, z: number): LatLon {
    return { lat: this.origin.lat - z / M_PER_DEG, lon: this.origin.lon + x / this.mPerDegLon };
  }
}
