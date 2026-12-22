import { BoxGeometry, type BufferGeometry, ConeGeometry, CylinderGeometry, Euler, Group, Matrix4, Mesh, MeshLambertMaterial, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import type { WorldLook } from '../../core/world/config';
import { legPose, RIDER, type SidePoint } from '../../core/world/riderPose';
import { Sculpt } from './sculpt';

type Look = WorldLook['rider'];

const SIDES = [-1, 1] as const;
const RIGHT = new Vector3(1, 0, 0);
const FULL_TURN = Math.PI * 2;
/** Sideways positions of the leg's joints. */
const HIP_X = 0.082;
const CRANK_X = 0.075;
const PEDAL_X = 0.115;

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Low-poly road cyclist. Rides towards −z; the origin is where the tyres touch the road. */
export class RiderModel {
  readonly group = new Group();
  private readonly material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private readonly wheels: Mesh[];
  private readonly legs: { side: number; thigh: Mesh; shin: Mesh; shoe: Mesh; crank: Mesh; pedal: Mesh }[];
  private wheelAngle = 0;
  private crankAngle = 0;

  constructor(
    private readonly wheelRadiusM: number,
    look: Look,
  ) {
    this.group.rotation.order = 'YXZ';
    const rear = v(0, wheelRadiusM, 0.42);
    const front = v(0, wheelRadiusM, -0.6);

    // Everything that doesn't move against the bike is one mesh.
    const still = new Sculpt();
    sculptBike(still, rear, front, look);
    sculptBody(still, look);
    sculptHead(still, look);
    sculptArms(still, look);
    this.mesh(still.build());

    const wheel = wheelGeometry(wheelRadiusM, look);
    this.wheels = [rear, front].map((hub) => {
      const mesh = this.mesh(wheel);
      mesh.position.copy(hub);
      return mesh;
    });
    const [thigh, shin, shoe] = [thighGeometry(look), shinGeometry(look), shoeGeometry(look)];
    const crank = single((s) => s.add(new BoxGeometry(0.012, RIDER.crankM, 0.02), look.metal, v(0, RIDER.crankM / 2, 0)));
    const pedal = single((s) => s.add(new BoxGeometry(0.075, 0.014, 0.06), look.tyre));
    this.legs = SIDES.map((side) => ({ side, thigh: this.mesh(thigh), shin: this.mesh(shin), shoe: this.mesh(shoe), crank: this.mesh(crank), pedal: this.mesh(pedal) }));
    this.pose();
  }

  animate(dtS: number, speedMps: number, cadenceRpm: number): void {
    this.wheelAngle = (this.wheelAngle + (speedMps / this.wheelRadiusM) * dtS) % FULL_TURN;
    this.crankAngle = (this.crankAngle + (cadenceRpm / 60) * FULL_TURN * dtS) % FULL_TURN;
    for (const wheel of this.wheels) wheel.rotation.x = -this.wheelAngle;
    this.pose();
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
    this.material.dispose();
  }

  private pose(): void {
    for (const { side, thigh, shin, shoe, crank, pedal } of this.legs) {
      const angle = this.crankAngle + (side > 0 ? 0 : Math.PI);
      const leg = legPose(angle);
      // The leg runs straight down from the hip to the pedal, seen from behind.
      const at = (p: SidePoint, x: number) => v(side * x, p.y, p.z);
      const hip = at(leg.hip, HIP_X);
      const knee = at(leg.knee, (HIP_X + PEDAL_X) / 2);
      const ankle = at(leg.ankle, PEDAL_X);
      aim(thigh, hip, knee);
      aim(shin, knee, ankle);
      shoe.position.copy(ankle);
      shoe.rotation.x = leg.footPitch;
      crank.position.copy(at(RIDER.crankAxle, CRANK_X));
      crank.rotation.x = -angle;
      pedal.position.copy(at(leg.pedal, PEDAL_X));
      pedal.rotation.x = leg.footPitch;
    }
  }

  private mesh(geometry: BufferGeometry): Mesh {
    const mesh = new Mesh(geometry, this.material);
    mesh.castShadow = true;
    this.group.add(mesh);
    return mesh;
  }
}

/** Places a limb that is modelled from its joint along +y, with its front towards +z. */
function aim(limb: Mesh, from: Vector3, to: Vector3): void {
  const along = to.clone().sub(from).normalize();
  const front = new Vector3().crossVectors(RIGHT, along).normalize();
  limb.position.copy(from);
  limb.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(new Vector3().crossVectors(along, front), along, front));
}

