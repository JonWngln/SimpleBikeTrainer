import {
  bleConfig,
  bleConnectTimeoutMs,
  buttonMapping,
  defaultDrivetrainId,
  defaultFtpW,
  defaultHeightCm,
  drivetrainPresets,
  energyConfig,
  engineConfig,
  exploreConfig,
  worldConfig,
  mapConfig,
  recorderConfig,
  workoutConfig,
  stravaConfig,
  stravaReadBudgetConfig,
  segmentSyncConfig,
  segmentMatchConfig,
  segmentTrackerConfig,
  physicsConfig,
  routeConfig,
  simHeartRateConfig,
  riderSettingsLimits,
  simTrainerConfig,
  trainerControlConfig,
  virtualShiftingConfig,
  wattLockConfig,
  zwiftClickConfig,
  manualShiftingConfig,
} from '../config';
import { PacketLog } from '../core/ble/packetLog';
import { webBluetoothConnector, type DeviceMemory } from '../core/ble/webBluetooth';
import { ControllerInput } from '../core/control/controllerInput';
import { FreeRideModes } from '../core/control/freeRideMode';
import { TrainerControl } from '../core/control/trainerControl';
import { VirtualShifting } from '../core/control/virtualShifting';
import { WattLock } from '../core/control/wattLock';
import { BleHeartRate } from '../core/devices/ble/bleHeartRate';
import { FtmsTrainer } from '../core/devices/ble/ftmsTrainer';
import { ZwiftClick } from '../core/devices/ble/zwiftClick';
import { SimController } from '../core/devices/sim/simController';
import { SimHeartRate } from '../core/devices/sim/simHeartRate';
import { SimTrainer } from '../core/devices/sim/simTrainer';
import type { Controller, Device, HeartRateMonitor, Trainer } from '../core/devices/types';
import { RideEngine } from '../core/engine/rideEngine';
import { buildDrivetrain, type Drivetrain } from '../core/physics/drivetrain';
import { LapTracker } from '../core/recording/lapTracker';
import { EnergyTracker } from '../core/physiology/energy';
import { RideRecorder } from '../core/recording/recorder';
import { RideHistory } from '../core/recording/rideHistory';
import { StravaAccount } from '../core/strava/stravaAccount';
import { StravaReadBudget } from '../core/strava/readBudget';
import { SegmentSync } from '../core/strava/segmentSync';
import { SegmentsOnRoute } from '../core/strava/segmentsOnRoute';
import { SegmentTracker } from '../core/strava/segmentTracker';
import { StravaRoutes } from '../core/strava/stravaRoutes';
import { StravaUploader } from '../core/strava/stravaUploader';
import { exportRideFit } from './rideExport';
import { autoUpload, handleStravaRedirect, nearRoutePriority, saveSegmentEfforts } from './strava';
import { riderCdaM2, RoadSpeedModel } from '../core/physics/speedModel';
import { RouteLibrary } from '../core/route/routeLibrary';
import { Onboarding, sharedMetaPersistence } from '../core/onboarding/onboarding';
import type { AppFlags } from './flags';
import { RiderSettingsStore } from '../core/settings/riderSettings';
import { SbtDatabase } from '../core/storage/db';
import type { SharedDatabase } from '../core/storage/sharedDb';
import type { UserRegistry } from '../core/users/userRegistry';
import { RealClock } from '../core/time/clock';
import { builtInRoutes } from './builtInRoutes';
import { DeviceSlot, type DeviceSource } from './deviceSlot';
import { rideActionHandler } from './rideActions';
import { WorkoutLibrary } from '../core/workout/workoutLibrary';
import { WorkoutPlayer } from '../core/workout/workoutPlayer';
import { builtInWorkouts } from './builtInWorkouts';
import { bindWorkoutToRide } from './workoutRide';
import { ViewState } from './viewState';
import { createExplore } from './explore';
import { mapTileLoader } from './mapTiles';

/**
 * Composition root: wires devices, storage and engine together for the active user (SPEC §2.1).
 * Framework-free. Switching users reloads the page, so a session never changes its user.
 */
