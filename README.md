# SimpleBikeTrainer (SBT)

A lean, free, open-source indoor cycling app that runs in the browser.

- Ride real GPX routes on a map or in a stylised 3D world (experimental), with an elevation profile.
- Free Roam with native virtual shifting, or a watt lock you can toggle anytime.
- Structured `.zwo` workouts in ERG mode, while riding a route.
- Bluetooth FTMS smart trainers (ridden on Elite Direto XR and Elite Avanti), heart-rate straps, Zwift Click v2.
- Export FIT files and upload to Strava; pick your Strava routes when starting a ride. No accounts, no server: everything stays local.

**Status:** all planned milestones are built and ridden on an Elite Direto XR. Known gap: Zwift Click v2 support does not work on real hardware yet. Design and decisions: [`docs/SPEC.md`](docs/SPEC.md).

**Getting it:** open **https://jonwngln.github.io/SimpleBikeTrainer/** in Chrome or Edge. Nothing to install. To get it as an app with its own icon and window, click the install icon at the right of the address bar (or menu → *Install SimpleBikeTrainer*). Updates arrive by themselves the next time you open it. Your rides, routes and settings stay in this browser on this computer; clearing the browser's site data deletes them.

**Requirements:** Chrome or Edge on desktop (Web Bluetooth). The ride layout also adapts to small portrait and landscape screens; mobile browser and hardware support have not been verified.

**Hosting:** every push to `main` is tested, built and deployed to GitHub Pages by `.github/workflows/pages.yml` (repo settings → Pages → Source: *GitHub Actions*).

## Development

```bash
npm install
npm run dev        # http://localhost:5173, simulated devices (debug mode)
npm test           # unit tests (Vitest)
npx playwright install chromium  # once, for the browser tests
npm run test:ui    # responsive ride layout (Playwright)
npm run typecheck
npm run build
```

### Flags

URL parameters, removed from the address bar after reading:

- `?debug` / `?debug=0`: show or hide the simulated devices. Remembered in this browser; on by default on the dev server, off in the deployed app.
- `?tutorial`: run the first-start tutorial again.

### Real hardware

Open the app in Chrome or Edge, click the Trainer, Heart rate or Controller circle in the top bar, pick **Bluetooth** and choose the device in the browser's dialog. The dev server on `localhost` counts as a secure context, so Web Bluetooth works without HTTPS. The **BLE log** (profile → Developer) records raw packets; download it to turn real captures into test fixtures (`test/fixtures/`).

#### Automatic reconnect

When a device drops out, the app tries to reconnect. Chrome on macOS forgets a disconnected device about 3 minutes after it was last seen in a scan and then refuses to connect, so the retries fail and a **Reconnect** button appears: click it and choose the device again.

To let the app find the device by itself, open `chrome://flags/#enable-experimental-web-platform-features`, enable the flag and restart Chrome. The flag turns on experimental features for every website, not only this one.

The controller is a Zwift Click v2 (right pod: + / B shift or change watts, A watt lock, Y map orientation, Z lap). Keyboard: ↑/↓ = + / B, W = watt lock, Space = pause. The mapping is in `src/config/buttons.json`.

Tunables live in `src/config/*.json` (physics, virtual shifting, drivetrains, buttons, ride engine, simulator, route smoothing, map). Edit and reload to tune the ride feel.

Map tiles come from the [OpenStreetMap](https://www.openstreetmap.org/copyright) tile servers; please respect their [tile usage policy](https://operations.osmfoundation.org/policies/tiles/). The 3D world uses vector tiles from [OpenFreeMap](https://openfreemap.org) (© OpenMapTiles, data from OpenStreetMap) and elevation from [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

## Workouts

Choose a workout in the **Start ride** dialog next to the route, or import your own `.zwo` files there (button or drag & drop). Three self-made samples are included (endurance, sweet spot, VO2max). During the workout the trainer runs in ERG mode at the target; a panel on the left lists the steps. + / B (or ↑/↓) change the intensity in 5 % steps, a long press on Y skips a step. Targets use the FTP from your profile.

## Strava

SimpleBikeTrainer has no server, so it talks to Strava with **your own Strava API application**:

1. Open [strava.com/settings/api](https://www.strava.com/settings/api) and create an application. Name, website and icon are up to you.
2. Set **Authorization Callback Domain** to `jonwngln.github.io` (or `localhost` if you run the app locally with `npm run dev`).
3. In the app, open the profile (top right) → **Connections** and enter the application's **Client ID** and **Client Secret**. Both are stored only in this browser's IndexedDB.
4. Click **Connect with Strava** (not during a ride: it leaves the page) and keep all permissions ticked: "upload your activities" is required, the others let the app read your private routes (and, later, your starred segments).

After a ride, use **Strava** next to the ride (after stopping, or in the ride list) to upload it with a name and description of your choice, or turn on **Upload every ride automatically**. Rides arrive on Strava as Virtual Rides.

**Start ride** also lists your newest Strava routes under **From Strava**. Clicking one downloads it into the route library and selects it; a route edited on Strava since is downloaded again. If you connected before this feature existed, disconnect and connect again so private routes are included.

Under profile → **Connections**, **Update** copies your starred Strava segments (with KOM, PR time and PR power) into the browser. Only new or changed segments are downloaded, and the app stays within Strava's API limits: a large first sync pauses and continues by itself after Strava's 15-minute window.

Synced segments that lie on the selected route are drawn on the map and the elevation profile. While riding, a popup announces the next segment and shows your time against your PR and the KOM; the results are kept with the ride. The times are virtual and only for comparison: Strava doesn't match virtual rides to real segments.

## Several riders

Several people can share one computer. Each rider has their own settings, rides, workouts, devices and Strava connection; built-in and imported GPX routes are shared. Open the profile (your initials, top right) → **Switch user** to add, rename, delete or switch riders. With more than one rider, the app asks **Who's riding?** when it opens in a new tab.

Every rider needs their own Strava API application (see above): Strava lets only an application's owner connect to it.

## License

MIT, see [LICENSE](LICENSE).

FIT files are written with Garmin's [FIT JavaScript SDK](https://www.npmjs.com/package/@garmin/fitsdk), which is not MIT-licensed: it is covered by Garmin's FIT Protocol License (see `node_modules/@garmin/fitsdk/LICENSE.txt`). It is a dependency, not part of this repository's code.
