// Replaced at build time by `define` in vite.config.ts.
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILD_DATE__: string;

export const buildInfo = {
  /** From package.json; matches the top entry of CHANGELOG.md. */
  version: __APP_VERSION__,
  /** Short git commit hash of the build. */
  commit: __APP_COMMIT__,
  /** ISO time of the build (or of the dev server start). */
  builtAt: __APP_BUILD_DATE__,
} as const;
