import type { SimHeartRateConfig } from '../core/devices/sim/simHeartRate';
import type { SimTrainerConfig } from '../core/devices/sim/simTrainer';
import type { EngineConfig } from '../core/engine/rideEngine';
import type { PhysicsConfig } from '../core/physics/speedModel';
import engineJson from './engine.json';
import physicsJson from './physics.json';
import simJson from './sim.json';

// Typed views of the JSON config files. Assigning to the interfaces makes `tsc`
// fail if a JSON file is missing a field or has the wrong type.
export const engineConfig: EngineConfig = engineJson;
export const physicsConfig: PhysicsConfig = physicsJson;
export const simTrainerConfig: SimTrainerConfig = simJson.trainer;
export const simHeartRateConfig: SimHeartRateConfig = simJson.heartRate;
