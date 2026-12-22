import type { SimHeartRateConfig } from '../core/devices/sim/simHeartRate';
import type { SimTrainerConfig } from '../core/devices/sim/simTrainer';
import type { EngineConfig } from '../core/engine/rideEngine';
import type { PhysicsConfig } from '../core/physics/speedModel';
import type { RouteConfig } from '../core/route/route';
import type { WattLockConfig } from '../core/control/wattLock';
import type { FtmsTrainerConfig } from '../core/devices/ble/ftmsTrainer';
import type { ZwiftClickConfig } from '../core/devices/ble/zwiftClick';
import type { TrainerControlConfig } from '../core/control/trainerControl';
import type { VirtualShiftingConfig } from '../core/control/virtualShifting';
import type { ManualShiftingConfig } from '../core/control/manualShifting';
import type { DrivetrainPreset } from '../core/physics/drivetrain';
import type { RiderSettingsLimits } from '../core/settings/riderSettings';
import drivetrainsJson from './drivetrains.json';
import riderJson from './rider.json';
import shiftingJson from './shifting.json';
import { parseButtonMapping } from '../core/control/buttonMapping';
import type { RecorderConfig } from '../core/recording/recorder';
import bleJson from './ble.json';
import recordingJson from './recording.json';
import stravaJson from './strava.json';
import workoutJson from './workout.json';
import type { WorkoutConfig } from '../core/workout/workoutPlayer';
import type { ReadBudgetConfig } from '../core/strava/readBudget';
import type { SegmentMatchConfig } from '../core/strava/segmentMatch';
import type { SegmentSyncConfig } from '../core/strava/segmentSync';
import type { SegmentTrackerConfig } from '../core/strava/segmentTracker';
import type { StravaConfig } from '../core/strava/stravaAccount';
import buttonsJson from './buttons.json';
import engineJson from './engine.json';
import wattLockJson from './wattLock.json';
import mapJson from './map.json';
import physicsJson from './physics.json';
import routeJson from './route.json';
import chartsJson from './charts.json';
import energyJson from './energy.json';
import { validateEnergyConfig, type EnergyConfig } from '../core/physiology/energy';
import type { ProfileWindowConfig } from '../core/route/profileWindow';
import type { PowerChartConfig } from '../core/charts/powerHistory';
import simJson from './sim.json';
import exploreJson from './explore.json';
import worldJson from './world.json';
import type { WorldConfig } from '../core/world/config';
import type { MapTilesConfig } from '../app/mapTiles';
import usersJson from './users.json';
import type { UsersConfig } from '../core/users/userRegistry';
import type { RoadFilterConfig } from '../core/explore/osm';
import type { OverpassConfig } from '../core/explore/overpass';
import type { CellConfig } from '../core/explore/cells';
import type { RoadGraphConfig } from '../core/explore/roadGraph';
import type { TerrainConfig } from '../core/explore/terrain';
import type { StartPickerConfig } from '../core/explore/startPicker';
import type { ExploreRideConfig } from '../core/explore/exploreRide';

export interface MapConfig {
  tileUrl: string;
  tileSize: number;
  maxZoom: number;
  attribution: string;
  followZoom: number;
  followPitchDeg: number;
  cameraEaseMs: number;
  headingUpByDefault: boolean;
  threeDByDefault: boolean;
  /** 3D view: third-person camera above and behind the rider. */
  chase: {
    zoom: number;
    pitchDeg: number;
    maxPitchDeg: number;
    /** Rider marker height above the bottom edge of the map, in % of the map height. */
    riderFromBottomPct: number;
  };
  /** 3D view: terrain mesh and hillshade from Terrarium-encoded elevation tiles. */
  terrain: {
    tileUrl: string;
    tileSize: number;
    maxZoom: number;
    exaggeration: number;
    hillshadeExaggeration: number;
    attribution: string;
  };
}

// Typed views of the JSON config files. Assigning to the interfaces makes `tsc`
// fail if a JSON file is missing a field or has the wrong type.
export const engineConfig: EngineConfig = engineJson;
export const physicsConfig: PhysicsConfig = physicsJson;
export const simTrainerConfig: SimTrainerConfig = simJson.trainer;
export const simHeartRateConfig: SimHeartRateConfig = simJson.heartRate;
export const routeConfig: RouteConfig = routeJson;
export const profileWindowConfig: ProfileWindowConfig = routeJson;
/** Energy estimate (SPEC §4.2); a broken table fails at startup. */
export const energyConfig: EnergyConfig = validateEnergyConfig(energyJson as unknown as EnergyConfig);
export const powerChartConfig: PowerChartConfig = { ...chartsJson, heartRateScaleBpm: chartsJson.heartRateScaleBpm as [number, number] };
export const bleConfig: FtmsTrainerConfig = bleJson;
export const bleConnectTimeoutMs: number = bleJson.connectTimeoutMs;
export const zwiftClickConfig: ZwiftClickConfig = { ...bleJson.zwiftClick, reconnect: bleJson.reconnect };
export const wattLockConfig: WattLockConfig = wattLockJson;
export const mapConfig: MapConfig = mapJson;
/** Experimental 3D world. */
export const worldConfig: WorldConfig & { mapTiles: MapTilesConfig } = worldJson;
export const virtualShiftingConfig: VirtualShiftingConfig = shiftingJson.virtualShifting;
export const manualShiftingConfig = shiftingJson.manualShifting as ManualShiftingConfig;
export const trainerControlConfig: TrainerControlConfig = shiftingJson.trainerControl;
// JSON imports widen string literals, so the preset union is checked by validation at startup instead.
export const drivetrainPresets = drivetrainsJson.presets as DrivetrainPreset[];
export const defaultDrivetrainId: string = drivetrainsJson.defaultId;
export const defaultFtpW: number = riderJson.ftpW;
export const defaultHeightCm: number = riderJson.heightCm;
export const riderSettingsLimits: RiderSettingsLimits = {
  ...(riderJson.limits as Omit<RiderSettingsLimits, 'manualDifficultyPct'>),
  manualDifficultyPct: manualShiftingConfig.difficultyLimitsPct,
};
export const buttonMapping = parseButtonMapping(buttonsJson);
export const usersConfig: UsersConfig = usersJson;
export const recorderConfig: RecorderConfig = recordingJson;
export const stravaConfig: StravaConfig = stravaJson;
export const stravaReadBudgetConfig: ReadBudgetConfig = stravaJson.readBudget;
export const segmentSyncConfig: SegmentSyncConfig = stravaJson.segments;
export const segmentMatchConfig: SegmentMatchConfig = stravaJson.segments;
export const segmentTrackerConfig: SegmentTrackerConfig = stravaJson.segments;
export const workoutConfig: WorkoutConfig = workoutJson;

export interface ExploreConfig {
  overpass: OverpassConfig;
  roads: RoadFilterConfig;
  cells: CellConfig;
  graph: RoadGraphConfig;
  terrain: TerrainConfig & { attribution: string };
  start: StartPickerConfig;
  /** Junction and ride tunables; `junctionMergeM` comes from `graph`, `headingLookaheadM` from route.json. */
  riding: Omit<ExploreRideConfig, 'junctionMergeM' | 'headingLookaheadM'> & {
    /** The junction overlay appears this far before a junction at the latest… */
    junctionPromptMinM: number;
    /** …or this many seconds before it at the current speed, whichever is farther. */
    junctionPromptS: number;
  };
}
export const exploreConfig: ExploreConfig = exploreJson;