export function createSession(shared: SharedDatabase, users: UserRegistry, flags: AppFlags) {
  const clock = new RealClock();
  const user = users.active;
  const db = new SbtDatabase(user.dbName);
  const routes = new RouteLibrary(shared, { id: user.id, db }, routeConfig);
  const packetLog = new PacketLog();
  const connector = webBluetoothConnector({ log: packetLog, memory: deviceMemory(db), connectTimeoutMs: bleConnectTimeoutMs });

  // Built eagerly so a broken preset in drivetrains.json fails at startup.
  const drivetrains = new Map<string, Drivetrain>(drivetrainPresets.map((preset) => [preset.id, buildDrivetrain(preset)]));
  const settings = new RiderSettingsStore(
    db,
    {
      riderMassKg: physicsConfig.riderMassKg,
      bikeMassKg: physicsConfig.bikeMassKg,
      heightCm: defaultHeightCm,
      ftpW: defaultFtpW,
      drivetrainId: defaultDrivetrainId,
      shiftingMode: 'virtual',
      manualDifficultyPct: manualShiftingConfig.defaultDifficultyPct,
      autoPause: engineConfig.autoPause.defaultEnabled,
      profileView: 'ahead',
    },
    riderSettingsLimits,
    [...drivetrains.keys()],
  );
  const massKg = () => settings.totalMassKg;
  const cdaM2 = () => riderCdaM2(settings.getSnapshot().heightCm, physicsConfig);
  const drivetrainFor = (id: string) => {
    const drivetrain = drivetrains.get(id);
    if (!drivetrain) throw new Error(`Unknown drivetrain "${id}"`);
    return drivetrain;
  };

  const engine = new RideEngine({
    clock,
    config: engineConfig,
    speedModel: new RoadSpeedModel(physicsConfig, massKg, cdaM2),
    autoPause: () => settings.getSnapshot().autoPause,
  });
  const wattLock = new WattLock(wattLockConfig, () => engine.getSnapshot().powerAvgW);
  const shifting = new VirtualShifting(virtualShiftingConfig, physicsConfig, drivetrainFor(settings.getSnapshot().drivetrainId));
  settings.subscribe(() => shifting.setDrivetrain(drivetrainFor(settings.getSnapshot().drivetrainId)));
  void settings.load().catch((error: unknown) => console.warn('Failed to load rider settings', error));
  const workouts = new WorkoutLibrary(db);
  void workouts.seedBuiltIn(builtInWorkouts).catch((error: unknown) => console.warn('Failed to add sample workouts', error));
  const workout = new WorkoutPlayer(engine, workoutConfig, () => settings.getSnapshot().ftpW);
  const trainerControl = new TrainerControl({
    clock,
    config: trainerControlConfig,
    ride: engine,
    wattLock,
    shifting,
    massKg,
    cdaM2,
    workout,
    manual: {
      config: manualShiftingConfig,
      settings,
      road: () => ({ crr: physicsConfig.crr, cdaM2: cdaM2(), airDensityKgM3: physicsConfig.airDensityKgM3 }),
    },
  });
  const freeRide = new FreeRideModes(wattLock, {
    subscribe: settings.subscribe,
    get: () => settings.getSnapshot().shiftingMode,
    set: (shiftingMode) => void settings.update({ shiftingMode }).catch((error: unknown) => console.warn('Failed to save shifting mode', error)),
  });
  // Watt lock hand-over, laps around a mid-ride workout, manual shifting after it (SPEC §3.2, §8).
  bindWorkoutToRide({ workout, engine, wattLock, freeRide });

  // Simulated devices are a debug tool (SPEC §2.3); without debug every slot is Bluetooth.
  const initialSource: DeviceSource = flags.debug ? 'sim' : 'bluetooth';
  const trainerSlot = new DeviceSlot<Trainer>(
    {
      sim: () => new SimTrainer(clock, simTrainerConfig),
      bluetooth: () => new FtmsTrainer(connector, clock, bleConfig),
    },
    initialSource,
  );
  const heartRateSlot = new DeviceSlot<HeartRateMonitor>(
    {
      // The simulated strap follows whatever power the engine sees (sim or real trainer).
      sim: () => new SimHeartRate(clock, simHeartRateConfig, () => engine.getSnapshot().powerW),
      bluetooth: () => new BleHeartRate(connector, clock, bleConfig.reconnect),
    },
    initialSource,
  );
  const controllerSlot = new DeviceSlot<Controller>(
    {
      sim: () => new SimController(clock),
      bluetooth: () => new ZwiftClick(connector, clock, zwiftClickConfig),
    },
    initialSource,
  );
  const view = new ViewState({ headingUp: mapConfig.headingUpByDefault, threeD: mapConfig.threeDByDefault, world: false });
  const fetchFn = (input: string, init?: RequestInit) => fetch(input, init);
  const loadMapTile = mapTileLoader(shared, fetchFn, clock, worldConfig.mapTiles);
  const explore = createExplore(shared, db, fetchFn, clock, exploreConfig, routeConfig);
  const input = new ControllerInput(
    clock,
    buttonMapping,
    () => {
      if (workout.ergActive) return 'workout';
      const mode = freeRide.getSnapshot();
      return mode === 'virtual' ? 'shifting' : mode;
    },
    rideActionHandler({ engine, wattLock, shifting, freeRide, view, workout, junction: explore.rides }),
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

  const slots = { trainer: trainerSlot, heartRate: heartRateSlot, controller: controllerSlot };
  void rememberDeviceSources(db, slots, flags.debug).catch((error: unknown) => console.warn('Failed to load device sources', error));
  /** Frees the Bluetooth devices, e.g. before a reload, so the next page can connect at once. */
  const releaseDevices = () => {
    for (const slot of Object.values(slots)) void slot.device.disconnect();
  };

  const history = new RideHistory(db);
  const recorder = new RideRecorder(engine, clock, history, recorderConfig, async () =>
    engine.getWorld() ? { id: null, name: 'Explore' } : { id: await routes.getSelectedId(), name: engine.getRoute()?.name ?? null },
  );
  void recorder.init();

  const strava = new StravaAccount(db, fetchFn, clock, stravaConfig);
  const stravaBudget = new StravaReadBudget(db, clock, stravaReadBudgetConfig);
  const stravaRoutes = new StravaRoutes(strava, routes, stravaBudget.fetchFor('foreground', fetchFn), clock, stravaConfig);
  const isRiding = () => ['riding', 'paused'].includes(engine.getSnapshot().status);
  const segmentSync = new SegmentSync(db, strava, stravaBudget, fetchFn, clock, segmentSyncConfig, isRiding, nearRoutePriority(() => engine.getRoute()));
  const segmentsOnRoute = new SegmentsOnRoute(segmentSync, engine, segmentMatchConfig);
  segmentsOnRoute.start();
  const segmentTracker = new SegmentTracker(engine, segmentsOnRoute, clock, segmentTrackerConfig);
  segmentTracker.start();
  const laps = new LapTracker(engine);
  laps.start();
  const energy = new EnergyTracker(engine, energyConfig, () => settings.getSnapshot().ftpW);
  energy.start();
  const stravaUploader = new StravaUploader(strava, history, (id) => exportRideFit(history, id), fetchFn, clock, stravaConfig);
  void strava
    .load()
    .then(() => handleStravaRedirect(strava))
    .then(() => stravaUploader.resumePending())
    .then(() => stravaBudget.load())
    .then(() => segmentSync.load())
    .catch((error: unknown) => console.warn('Strava setup failed', error));
  autoUpload(recorder, history, strava, stravaUploader);
  const onboarding = new Onboarding(sharedMetaPersistence(shared.meta));
  void onboarding.load().catch((error: unknown) => console.warn('Failed to load the tutorial state', error));
  saveSegmentEfforts(recorder, history, segmentTracker);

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
    user,
    users,
    routes,
    builtInRoutes,
    packetLog,
    engine,
    wattLock,
    shifting,
    freeRide,
    trainerControl,
    settings,
    drivetrains: [...drivetrains.values()],
    trainerSlot,
    heartRateSlot,
    controllerSlot,
    view,
    input,
    history,
    recorder,
    strava,
    stravaUploader,
    stravaRoutes,
    segmentSync,
    segmentsOnRoute,
    segmentTracker,
    laps,
    energy,
    workouts,
    workout,
    explore,
    loadMapTile,
    onboarding,
    flags,
    releaseDevices,
  };
}

