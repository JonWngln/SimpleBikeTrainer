import { engineConfig, physicsConfig, routeConfig, simHeartRateConfig, simTrainerConfig } from '../config';
import { SimController } from '../core/devices/sim/simController';
import { SimHeartRate } from '../core/devices/sim/simHeartRate';
import { SimTrainer } from '../core/devices/sim/simTrainer';
import { RideEngine } from '../core/engine/rideEngine';
import { SteadyStateFlatSpeedModel } from '../core/physics/speedModel';
import { RouteLibrary } from '../core/route/routeLibrary';
import { RealClock } from '../core/time/clock';
import { SbtDatabase } from '../core/storage/db';
import { builtInRoutes } from './builtInRoutes';

/** Composition root: wires devices, storage and engine together. Framework-free. */
export function createSession() {
  const clock = new RealClock();
  const db = new SbtDatabase();
  const routes = new RouteLibrary(db, routeConfig);
  const trainer = new SimTrainer(clock, simTrainerConfig);
  const heartRate = new SimHeartRate(clock, simHeartRateConfig, () => trainer.riderPower);
  const controller = new SimController(clock);
  const engine = new RideEngine({
    clock,
    config: engineConfig,
    speedModel: new SteadyStateFlatSpeedModel(physicsConfig),
    trainer,
    heartRate,
  });
  return { clock, db, routes, builtInRoutes, trainer, heartRate, controller, engine };
}

export type Session = ReturnType<typeof createSession>;
