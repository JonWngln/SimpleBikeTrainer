import {
  bleConfig,
  buttonMapping,
  defaultDrivetrainId,
  defaultFtpW,
  drivetrainPresets,
  engineConfig,
  mapConfig,
  physicsConfig,
  routeConfig,
  simHeartRateConfig,
  riderSettingsLimits,
  simTrainerConfig,
  trainerControlConfig,
  virtualShiftingConfig,
  wattLockConfig,
  zwiftClickConfig,
} from '../config';
import { PacketLog } from '../core/ble/packetLog';
import { webBluetoothConnector } from '../core/ble/webBluetooth';
import { ControllerInput } from '../core/control/controllerInput';
import { TrainerControl } from '../core/control/trainerControl';
import { VirtualShifting } from '../core/control/virtualShifting';
import { WattLock } from '../core/control/wattLock';
import { BleHeartRate } from '../core/devices/ble/bleHeartRate';
import { FtmsTrainer } from '../core/devices/ble/ftmsTrainer';
import { ZwiftClick } from '../core/devices/ble/zwiftClick';
import { SimController } from '../core/devices/sim/simController';
import { SimHeartRate } from '../core/devices/sim/simHeartRate';
import { SimTrainer } from '../core/devices/sim/simTrainer';
import type { Controller, HeartRateMonitor, Trainer } from '../core/devices/types';
import { RideEngine } from '../core/engine/rideEngine';
import { buildDrivetrain, type Drivetrain } from '../core/physics/drivetrain';
import { RoadSpeedModel } from '../core/physics/speedModel';
import { RouteLibrary } from '../core/route/routeLibrary';
import { RiderSettingsStore } from '../core/settings/riderSettings';
import { SbtDatabase } from '../core/storage/db';
import { RealClock } from '../core/time/clock';
import { builtInRoutes } from './builtInRoutes';
import { DeviceSlot } from './deviceSlot';
import { rideActionHandler } from './rideActions';
import { ViewState } from './viewState';

/** Composition root: wires devices, storage and engine together. Framework-free. */
export function createSession() {
  const clock = new RealClock();
  const db = new SbtDatabase();
  const routes = new RouteLibrary(db, routeConfig);
  const packetLog = new PacketLog();
  const connector = webBluetoothConnector(packetLog);

  // Built eagerly so a broken preset in drivetrains.json fails at startup.
  const drivetrains = new Map<string, Drivetrain>(drivetrainPresets.map((preset) => [preset.id, buildDrivetrain(preset)]));
  const settings = new RiderSettingsStore(
    db,
    {
      riderMassKg: physicsConfig.riderMassKg,
      bikeMassKg: physicsConfig.bikeMassKg,
      ftpW: defaultFtpW,
      drivetrainId: defaultDrivetrainId,
    },
    riderSettingsLimits,
    [...drivetrains.keys()],
  );
  const massKg = () => settings.totalMassKg;
  const drivetrainFor = (id: string) => {
    const drivetrain = drivetrains.get(id);
    if (!drivetrain) throw new Error(`Unknown drivetrain "${id}"`);
    return drivetrain;
  };

  const engine = new RideEngine({
    clock,
    config: engineConfig,
    speedModel: new RoadSpeedModel(physicsConfig, massKg),
  });
  const wattLock = new WattLock(wattLockConfig, () => engine.getSnapshot().powerAvgW);
  const shifting = new VirtualShifting(virtualShiftingConfig, physicsConfig, drivetrainFor(settings.getSnapshot().drivetrainId));
  settings.subscribe(() => shifting.setDrivetrain(drivetrainFor(settings.getSnapshot().drivetrainId)));
  void settings.load().catch((error: unknown) => console.warn('Failed to load rider settings', error));
  const trainerControl = new TrainerControl({
    clock,
    config: trainerControlConfig,
    ride: engine,
    wattLock,
    shifting,
    massKg,
  });

  const trainerSlot = new DeviceSlot<Trainer>({
    sim: () => new SimTrainer(clock, simTrainerConfig),
    bluetooth: () => new FtmsTrainer(connector, clock, bleConfig),
  });
  const heartRateSlot = new DeviceSlot<HeartRateMonitor>({
    // The simulated strap follows whatever power the engine sees (sim or real trainer).
    sim: () => new SimHeartRate(clock, simHeartRateConfig, () => engine.getSnapshot().powerW),
    bluetooth: () => new BleHeartRate(connector, clock, bleConfig.reconnect),
  });
  const controllerSlot = new DeviceSlot<Controller>({
    sim: () => new SimController(clock),
    bluetooth: () => new ZwiftClick(connector, clock, zwiftClickConfig),
  });
  const view = new ViewState({ headingUp: mapConfig.headingUpByDefault });
  const input = new ControllerInput(
    clock,
    buttonMapping,
    () => (wattLock.getSnapshot().enabled ? 'wattLock' : 'shifting'),
    rideActionHandler({ engine, wattLock, shifting, view }),
  );
  input.attach(controllerSlot.device);
  controllerSlot.subscribe(() => input.attach(controllerSlot.device));

  const attachTrainer = () => {
    engine.setTrainer(trainerSlot.device);
    trainerControl.setTrainer(trainerSlot.device);
  };
  attachTrainer();
  trainerSlot.subscribe(attachTrainer);
  engine.setHeartRate(heartRateSlot.device);
  heartRateSlot.subscribe(() => engine.setHeartRate(heartRateSlot.device));

  // Ending a ride releases the trainer.
  let lastStatus = engine.getSnapshot().status;
  engine.subscribe(() => {
    const { status } = engine.getSnapshot();
    if (status === 'finished' && lastStatus !== 'finished') wattLock.disable();
    lastStatus = status;
  });

  return {
    clock,
    db,
    routes,
    builtInRoutes,
    packetLog,
    engine,
    wattLock,
    shifting,
    trainerControl,
    settings,
    drivetrains: [...drivetrains.values()],
    trainerSlot,
    heartRateSlot,
    controllerSlot,
    view,
    input,
  };
}

export type Session = ReturnType<typeof createSession>;
