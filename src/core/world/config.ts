import type { BridgeConfig } from './bridges';
import type { BuildingConfig } from './buildings';
import type { LandscapeConfig } from './landscape';
import type { MotionConfig } from './rideMotion';
import type { RoadLineConfig } from './roadLine';
import type { RoadLookConfig } from './roadMatch';
import type { TreeConfig } from './scatter';
import type { ShapedTerrainConfig } from './shapedTerrain';

/** Colours of the world, as CSS hex values. */
export interface WorldLook {
  sky: {
    horizon: string;
    middle: string;
    top: string;
    /** Number of colour steps from the horizon to straight up. */
    bands: number;
    sun: string;
    sunAzimuthDeg: number;
    /** Height above the horizon and size, as shares of the sky dome's radius. */
    sunHeight: number;
    sunRadius: number;
  };
  /**
   * The light does not come from the drawn sun: from the side it shapes the facets, while a rider
   * heading for the low sun would only see dark sides.
   */
  light: {
    sun: string;
    sunIntensity: number;
    azimuthDeg: number;
    elevationDeg: number;
    fromSky: string;
    fromGround: string;
    ambientIntensity: number;
  };
  ground: {
    /** Ascending; colours blend in between. */
    byElevation: { fromM: number; color: string }[];
    forest: string;
    /** Steeper than this (rise over run) is rock. */
    rockSlope: number;
    rock: string;
    highRock: string;
    highRockFromM: number;
    snow: string;
    snowFromM: number;
    snowMaxSlope: number;
    /** How much the brightness differs from facet to facet (0…1). */
    variation: number;
  };
  water: string;
  buildings: { walls: string[]; roofs: string[]; blocks: string[]; blockRoof: string; church: string; churchRoof: string; window: string };
  trees: { trunk: string; conifer: { bottom: string; middle: string; top: string }; broadleaf: { large: string; small: string } };
  road: { surface: string; edge: string; line: string; post: string; gravel: { surface: string; track: string; stone: string } };
  bridge: { deck: string; rail: string; pier: string };
  rider: {
    jersey: string;
    /** Hem, collar and cuffs of the jersey. */
    trim: string;
    pocket: string;
    shorts: string;
    hem: string;
    /** Helmet, gloves, socks, shoes and bottle. */
    white: string;
    sole: string;
    skin: string;
    glasses: string;
    vents: string;
    frame: string;
    tyre: string;
    rim: string;
    metal: string;
  };
}

/** Tunables of the experimental 3D world (`src/config/world.json`). */
export interface WorldConfig {
  road: RoadLineConfig & RoadLookConfig;
  bridges: BridgeConfig;
  terrain: ShapedTerrainConfig & {
    /** Elevation tile zoom for the ground around the rider and for the horizon. */
    nearZoom: number;
    farZoom: number;
  };
  /** Ground is built in three nested squares around the rider, counted in tiles to each side. */
  patches: {
    tileM: number;
    nearTiles: number;
    midTiles: number;
    farTiles: number;
    /** Mesh spacing of near tiles with and without road, then of the outer squares. */
    roadSpacingM: number;
    nearSpacingM: number;
    midSpacingM: number;
    farSpacingM: number;
    skirtM: number;
    /** Elevation is loaded this far beyond the middle square. */
    loadMarginM: number;
    /** Building may take this long per frame, so riding stays smooth. */
    buildBudgetMs: number;
    /** Wait before trying again when elevation tiles failed to load. */
    retryMs: number;
  };
  landscape: LandscapeConfig & {
    /** Resolution of the picture that draws shorelines over the middle square. */
    waterMaskPx: number;
    /** The ground is built without map data if it takes longer, and again once it is there. */
    waitMs: number;
  };
  buildings: BuildingConfig;
  trees: TreeConfig;
  look: WorldLook;
  motion: MotionConfig;
  camera: {
    fovDeg: number;
    behindM: number;
    aboveM: number;
    lookAheadM: number;
    lookHeightM: number;
    /** Moves the picture up by this share of the height, so the rider clears the shift bar. */
    raisePct: number;
    minClearanceM: number;
    /** Time constants of the camera's smoothing. */
    turnTauS: number;
    heightTauS: number;
    /** The camera never swings faster than this, e.g. when turning around at the end of the route. */
    maxTurnDegS: number;
    nearM: number;
    farM: number;
  };
  rider: { laneOffsetM: number; turnTauS: number; maxLeanDeg: number; wheelRadiusM: number };
  render: { maxPixelRatio: number; fogNearM: number; fogFarM: number; shadowRangeM: number; shadowMapSize: number; postSpacingM: number };
}