const SOURCES_KEY = 'deviceSources';

/**
 * Restores each slot's source (simulator / Bluetooth) from the last visit and saves changes.
 * A stored simulator is ignored outside debug mode, where only Bluetooth is offered.
 */
async function rememberDeviceSources(
  db: SbtDatabase,
  slots: Record<string, Pick<DeviceSlot<Device>, 'use' | 'getSnapshot' | 'subscribe'>>,
  allowSim: boolean,
): Promise<void> {
  const stored = (await db.settings.get(SOURCES_KEY))?.value as Partial<Record<string, DeviceSource>> | undefined;
  for (const [role, slot] of Object.entries(slots)) {
    const source = stored?.[role];
    if ((source === 'sim' && allowSim) || source === 'bluetooth') slot.use(source);
  }
  const save = () => {
    const value = Object.fromEntries(Object.entries(slots).map(([role, slot]) => [role, slot.getSnapshot().source]));
    void db.settings.put({ key: SOURCES_KEY, value });
  };
  for (const slot of Object.values(slots)) slot.subscribe(save);
}

/** Device ids chosen in the Bluetooth chooser, per role, in the settings table. */
function deviceMemory(db: SbtDatabase): DeviceMemory {
  const key = (role: string) => `ble:${role}`;
  return {
    async get(role) {
      const value = (await db.settings.get(key(role)))?.value;
      return typeof value === 'string' ? value : null;
    },
    async set(role, deviceId) {
      if (deviceId === null) await db.settings.delete(key(role));
      else await db.settings.put({ key: key(role), value: deviceId });
    },
  };
}

export type Session = ReturnType<typeof createSession>;
