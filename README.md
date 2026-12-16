# SimpleBikeTrainer (SBT)

A lean, free, open-source indoor cycling app that runs in the browser.

- Ride real GPX routes on a map with an elevation profile (no 3D world).
- Free Roam with native virtual shifting, or a watt lock you can toggle anytime.
- Structured `.zwo` workouts in ERG mode, while riding a route.
- Bluetooth FTMS smart trainers (tested on Elite Direto XR), heart-rate straps, Zwift Click v2.
- Export FIT files and upload to Strava. No accounts, no server: everything stays local.

**Status:** planning. See [`docs/SPEC.md`](docs/SPEC.md).

**Requirements:** Chrome or Edge on desktop (Web Bluetooth).

## Development

```bash
npm install
npm run dev        # http://localhost:5173, simulated devices
npm test           # unit tests (Vitest)
npm run typecheck
npm run build
```

### Real hardware

Open the app in Chrome or Edge, click the Trainer, Heart rate or Controller circle in the top bar, pick **Bluetooth** and choose the device in the browser's dialog. The dev server on `localhost` counts as a secure context, so Web Bluetooth works without HTTPS. The **BLE log** (profile → Developer) records raw packets; download it to turn real captures into test fixtures (`test/fixtures/`).

The controller is a Zwift Click v2 (right pod: + / B shift or change watts, A watt lock, Y map orientation, Z lap). Keyboard: ↑/↓ = + / B, W = watt lock, Space = pause. The mapping is in `src/config/buttons.json`.

Tunables live in `src/config/*.json` (physics, virtual shifting, drivetrains, buttons, ride engine, simulator, route smoothing, map). Edit and reload to tune the ride feel.

Map tiles come from the [OpenStreetMap](https://www.openstreetmap.org/copyright) tile servers; please respect their [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## Strava upload

SimpleBikeTrainer has no server, so it uploads with **your own Strava API application**:

1. Open [strava.com/settings/api](https://www.strava.com/settings/api) and create an application. Name, website and icon are up to you.
2. Set **Authorization Callback Domain** to the host the app runs on: `localhost` for `npm run dev`, or e.g. `yourname.github.io` when hosted on GitHub Pages.
3. In the app, open the profile (top right) → **Connections** and enter the application's **Client ID** and **Client Secret**. Both are stored only in this browser's IndexedDB.
4. Click **Connect with Strava** (not during a ride: it leaves the page) and allow "upload your activities".

After a ride, use **Strava** next to the ride (after stopping, or in the ride list) to upload it with a name and description of your choice, or turn on **Upload every ride automatically**. Rides arrive on Strava as Virtual Rides.

## License

MIT, see [LICENSE](LICENSE).

FIT files are written with Garmin's [FIT JavaScript SDK](https://www.npmjs.com/package/@garmin/fitsdk), which is not MIT-licensed: it is covered by Garmin's FIT Protocol License (see `node_modules/@garmin/fitsdk/LICENSE.txt`). It is a dependency, not part of this repository's code.