function single(shape: (s: Sculpt) => void): BufferGeometry {
  const s = new Sculpt();
  shape(s);
  return s.build();
}

function wheelGeometry(radiusM: number, look: Look): BufferGeometry {
  return single((s) => {
    const upright = new Euler(0, Math.PI / 2, 0);
    s.add(new TorusGeometry(radiusM - 0.014, 0.015, 6, 32), look.tyre, v(0, 0, 0), upright);
    s.add(new TorusGeometry(radiusM - 0.04, 0.014, 4, 32), look.rim, v(0, 0, 0), upright);
    for (let i = 0; i < 6; i++) s.add(new BoxGeometry(0.004, 2 * radiusM - 0.08, 0.006), look.metal, v(0, 0, 0), new Euler((i * Math.PI) / 6, 0, 0));
    s.bar(v(-0.045, 0, 0), v(0.045, 0, 0), 0.02, 0.02, look.tyre, 6);
  });
}

function sculptBike(s: Sculpt, rear: Vector3, front: Vector3, look: Look): void {
  const axle = v(0, RIDER.crankAxle.y, RIDER.crankAxle.z);
  const seat = v(0, 0.84, 0.165);
  const headTop = v(0, 0.86, -0.42);
  const headLow = v(0, 0.72, -0.455);
  s.bar(axle, seat, 0.02, 0.017, look.frame);
  s.bar(axle, headLow, 0.026, 0.022, look.frame);
  s.bar(seat, headTop, 0.016, 0.018, look.frame);
  s.bar(headLow, headTop, 0.023, 0.02, look.frame);
  for (const side of SIDES) {
    s.bar(v(side * 0.055, rear.y, rear.z), v(side * 0.025, axle.y, 0.03), 0.009, 0.012, look.frame);
    s.bar(v(side * 0.055, rear.y, rear.z), v(side * 0.012, 0.8, 0.175), 0.007, 0.009, look.frame);
    s.bar(v(side * 0.025, headLow.y, headLow.z), v(side * 0.05, front.y, front.z), 0.014, 0.008, look.frame);
  }

  // Seat post and saddle
  s.bar(seat, v(0, 0.93, 0.185), 0.013, 0.013, look.tyre);
  s.loft(0, [[0.945, 0.32, 0.066, 0.012], [0.95, 0.25, 0.07, 0.02], [0.948, 0.14, 0.03, 0.018], [0.943, 0.04, 0.017, 0.012]], look.tyre);

  // Stem, handlebar with drops, and brake hoods
  const stem = v(0, 0.9, -0.43);
  s.bar(headTop, stem, 0.017, 0.017, look.tyre);
  s.bar(stem, v(0, 0.915, -0.53), 0.015, 0.014, look.tyre);
  s.bar(v(-0.2, 0.915, -0.53), v(0.2, 0.915, -0.53), 0.012, 0.012, look.tyre);
  for (const side of SIDES) {
    const drop = ([[0.915, -0.53], [0.915, -0.6], [0.88, -0.645], [0.82, -0.64], [0.79, -0.59], [0.785, -0.52]] as const).map(([y, z]) => v(side * 0.2, y, z));
    for (let i = 0; i + 1 < drop.length; i++) s.bar(drop[i]!, drop[i + 1]!, 0.012, 0.012, look.tyre);
    s.loft(side * 0.2, [[0.92, -0.58, 0.015, 0.016], [0.935, -0.64, 0.016, 0.02], [0.975, -0.665, 0.012, 0.013]], look.tyre, 6);
  }

  // Chainring, cassette and bottle
  s.bar(v(0.056, axle.y, axle.z), v(0.064, axle.y, axle.z), 0.095, 0.095, look.rim, 18);
  s.bar(v(0.03, rear.y, rear.z), v(0.06, rear.y, rear.z), 0.045, 0.045, look.metal, 12);
  const besideTube = v(0, 0.045, 0.03);
  s.bar(axle.clone().lerp(headLow, 0.3).add(besideTube), axle.clone().lerp(headLow, 0.62).add(besideTube), 0.032, 0.032, look.white);
}

