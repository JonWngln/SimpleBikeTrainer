import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshLambertMaterial, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import type { WorldLook } from '../../core/world/config';

const CRANK_M = 0.17;
const LEG_M = 0.46;
const PEDAL_AXLE = new Vector3(0, 0.29, 0);
const HIP = new Vector3(0, 0.97, 0.2);
const UP = new Vector3(0, 1, 0);

/** Simple cyclist built from basic shapes. Rides towards −z; the origin is where the tyres touch the road. */
export class RiderModel {
  readonly group = new Group();
  private readonly wheels: Group[] = [];
  private readonly legs: { side: number; thigh: Mesh; shin: Mesh; crank: Mesh }[] = [];
  private wheelAngle = 0;
  private crankAngle = 0;
  private readonly materials: MeshLambertMaterial[] = [];
  private readonly tube = new CylinderGeometry(1, 1, 1, 7);

  constructor(
    private readonly wheelRadiusM: number,
    look: WorldLook['rider'],
  ) {
    this.group.rotation.order = 'YXZ';
    const frame = this.material(look.frame);
    const jersey = this.material(look.jersey);
    const skin = this.material(look.skin);
    const shorts = this.material(look.shorts);
    const white = this.material(look.helmet);

    const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
    const r = wheelRadiusM;
    const rear = v(0, r, 0.42);
    const front = v(0, r, -0.6);
    const seat = v(0, 0.9, 0.17);
    const headTube = v(0, 0.85, -0.42);
    for (const hub of [rear, front]) this.addWheel(hub, frame);
    for (const [a, b] of [[rear, PEDAL_AXLE], [rear, seat], [PEDAL_AXLE, seat], [PEDAL_AXLE, headTube], [seat, headTube], [front, headTube]] as const) this.bar(a, b, 0.018, frame);
    this.bar(v(-0.2, 0.95, -0.52), v(0.2, 0.95, -0.52), 0.015, frame);

    const shoulders = v(0, 1.37, -0.27);
    const torso = this.bar(HIP, shoulders, 0.15, jersey);
    torso.scale.x = 0.19;
    for (const side of [-1, 1]) {
      this.bar(v(side * 0.17, 1.35, -0.25), v(side * 0.21, 1.1, -0.36), 0.045, jersey);
      this.bar(v(side * 0.21, 1.1, -0.36), v(side * 0.19, 0.97, -0.58), 0.035, skin);
      this.legs.push({ side, thigh: this.bar(HIP, PEDAL_AXLE, 0.07, shorts), shin: this.bar(HIP, PEDAL_AXLE, 0.045, skin), crank: this.bar(HIP, PEDAL_AXLE, 0.014, frame) });
    }
    const head = this.mesh(new SphereGeometry(0.105, 10, 8), skin);
    head.position.set(0, 1.53, -0.37);
    const helmet = this.mesh(new SphereGeometry(0.135, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), white);
    helmet.scale.z = 1.25;
    helmet.position.set(0, 1.55, -0.35);
    this.pose();
  }

  animate(dtS: number, speedMps: number, cadenceRpm: number): void {
    this.wheelAngle = (this.wheelAngle + (speedMps / this.wheelRadiusM) * dtS) % (Math.PI * 2);
    this.crankAngle = (this.crankAngle + (cadenceRpm / 60) * Math.PI * 2 * dtS) % (Math.PI * 2);
    for (const wheel of this.wheels) wheel.rotation.x = -this.wheelAngle;
    this.pose();
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
  }

  /** Pedals from the crank angle, then each knee from the two leg lengths. */
  private pose(): void {
    for (const { side, thigh, shin, crank } of this.legs) {
      const angle = this.crankAngle + (side > 0 ? 0 : Math.PI);
      const axle = PEDAL_AXLE.clone().setX(side * 0.07);
      const pedal = new Vector3(side * 0.11, PEDAL_AXLE.y + Math.cos(angle) * CRANK_M, PEDAL_AXLE.z - Math.sin(angle) * CRANK_M);
      const ankle = pedal.clone().add(new Vector3(0, 0.07, 0.04));
      const hip = HIP.clone().setX(side * 0.09);
      const reach = ankle.clone().sub(hip);
      const half = reach.length() / 2;
      const bend = Math.sqrt(Math.max(0, LEG_M ** 2 - half ** 2));
      const forward = new Vector3(0, reach.z, -reach.y).normalize();
      if (forward.z > 0) forward.negate();
      const knee = hip.clone().addScaledVector(reach, 0.5).addScaledVector(forward, bend);
      span(thigh, hip, knee);
      span(shin, knee, ankle);
      span(crank, axle, pedal);
    }
  }

  private addWheel(hub: Vector3, material: MeshLambertMaterial): void {
    const wheel = new Group();
    wheel.position.copy(hub);
    const tyre = new Mesh(new TorusGeometry(this.wheelRadiusM - 0.015, 0.017, 6, 28).rotateY(Math.PI / 2), material);
    tyre.castShadow = true;
    wheel.add(tyre);
    const spokes = this.material('#9aa3ad');
    for (let i = 0; i < 4; i++) {
      const spoke = new Mesh(new BoxGeometry(0.008, 2 * this.wheelRadiusM - 0.04, 0.008), spokes);
      spoke.rotation.x = (i * Math.PI) / 4;
      wheel.add(spoke);
    }
    this.wheels.push(wheel);
    this.group.add(wheel);
  }

  private material(color: string): MeshLambertMaterial {
    const material = new MeshLambertMaterial({ color, flatShading: true });
    this.materials.push(material);
    return material;
  }

  private mesh(geometry: Mesh['geometry'], material: MeshLambertMaterial): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  private bar(a: Vector3, b: Vector3, radius: number, material: MeshLambertMaterial): Mesh {
    const mesh = this.mesh(this.tube, material);
    mesh.scale.set(radius, 1, radius);
    span(mesh, a, b);
    return mesh;
  }
}

/** Stretches a unit cylinder from a to b, keeping its thickness. */
function span(mesh: Mesh, a: Vector3, b: Vector3): void {
  const direction = b.clone().sub(a);
  mesh.scale.y = direction.length();
  mesh.quaternion.setFromUnitVectors(UP, direction.normalize());
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
}
