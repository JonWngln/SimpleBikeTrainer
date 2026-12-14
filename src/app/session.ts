import { engineConfig, physicsConfig, simHeartRateConfig, simTrainerConfig } from '../config';
import { SimController } from '../core/devices/sim/simController';
import { SimHeartRate } from '../core/devices/sim/simHeartRate';
import { SimTrainer } from '../core/devices/sim/simTrainer';
import { RideEngine } from '../core/engine/rideEngine';
import { SteadyStateFlatSpeedModel } from '../core/physics/speedModel';
import { RealClock } from '../core/time/clock';

/** Composition root: wires devices and engine together. Framework-free. */
export function createSession() {
  const clock = new RealClock();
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
  return { clock, trainer, heartRate, controller, engine };
}

export type Session = ReturnType<typeof createSession>;
