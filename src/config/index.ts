import type { SimHeartRateConfig } from '../core/devices/sim/simHeartRate';
import type { SimTrainerConfig } from '../core/devices/sim/simTrainer';
import type { EngineConfig } from '../core/engine/rideEngine';
import type { PhysicsConfig } from '../core/physics/speedModel';
import type { RouteConfig } from '../core/route/route';
import type { WattLockConfig } from '../core/control/wattLock';
import type { FtmsTrainerConfig } from '../core/devices/ble/ftmsTrainer';
import bleJson from './ble.json';
import engineJson from './engine.json';
import wattLockJson from './wattLock.json';
import mapJson from './map.json';
import physicsJson from './physics.json';
import routeJson from './route.json';
import simJson from './sim.json';

export interface MapConfig {
  tileUrl: string;
  tileSize: number;
  maxZoom: number;
  attribution: string;
  followZoom: number;
  followPitchDeg: number;
  cameraEaseMs: number;
  headingUpByDefault: boolean;
}

// Typed views of the JSON config files. Assigning to the interfaces makes `tsc`
// fail if a JSON file is missing a field or has the wrong type.
export const engineConfig: EngineConfig = engineJson;
export const physicsConfig: PhysicsConfig = physicsJson;
export const simTrainerConfig: SimTrainerConfig = simJson.trainer;
export const simHeartRateConfig: SimHeartRateConfig = simJson.heartRate;
export const routeConfig: RouteConfig = routeJson;
export const bleConfig: FtmsTrainerConfig = bleJson;
export const wattLockConfig: WattLockConfig = wattLockJson;
export const mapConfig: MapConfig = mapJson;