function sculptBody(s: Sculpt, look: Look): void {
  s.loft(0, [[0.945, 0.285, 0.075, 0.05], [0.965, 0.235, 0.132, 0.092], [1.03, 0.15, 0.137, 0.1], [1.09, 0.095, 0.124, 0.092]], look.shorts, 10);
  // Narrow at the waist, wide at the shoulders
  s.loft(
    0,
    [[1.07, 0.115, 0.128, 0.096], [1.15, 0.04, 0.122, 0.09], [1.26, -0.075, 0.143, 0.1], [1.35, -0.19, 0.163, 0.092], [1.395, -0.265, 0.148, 0.068], [1.41, -0.315, 0.07, 0.05]],
    look.jersey,
    10,
  );
  // Hem, collar and the three back pockets
  s.loft(0, [[1.062, 0.122, 0.1295, 0.0975], [1.082, 0.104, 0.1295, 0.0975]], look.trim, 10);
  s.loft(0, [[1.402, -0.3, 0.066, 0.052], [1.432, -0.335, 0.056, 0.05]], look.trim);
  for (const k of [-1, 0, 1]) {
    const out = 0.094 - Math.abs(k) * 0.017;
    s.add(new BoxGeometry(0.062, 0.095, 0.02), look.pocket, v(k * 0.069, 1.125 + 0.72 * out, 0.065 + 0.69 * out), new Euler(-0.8, k * 0.3, 0, 'YXZ'));
  }
}

function sculptHead(s: Sculpt, look: Look): void {
  s.bar(v(0, 1.41, -0.32), v(0, 1.5, -0.385), 0.048, 0.045, look.skin);
  s.loft(0, [[1.535, -0.285, 0.045, 0.05], [1.545, -0.32, 0.072, 0.085], [1.54, -0.385, 0.078, 0.098], [1.525, -0.445, 0.066, 0.088], [1.51, -0.475, 0.035, 0.05]], look.skin);
  s.add(new ConeGeometry(0.014, 0.035, 4), look.skin, v(0, 1.525, -0.487), new Euler(-Math.PI / 2 - 0.3, 0, 0));
  s.loft(0, [[1.536, -0.41, 0.083, 0.02], [1.53, -0.462, 0.07, 0.026], [1.526, -0.488, 0.042, 0.022]], look.glasses);

  // Helmet: a long shell, tipped forwards, with vents running from front to back
  const [width, height, length, tilt] = [0.1, 0.102, 0.155, -0.1];
  const tipped = new Euler(tilt, 0, 0);
  const centre = v(0, 1.576, -0.368);
  s.add(new SphereGeometry(1, 12, 5, 0, FULL_TURN, 0, Math.PI / 2), look.white, centre, tipped, v(width, height, length));
  s.add(new CylinderGeometry(1, 0.93, 1, 12), look.white, v(0, 1.566, -0.368), tipped, v(width, 0.026, length));
  for (const k of [-2, -1, 0, 1, 2]) {
    const x = k * 0.033;
    const narrower = Math.sqrt(1 - (x / width) ** 2);
    const onShell = (angle: number) => v(x, Math.cos(angle) * height * narrower + 0.002, Math.sin(angle) * length * narrower).applyEuler(tipped).add(centre);
    const step = 1.3 / 5;
    // The gap in the middle makes two vents of one line.
    for (const i of [0, 1, 3, 4]) s.bar(onShell(-0.65 + i * step), onShell(-0.65 + (i + 1) * step), 0.0065, 0.0065, look.vents, 4);
  }
  for (const side of SIDES) s.bar(v(side * 0.083, 1.55, -0.37), v(side * 0.045, 1.455, -0.42), 0.004, 0.004, look.vents, 4);
}

