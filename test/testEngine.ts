import type { EngineConfig } from '../src/core/engine/rideEngine';

/** Fixed auto-pause tunables for tests, independent of the tunable JSON config. */
export const testAutoPause: EngineConfig['autoPause'] = {
  defaultEnabled: true,
  coastS: 5,
  descentGradePct: -2,
  maxCoastS: 120,
  brakeMps2: 1.5,
  stopSpeedKmh: 2,
};

/** Fixed engine config for tests. */
export const testEngineConfig: EngineConfig = {
  tickMs: 1000,
  powerAverageWindowS: 3,
  dataTimeoutS: 3,
  autoPause: testAutoPause,
};
