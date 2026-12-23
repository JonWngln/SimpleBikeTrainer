import { Color, DirectionalLight, Fog, HemisphereLight, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { RideSnapshot } from '../../core/engine/rideEngine';
import type { TerrainTileLoader } from '../../core/explore/terrain';
import type { Route } from '../../core/route/route';
import type { WorldConfig } from '../../core/world/config';
import type { MapTileLoader } from '../../core/world/landscape';
import { RideMotion } from '../../core/world/rideMotion';
import { RoadLine } from '../../core/world/roadLine';
import { skyDome } from './assets';
import { RiderModel } from './riderModel';
import { WorldGround } from './worldGround';

export interface WorldCallbacks {
  onReady: () => void;
  /** The world can't be shown (no WebGL, no elevation data): go back to the map. */
  onFail: (error: unknown) => void;
}

export interface WorldStats {
  fps: number;
  /** Longest time between two frames in the last second. */
  worstFrameMs: number;
  triangles: number;
  drawCalls: number;
}

const GRAVITY = 9.81;

/**
 * The experimental 3D world: draws the ride, never influences it. It reads engine snapshots and
 * runs its own frame loop, so ride logic and Bluetooth don't depend on it.
 */
export class WorldRenderer {
  stats: WorldStats = { fps: 0, worstFrameMs: 0, triangles: 0, drawCalls: 0 };

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly sky: ReturnType<typeof skyDome>;
  private readonly sun: DirectionalLight;
  /** Towards the light. */
  private readonly sunDirection: Vector3;
  private readonly rider: RiderModel;
  private readonly road: RoadLine;
  private readonly motion: RideMotion;
  private readonly ground: WorldGround;
  private readonly resize: ResizeObserver;

  private frame = 0;
  private lastFrameAt = 0;
  private cadenceRpm = 0;
  private announced = false;
  private failed = false;
  private placed = false;
  /** Smoothed values. */
  private riderYaw = 0;
  private cameraYaw = 0;
  private cameraY = 0;
  private lookY = 0;
  private lean = 0;
  private laneX = 0;
  private laneZ = 0;
  private counting = { since: 0, frames: 0, worst: 0 };

  constructor(
    private readonly container: HTMLElement,
    route: Route,
    loader: TerrainTileLoader,
    loadMapTile: MapTileLoader,
    private readonly config: WorldConfig,
    private readonly callbacks: WorldCallbacks,
  ) {
    const { camera, render, look } = config;
    this.sky = skyDome(look.sky);
    this.sun = new DirectionalLight(look.light.sun, look.light.sunIntensity);
    const azimuth = (look.light.azimuthDeg * Math.PI) / 180;
    const elevation = (look.light.elevationDeg * Math.PI) / 180;
    this.sunDirection = new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
    this.road = new RoadLine(route, config.road);
    this.motion = new RideMotion(this.road, config.motion);
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, render.maxPixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(camera.fovDeg, 1, camera.nearM, camera.farM);
    this.scene.fog = new Fog(new Color(look.sky.horizon), render.fogNearM, render.fogFarM);
    this.scene.add(this.sky, new HemisphereLight(look.light.fromSky, look.light.fromGround, look.light.ambientIntensity), this.sun, this.sun.target);
    const r = render.shadowRangeM;
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 6 * r });
    this.sun.shadow.mapSize.set(render.shadowMapSize, render.shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.sun.castShadow = true;

    this.rider = new RiderModel(config.rider.wheelRadiusM, look.rider);
    this.scene.add(this.rider.group);
    this.ground = new WorldGround(this.road, loader, loadMapTile, config, this.renderer.capabilities.getMaxAnisotropy());
    this.scene.add(this.ground.group);

    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(container);
    this.fit();
    this.frame = requestAnimationFrame(this.draw);
  }

  /** Call on every engine update. */
  update(ride: RideSnapshot): void {
    if (ride.route) this.motion.push(performance.now(), ride.route.distanceM, ride.route.direction);
    this.cadenceRpm = ride.status === 'riding' && !ride.autoPaused ? ride.cadenceRpm : 0;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.ground.dispose();
    this.rider.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sun.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.dispose();
    // Browsers allow only a few live contexts; free this one now, not at garbage collection.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private readonly onContextLost = () => this.fail(new Error('The browser dropped the 3D graphics context'));

  private fail(error: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.callbacks.onFail(error);
  }

  private fit(): void {
    const { clientWidth, clientHeight } = this.container;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.renderer.setSize(clientWidth, clientHeight);
    this.camera.aspect = clientWidth / clientHeight;
    // Also updates the projection.
    this.camera.setViewOffset(clientWidth, clientHeight, 0, (this.config.camera.raisePct / 100) * clientHeight, clientWidth, clientHeight);
  }

  private readonly draw = (now: number) => {
    if (this.failed) return;
    this.frame = requestAnimationFrame(this.draw);
    const gapMs = now - this.lastFrameAt;
    const dtS = Math.min(0.1, Math.max(0, gapMs / 1000));
    this.lastFrameAt = now;
    this.place(dtS);
    if (!this.ground.ready) return;
    if (!this.announced) {
      this.announced = true;
      this.callbacks.onReady();
    }
    this.renderer.render(this.scene, this.camera);
    this.count(now, gapMs);
  };

  private place(dtS: number): void {
    const shown = this.motion.sample(performance.now());
    if (!shown) return;
    const { camera: cam, rider: rid } = this.config;
    const { road } = this;
    const sign = shown.direction === 'forward' ? 1 : -1;
    const d = shown.distanceM;
    const here = road.at(d);
    const ahead = road.at(d + sign * cam.lookAheadM);
    const forward = { x: here.tx * sign, z: here.tz * sign };
    void this.ground.follow(here.x, here.z).catch((error: unknown) => this.fail(error));

    // Towards which way the road goes over the next meters, not just right here.
    const viewYaw = yawOf(forward.x + ahead.tx * sign, forward.z + ahead.tz * sign);
    const snap = !this.placed;
    this.placed = true;
    const ease = (tauS: number) => (snap ? 1 : 1 - Math.exp(-dtS / tauS));

    this.riderYaw = easeAngle(this.riderYaw, yawOf(forward.x, forward.z), ease(rid.turnTauS));
    this.cameraYaw = easeAngle(this.cameraYaw, viewYaw, ease(cam.turnTauS), snap ? Infinity : ((cam.maxTurnDegS * Math.PI) / 180) * dtS);
    // Keep to the right-hand lane, closer to the middle of a narrow road.
    const offsetM = (rid.laneOffsetM * this.ground.roadWidthAt(d)) / this.config.road.widthM.main;
    const lane = ease(cam.turnTauS);
    this.laneX += (-forward.z * offsetM - this.laneX) * lane;
    this.laneZ += (forward.x * offsetM - this.laneZ) * lane;
    const x = here.x + this.laneX;
    const z = here.z + this.laneZ;

    // Lean into the bend as far as speed and curvature ask for.
    const next = road.at(d + sign * 5);
    const curvature = (forward.z * next.tx * sign - forward.x * next.tz * sign) / 5;
    const maxLean = (rid.maxLeanDeg * Math.PI) / 180;
    const lean = Math.max(-maxLean, Math.min(maxLean, Math.atan((shown.speedMps ** 2 * curvature) / GRAVITY)));
    this.lean += (lean - this.lean) * ease(0.4);
    const rise = road.at(d + sign).y - road.at(d - sign).y;
    this.rider.group.position.set(x, here.y, z);
    this.rider.group.rotation.set(Math.atan2(rise, 2), this.riderYaw, this.lean);
    this.rider.animate(dtS, shown.speedMps, this.cadenceRpm);

    const viewX = -Math.sin(this.cameraYaw);
    const viewZ = -Math.cos(this.cameraYaw);
    const camX = x - viewX * cam.behindM;
    const camZ = z - viewZ * cam.behindM;
    const floor = this.ground.heightAt(camX, camZ);
    const wantedY = Math.max(here.y + cam.aboveM, floor === null ? -Infinity : floor + cam.minClearanceM);
    this.cameraY += (wantedY - this.cameraY) * ease(cam.heightTauS);
    this.lookY += (ahead.y + cam.lookHeightM - this.lookY) * ease(cam.heightTauS);
    this.camera.position.set(camX, this.cameraY, camZ);
    this.camera.lookAt(x + viewX * cam.lookAheadM, this.lookY, z + viewZ * cam.lookAheadM);
    this.sky.position.copy(this.camera.position);
    this.placeSun(x + viewX * 40, here.y, z + viewZ * 40);
  }

  /** Moves the shadow area with the rider in whole shadow pixels, so shadow edges don't crawl. */
  private placeSun(x: number, y: number, z: number): void {
    const { shadowRangeM: r, shadowMapSize } = this.config.render;
    const pixel = (2 * r) / shadowMapSize;
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), this.sunDirection).normalize();
    const up = new Vector3().crossVectors(this.sunDirection, right);
    const p = new Vector3(x, y, z);
    const a = p.dot(right);
    const b = p.dot(up);
    p.addScaledVector(right, Math.round(a / pixel) * pixel - a).addScaledVector(up, Math.round(b / pixel) * pixel - b);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(this.sunDirection, 3 * r);
  }

  private count(now: number, gapMs: number): void {
    const c = this.counting;
    c.frames++;
    c.worst = Math.max(c.worst, gapMs);
    if (now - c.since < 1000) return;
    const { triangles, calls } = this.renderer.info.render;
    this.stats = { fps: (c.frames * 1000) / (now - c.since), worstFrameMs: c.worst, triangles, drawCalls: calls };
    this.counting = { since: now, frames: 0, worst: 0 };
  }
}

/** Rotation about y that turns −z towards (x, z). */
function yawOf(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

function easeAngle(from: number, to: number, share: number, maxStep = Infinity): number {
  const difference = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + Math.max(-maxStep, Math.min(maxStep, difference * share));
}