function sculptArms(s: Sculpt, look: Look): void {
  for (const side of SIDES) {
    const shoulder = v(side * 0.15, 1.365, -0.235);
    const cuff = v(side * 0.192, 1.215, -0.31);
    const elbow = v(side * 0.212, 1.135, -0.35);
    const wrist = v(side * 0.203, 0.99, -0.56);
    const hand = v(side * 0.2, 0.955, -0.625);
    s.ball(shoulder, 0.054, look.jersey);
    s.bar(shoulder, cuff, 0.052, 0.045, look.jersey, 8);
    s.bar(cuff.clone().lerp(shoulder, 0.13), cuff.clone().lerp(elbow, 0.06), 0.0475, 0.046, look.trim, 8);
    s.bar(cuff, elbow, 0.038, 0.034, look.skin, 8);
    s.ball(elbow, 0.035, look.skin);
    const forearm = elbow.clone().lerp(wrist, 0.35);
    s.bar(elbow, forearm, 0.034, 0.037, look.skin, 8);
    s.bar(forearm, wrist, 0.037, 0.024, look.skin, 8);
    // Gloves without fingertips, holding the brake hoods
    s.bar(wrist, hand, 0.026, 0.031, look.white, 6);
    s.ball(hand, 0.032, look.white);
    s.bar(hand, hand.clone().add(v(-side * 0.004, -0.035, -0.022)), 0.024, 0.018, look.skin, 6);
  }
}

function thighGeometry(look: Look): BufferGeometry {
  return single((s) => {
    s.loft(0, [[-0.02, 0, 0.082, 0.082], [0.16, 0, 0.077, 0.077], [0.3, 0, 0.061, 0.061]], look.shorts);
    s.loft(0, [[0.29, 0, 0.0635, 0.0635], [0.305, 0, 0.0625, 0.0625]], look.hem);
    s.loft(0, [[0.28, 0, 0.058, 0.058], [0.4, 0, 0.049, 0.049], [0.46, 0.003, 0.047, 0.048], [0.495, 0, 0.03, 0.032]], look.skin);
  });
}

function shinGeometry(look: Look): BufferGeometry {
  return single((s) => {
    // The calf bulges backwards.
    s.loft(0, [[-0.03, 0, 0.03, 0.03], [0, 0, 0.043, 0.044], [0.12, -0.012, 0.048, 0.052], [0.29, -0.003, 0.034, 0.035]], look.skin);
    s.loft(0, [[0.262, -0.004, 0.0405, 0.0415], [0.29, -0.003, 0.038, 0.039], [0.46, 0, 0.031, 0.032]], look.white);
  });
}

/** Around the ankle joint, toes towards −z. */
function shoeGeometry(look: Look): BufferGeometry {
  return single((s) => {
    s.loft(0, [[-0.035, 0.06, 0.02, 0.03], [-0.02, 0.045, 0.033, 0.045], [-0.018, 0, 0.037, 0.047], [-0.038, -0.06, 0.038, 0.03], [-0.05, -0.125, 0.042, 0.02], [-0.054, -0.17, 0.026, 0.012]], look.white);
    s.loft(0, [[-0.073, 0.058, 0.024, 0.007], [-0.073, -0.05, 0.035, 0.007], [-0.073, -0.125, 0.04, 0.007], [-0.068, -0.172, 0.024, 0.006]], look.sole, 6);
    for (const [y, z] of [[-0.012, -0.045], [-0.027, -0.08]] as const) s.add(new BoxGeometry(0.072, 0.006, 0.014), look.sole, v(0, y, z), new Euler(-0.4, 0, 0));
  });
}
