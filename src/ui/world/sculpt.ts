import { BufferAttribute, BufferGeometry, CylinderGeometry, Euler, IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { merge, paint } from './assets';

const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);

/** Cross-section of a lofted body: centre (y, z), half its width and half its height. */
export type Ring = readonly [y: number, z: number, halfWidth: number, halfHeight: number];

/** Collects coloured shapes and joins them into one geometry, so a detailed model stays one draw call. */
export class Sculpt {
  private readonly parts: BufferGeometry[] = [];

  add(geometry: BufferGeometry, color: string, position = new Vector3(), rotation = new Euler(), scale = new Vector3(1, 1, 1)): void {
    geometry.applyMatrix4(new Matrix4().compose(position, new Quaternion().setFromEuler(rotation), scale));
    geometry.deleteAttribute('uv');
    this.parts.push(paint(geometry, color));
  }

  /** Round bar from a to b, possibly tapered. */
  bar(a: Vector3, b: Vector3, radiusA: number, radiusB: number, color: string, sides = 7): void {
    const direction = b.clone().sub(a);
    const turn = new Quaternion().setFromUnitVectors(UP, direction.clone().normalize());
    this.add(new CylinderGeometry(radiusB, radiusA, direction.length(), sides), color, a.clone().add(b).multiplyScalar(0.5), new Euler().setFromQuaternion(turn));
  }

  ball(centre: Vector3, radius: number, color: string): void {
    this.add(new IcosahedronGeometry(radius, 1), color, centre);
  }

  /** Closed body through elliptical cross-sections that follow each other in the plane of the bike. */
  loft(x: number, rings: readonly Ring[], color: string, sides = 8): void {
    const sections = rings.map(([y, z, halfWidth, halfHeight], i) => {
      const [y0, z0] = rings[Math.max(0, i - 1)]!;
      const [y1, z1] = rings[Math.min(rings.length - 1, i + 1)]!;
      const across = new Vector3(0, y1 - y0, z1 - z0).normalize().cross(SIDE);
      const centre = new Vector3(x, y, z);
      const corners = Array.from({ length: sides }, (_, k) => {
        const angle = ((k + 0.5) / sides) * Math.PI * 2;
        return centre.clone().addScaledVector(SIDE, Math.cos(angle) * halfWidth).addScaledVector(across, Math.sin(angle) * halfHeight);
      });
      return { centre, corners };
    });
    const positions: number[] = [];
    const triangle = (inside: Vector3, a: Vector3, b: Vector3, c: Vector3) => {
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      for (const p of normal.dot(a.clone().sub(inside)) < 0 ? [a, c, b] : [a, b, c]) positions.push(p.x, p.y, p.z);
    };
    for (let i = 0; i + 1 < sections.length; i++) {
      const [from, to] = [sections[i]!, sections[i + 1]!];
      const inside = from.centre.clone().add(to.centre).multiplyScalar(0.5);
      for (let k = 0; k < sides; k++) {
        const next = (k + 1) % sides;
        triangle(inside, from.corners[k]!, from.corners[next]!, to.corners[k]!);
        triangle(inside, from.corners[next]!, to.corners[next]!, to.corners[k]!);
      }
    }
    const middle = sections[Math.floor(sections.length / 2)]!.centre;
    for (const { corners } of [sections[0]!, sections.at(-1)!]) {
      for (let k = 1; k + 1 < sides; k++) triangle(middle, corners[0]!, corners[k]!, corners[k + 1]!);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    geometry.computeVertexNormals();
    this.add(geometry, color);
  }

  build(): BufferGeometry {
    return merge(this.parts);
  }
}
