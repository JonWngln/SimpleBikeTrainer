# SimpleBikeTrainer (SBT)

A lean, free, open-source indoor cycling app that runs in the browser.

- Ride real GPX routes on a map or in a stylised 3D world (experimental), with an elevation profile.
- Free Roam with native virtual shifting, or a watt lock you can toggle anytime.
- Structured `.zwo` workouts in ERG mode, while riding a route.
- Bluetooth FTMS smart trainers (ridden on Elite Direto XR and Elite Avanti), heart-rate straps, Zwift Click v2.
- Export FIT files and upload to Strava; pick your Strava routes when starting a ride. No accounts, no server: everything stays local.

**Status:** all planned milestones are built and ridden on an Elite Direto XR. Known gap: Zwift Click v2 support does not work on real hardware yet. Design and decisions: [`docs/SPEC.md`](docs/SPEC.md).

**Getting it:** open **https://jonwngln.github.io/SimpleBikeTrainer/** in Chrome or Edge. Nothing to install. To get it as an app with its own icon and window, click the install icon at the right of the address bar (or menu → *Install SimpleBikeTrainer*). Updates arrive by themselves the next time you open it. Your rides, routes and settings stay in this browser on this computer; clearing the browser's site data deletes them.

**Requirements:** Chrome or Edge on desktop (Web Bluetooth).

**Hosting:** every push to `main` is tested, built and deployed to GitHub Pages by `.github/workflows/pages.yml` (repo settings → Pages → Source: *GitHub Actions*).

## Run locally with Docker

The production app can also run on your own computer without GitHub Pages. Install and start [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine), and use Chrome or Edge on the same computer. Git and an internet connection are needed to obtain the source and build the image; no Node.js installation is needed on the host.

```bash
git clone https://github.com/JonWngln/SimpleBikeTrainer.git
cd SimpleBikeTrainer
docker build -t simplebiketrainer:local .
docker run -d --name simplebiketrainer-local -p 127.0.0.1:8080:8080 simplebiketrainer:local
```

Open **http://localhost:8080/** in Chrome or Edge. The port is bound only to this computer. Keep this exact address and port: browser storage and Bluetooth permissions are tied to the origin, so `127.0.0.1`, another port and the hosted site each have separate data and device permissions. Existing hosted rides, routes and settings are not automatically copied. The container does not hold your rides: they stay in the browser's IndexedDB and remain when the container is stopped or replaced. Clearing browser data deletes them.

To pair a trainer, open **Trainer** in the top bar, click **Connect**, and select the FTMS trainer in the browser's Bluetooth chooser. `localhost` is a secure context, so HTTPS is not needed for Web Bluetooth. Bluetooth must be enabled on the host; Docker does not need access to the Bluetooth adapter. Heart-rate monitors and controllers connect in the same way. If the trainer is already connected elsewhere, disconnect it there first.

For a real-device check, save a rider setting, reload the page and confirm it is retained; then connect a trainer, start a ride and confirm that power and cadence appear. Physical trainer pairing has not yet been verified for this distribution.

Stop and restart the existing container with:

```bash
docker stop simplebiketrainer-local
docker start simplebiketrainer-local
```

To update, finish the ride and close all tabs running the local app, then pull the desired version and replace the container:

```bash
git pull --ff-only
docker build -t simplebiketrainer:local .
docker stop simplebiketrainer-local
docker rm simplebiketrainer-local
docker run -d --name simplebiketrainer-local -p 127.0.0.1:8080:8080 simplebiketrainer:local
```

Open the same `http://localhost:8080/` address again. If port 8080 is already in use, choose another loopback port consistently; that creates a separate browser origin. Removing the container does not remove browser data.

The app shell is local, but map tiles require OpenStreetMap, the 3D world uses OpenFreeMap and Terrain Tiles, Explore uses Overpass and Terrain Tiles, and Strava features need Strava's services. Their availability and network access are not provided by the container; this is not a fully offline distribution. For Strava, set the API application's **Authorization Callback Domain** to `localhost` and connect it again from the local origin.

Electron and Linux AppImage are separate future options, not part of this distribution. Electron would bundle a browser and require desktop packaging, updates and Bluetooth permission handling; an AppImage would address Linux only, which is not currently a supported runtime. Both need their own compatibility and hardware testing before adoption.

## Development

```bash
npm install
npm run dev        # http://localhost:5173, simulated devices (debug mode)
npm test           # unit tests (Vitest)
npm run typecheck
npm run build
```

To test the production container, start Docker and run `SBT_TEST_DOCKER=1 npm test -- test/localDistribution.test.ts`. This builds a temporary image and starts a loopback-only container for the test.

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
2. Set **Authorization Callback Domain** to `jonwngln.github.io` (or `localhost` if you run the app locally).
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
