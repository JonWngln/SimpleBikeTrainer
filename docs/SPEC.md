# SimpleBikeTrainer (SBT) — Specification

Status: agreed design, 2026-12-14. Changes to this spec are made deliberately, not silently.

## 1. Goal

A lean, free alternative to Zwift for indoor cycling. Built primarily for the author's own use, published as open source (MIT) on GitHub.

Core idea: the rider sees a **map view** of a real GPX route with their current position and an elevation profile, or optionally a stylised 3D world of it (§4). On top of that: structured workouts (ERG) and native virtual shifting.

### Non-goals (v1)

- Multiplayer, online accounts, any backend server (local household users are in scope, see §2.1)
- ANT+ (USB stick)
- Separate power meter / power match
- FTP test wizard, training plans
- Offline map tiles
- Safari, Firefox, iOS, Linux
- Workout editor
- Tacx Neo 2T support (dropped 2026-12-16). It would need Tacx FE-C over BLE, since Garmin's protocol matrix lists no FTMS control for it. Revisit later; check first with nRF Connect whether newer firmware exposes FTMS, which would make it work with the existing driver.
- Shifting with the bike's own levers (SRAM AXS, Shimano Di2). AXS is encrypted and would need a proprietary pairing with the derailleur; Di2 via D-Fly channels would be feasible but the author rides AXS. Revisit later.

All data stays local in the browser.

## 2. Platform & stack

- Web app, **Chrome / Edge on desktop** (macOS first), using **Web Bluetooth**.
- **Hosted on GitHub Pages** (decided 2026-12-19, replaces the clone-and-run-locally plan of 2026-12-16), so people who are not technical only need a link. A GitHub Actions workflow tests, builds and deploys every push to `main`. Pages serves HTTPS, so Web Bluetooth works. The app is a **PWA**: installable from Chrome / Edge as its own window, and a service worker caches the app's own files so it also opens offline (map tiles, Strava and Overpass still need the network). A new deploy shows on the next open. Data stays in each user's browser; there is still no backend. Development runs locally with `npm run dev`.
- Vite + TypeScript + React for UI.
- **MapLibre GL** with OpenStreetMap raster tiles (chosen over Leaflet because the map must rotate to heading).
- **Dexie** (IndexedDB) for persistence.
- **Vitest** for tests.
- Garmin's official FIT JavaScript SDK for encoding activity files.
- UI, code, docs and commits in **English**.

### Architecture rules

- Ride engine, physics, protocol parsers/drivers and file formats are **plain TypeScript with no React dependency**, unit-testable in Node.
- All hardware sits behind interfaces: `Trainer`, `HeartRateMonitor`, `Controller`.
- A **simulated trainer** (configurable cadence; responds to ERG targets with realistic lag) exists from day one and is the default device during development. Users only see simulated devices in debug mode (§2.3).
- The ride engine ticks at **1 Hz** (recording) with a higher-rate loop for UI/physics interpolation where needed.

### 2.1 Users (decided 2026-12-19, milestone 17)

Several people in one household share the same laptop. Each has a **local user** with a name; there is no login, password or sync.

**What belongs to whom**

| Per user | Shared |
| --- | --- |
| Rider settings (weight, height, bike, FTP, drivetrain, shifting mode, auto-pause) | Route library: built-in and GPX-imported routes |
| Ride history and the in-progress checkpoint | Explore road cells and terrain tiles (pure map caches) |
| Workouts (built-in samples seeded per user) | The user list and the active user |
| Strava connection: API application, tokens, auto-upload, scopes | |
| Strava routes (imported routes owned by that user), starred segments, sync state, read budget | |
| Device selection (source and remembered device per role, e.g. each rider's own HR strap) | |
| Selected route, Explore start point | |

The Strava connection has to be per user anyway: a new Strava API application only admits its owner as athlete (capacity 1), and the rate limit counts per application. The Connections tab says that each rider needs their own API application.

**Storage**

- One IndexedDB database **per user** (`sbt-user-<id>`); every store keeps taking a database, so the per-user code does not change. A shared database `sbt-shared` holds `users` (`id`, `name`, `dbName`, `createdAt`), the active user, the route library and the Explore caches.
- Routes in the shared library carry an optional owner: a Strava route belongs to the user who imported it and is listed and re-imported only for that user. GPX and built-in routes have no owner. Ride records keep pointing to routes by id.
- **Migration** from the single-user database: the existing `sbt` database becomes the first user's database as it is (name "Rider 1", renameable). Its routes are moved to `sbt-shared` with their ids kept (Strava routes owned by that user). The Explore caches start empty in `sbt-shared`; the old tables are dropped.
- Deleting a user deletes their database and their Strava routes.

**UI**

- The profile button in the top bar shows the active user's initials.
- The profile overlay's tab bar ends with **Switch user**. It opens an overlay with one tile per user (initials and name) and a **+** tile that asks for a name and creates a user. Users can be renamed and deleted there (deleting asks for confirmation and says that the rides are lost). Only other users can be deleted, never the active one, so the last user always stays.
- Switching is disabled during a ride. A switch stores the new active user and **reloads the page**, so no state of the previous user survives; devices reconnect from the new user's remembered devices.
- On startup with more than one user, a **Who's riding?** picker comes first (the same tiles), so nobody rides or auto-uploads to Strava as the wrong person. With one user the app starts directly.
- The Strava OAuth redirect returns to the user who started it (active user and `state` are stored before leaving the page), without the picker.

### 2.2 First-start tutorial (decided 2026-12-19, milestone 20)

The first time SBT opens on a computer, a short tutorial runs as an overlay over the app.

**When it runs**

- Only on a fresh install: when the first user is created and there is no single-user database to migrate. Existing installs and users created later with **+** never see it.
- Its progress is stored in the shared database (`meta`, key `onboarding`), so it survives reloads and the Strava OAuth redirect. Finishing or skipping it clears that for good; there is no "show again" in the UI. To try it out, the `?tutorial` flag (§2.3) restarts it.
- A **Skip tutorial** button sits in the bottom-left corner on every step.

**Steps**

1. **Welcome:** a centered card that says what SBT is (smart trainer over Bluetooth, GPX routes and Explore on a map, workouts, virtual shifting, Strava; everything stays in this browser).
2. **About you:** name, weight and height, with the note that they are used to calculate speed (weight on climbs, height for air resistance). Continuing renames the first user (until then "Rider 1") and saves the weight and height in the rider settings. Values are checked against the same limits as the Rider tab.
3. **Strava:** a card that explains what the connection is for (upload rides, Strava routes, segments) and that every rider needs their own Strava API application. **Set up Strava** continues with the guided steps; **Later** jumps to the last step.
4. **Guided Strava setup**, with the rest of the app dimmed, one element highlighted and an arrow with a hint next to it. The step follows what is on screen, so closing the profile or changing the tab leads back to the step that is needed:
   - **Open profile:** "Click here to open your profile" on the avatar in the top bar.
   - **Open Connections:** the Connections tab.
   - **API application:** the Strava form, with instructions: open strava.com/settings/api, create an application (name and category free; website = this app's address; Authorization Callback Domain = this app's host, both with a copy button; Strava then asks for an icon), copy Client ID and Client Secret into the form and save.
   - **Connect:** "Connect with Strava", which leaves for strava.com and comes back to this step.
5. **Done:** once Strava is connected (or after **Later**): a card with the next steps (pair the trainer and heart-rate strap in the top bar, pick a route or Explore, start riding) and **Start riding**, which ends the tutorial.

When the tutorial runs again for a user who already has a name, "About you" starts with that name; the automatic "Rider 1" is not offered.

### 2.3 Developer flags (decided 2026-12-19, milestone 20)

URL parameters for development and testing. They are removed from the address bar after reading, so a reload or the Strava redirect does not apply them again.

- **`?debug`** (or `?debug=1`) turns debug mode on, **`?debug=0`** off. The choice is remembered in this browser (`localStorage`, key `sbt.debug`), so an installed app keeps it. Without a stored choice, debug is on on the dev server and off in the deployed app.
  - Debug mode shows the **simulated devices**: the Simulator / Bluetooth switch in the device popovers and the sim controls. Without debug, every device is Bluetooth, the switch is hidden and a simulator remembered from an earlier visit is ignored.
- **`?tutorial`** restarts the first-start tutorial (§2.2) on this page load, for the active user.

### 2.4 Version and changelog (decided 2026-12-20)

- Versions are `0.MINOR.PATCH`: a milestone or new feature raises MINOR, a fix or small change raises PATCH. Up to 0.21 the minor number matched the milestone number. 1.0.0 is the author's decision.
- `package.json` holds the version; `CHANGELOG.md` in the repo root lists every version, newest first, with its date and grouped changes (Added / Changed / Fixed). A test keeps the two in step, so a deploy without a changelog entry fails.
- Every change merged into `main` gets a new version and a changelog entry in the same pull request.
- The Developer tab of the profile overlay shows the version, the build (short commit hash and build time, so you can see whether an installed app has picked up a deploy) and the changelog with the newest version open.

## 3. Ride model

**A route is always running.** The map (or the 3D world, §4) and the elevation profile are always visible.

- **Route end:** riding continues indefinitely (recording continues).
  - **Loop** (start and end within ~50 m): wraps seamlessly to the start.
  - **A→B route:** the rider turns around at the end and rides the route back (out & back), then turns again at the start, and so on. No jumps in position, track or elevation profile. Grade and heading are mirrored on the way back.
  - A "lap" is one pass through the route (each loop crossing or turnaround starts a new one).
- Position on the route is always derived from the **physics model** (speed from power, grade, mass, drag).
- Instead of a route, the rider can ride **Explore** (open roads, §7.1): the road network around a chosen start point, turning at junctions.

**Three independent choices** (clarified 2026-12-19, milestone 19):

| Choice | Options | When |
| --- | --- | --- |
| **World** | Follow a route · Explore | at the start of the ride |
| **Resistance mode** | Watt lock · Virtual · Manual (§3.1) | any time during the ride |
| **Workout** | none · one `.zwo` workout (§3.2) | at the start of the ride or during the ride |

A workout is not a ride mode of its own but a layer on top of the resistance mode: with ERG on it sets the resistance, with ERG off it only shows its targets. Every combination of world, resistance mode and workout works. "Free Roam" means riding without a workout.

### 3.1 Resistance modes

How the trainer resists when no workout sets the target.

- **Virtual shifting** (default): the app models a drivetrain (gear ratio × cadence → wheel speed). From speed, grade, mass, CdA and Crr it computes the power required and sends it continuously to the trainer as an **ERG target**.
  - Targets are capped and smoothed (configurable).
  - Below ~40 rpm the target power is reduced automatically to avoid the ERG death spiral.
  - Downhill: a configurable minimum power floor; you coast with low resistance.
- **Watt lock** can be toggled on/off at any time:
  - On: takes over the current power as the ERG target. Adjust in **±5 W** steps (long press: ±50 W).
  - Off: back to the chosen shifting mode (virtual or manual).
- **Manual shifting** (decided 2026-12-18, milestone 16): for shifting on the bike itself, either mechanically or with a trainer / smart frame that shifts on the device (e.g. Wahoo KICKR BIKE SHIFT, Elite Square). The trainer runs in **FTMS Indoor Bike Simulation** instead of ERG: SBT sends the current grade (with Crr and wind resistance from the same road model as the speed), and the trainer sets the resistance from its own flywheel speed, i.e. from the gear on the bike. SBT's virtual gears and the shift buttons are off.
  - The grade is scaled by a **difficulty** factor (like Zwift's trainer difficulty), a rider setting (default 100 %, range in config), clamped to the trainer's range (Direto XR: max 24 %), and re-sent only when it changed noticeably, at most about once per second (`src/config/shifting.json`).
  - Speed and map position still come from the road model (§6), as in every mode.
- The **free-ride mode** is one of three: **Watt lock | Virtual | Manual**, switched in the bottom overlay (§4) or with button A, which cycles Virtual → Manual → Watt lock → Virtual (§5.3). The last shifting mode used (virtual or manual) is remembered as a rider setting and is the mode a ride starts in; watt lock is per ride as before. Leaving the watt lock any other way (e.g. picking Virtual or Manual in the overlay) switches to that mode, which is then remembered.

### 3.2 Workouts

A `.zwo` workout runs **while riding a route or Explore**. It is chosen in the start dialog or started during the ride from profile → **Workouts** (§8), where a running workout can also be ended.

- The trainer is in ERG mode at the workout's target power. Grade only affects speed (and thus map position), not resistance.
- Intensity adjustable in **±5 %** steps.
- `Ramp` / `Warmup` / `Cooldown`: target power changes **continuously** (per second).
- `FreeRide` segments: switch to the chosen shifting mode (virtual or manual) for the segment.
- Cadence targets and text events from the `.zwo` are displayed.
- When the workout ends, whether its last step is done or the rider ends it, the ride continues without a workout in **manual shifting** (decided 2026-12-19; replaces "watt lock at the last target"). Manual becomes the remembered shifting mode, as when it is picked in the bottom overlay; button A cycles on from there.
- Long-press Y skips the current interval.

## 4. Screen / HUD

Layout decided 2026-12-16: no sidebar. The map fills the screen below a slim top bar; everything else floats over the map or opens on demand.

- **Top bar**, left to right: app name and ride status · three **device circles** (Trainer, Heart rate, Controller) whose ring shows the connection state (green connected, dashed yellow connecting, grey disconnected, red on error); clicking one opens a popover with source (Simulator / Bluetooth; only in debug mode, §2.3), device name, error, Connect/Disconnect and, for simulators, the sim controls · **ride buttons** (idle: Start ride; riding: Pause/Resume and Stop; finished: FIT download, Strava upload, New ride) · **profile** button.
- On small portrait and landscape screens, the ride controls and panels adapt to the available space. In portrait, the ride status and controls share the header row with the device and profile buttons. At the bottom of the map, the power and heart-rate history overlays the elevation profile to save space: the history represents recent time, while the profile represents route distance, so their horizontal positions are independent. In landscape, the free-ride controls sit beside the combined chart rather than above it. Segment details scroll separately above the profile, and map attribution runs vertically along the right edge. The effort panel initially shows power, heart rate and cadence; the progress panel shows speed, distance and grade. Each panel has an arrow control to expand or collapse its other statistics, and profile tabs can be scrolled. The desktop layout is unchanged. This does not change the supported browser and hardware requirements.
- **Start ride** opens a route dialog (route list, GPX import); the ride starts from there.
- **Profile overlay** slides in from the right with tabs: Rider (weight, height, bike weight, FTP, drivetrain, auto-pause), Workouts (§8), Rides (history), Connections (Strava), Developer (version, build and changelog, §2.4; BLE log), and at the end of the tab bar **Switch user** (§2.1).
- **Ride data** in two translucent panels (light backdrop blur) over the map:
  - Left, effort: power (3 s average, large) with the ERG target small beside it (the simulated grade in manual shifting; changed 2026-12-21), average power, heart rate, cadence, gear (or watt-lock target; "Manual" in manual shifting), energy (kcal) and carbs · fat in grams with carbs per hour small above them (§4.2).
  - Right, progress: speed (large), average speed, distance, elevation gain, grade, moving time.
  - Averages use moving time only (pauses and auto-pause excluded); average power counts coasting as 0 W. Elevation gain sums the climbs from the first recorded sample, like the saved ride summary.
- Top centre: the elevation profile with position marker (§4.1), between the two panels with some space to either side. The Strava segment overlay sits beside it (decided 2026-12-22): while it is shown the profile gets narrower and the overlay takes the freed space at the same height, so nothing more covers the map; only when the window is too narrow for both does it move below. The junction choice and the lap toast sit just below the profile.
- Bottom: the shifting / watt-lock controls, and below them the power / heart-rate chart across the full width (§4.1).
- **Overlay size** (decided 2026-12-21): everything floating over the map (panels, profile, chart, controls, toasts) is scaled by one factor (`--overlay-scale`, 1.2) so figures and text read well from the saddle. The top bar keeps its size. The controls start with a three-way switch **Watt lock | Virtual | Manual** (decided 2026-12-18); below it the ±5/±50 W buttons, the gear selector, or the simulated grade (e.g. "Sim 4.2 %"), depending on the mode.
- **Workout overlay** (decided 2026-12-16): while a workout runs, a third translucent panel sits on the left **below the effort panel**: workout name and time, interval chart with progress cursor, the current step (target watts, time left, % FTP, cadence target, text event, intensity −/+, Skip) and the list of all steps (title, target, duration; done dimmed, current highlighted with progress, scrolled into view). The effort panel shows intensity instead of the gear, and the bottom shift / watt-lock bar is hidden while the workout sets the target.
- **Lap overlay** (decided 2026-12-21, milestone 23): from the first lap mark (Z button, or a workout's start or end), the same place below the effort panel shows the laps whenever no workout is running, so it replaces the finished workout's panel too. At the top the current lap: number, moving time (large), average power and average heart rate. Below, the finished laps, newest first, each with number, moving time, average power and average heart rate; the list scrolls when it doesn't fit. Lap time is moving time and average power counts coasting as 0 W, like the ride averages; samples split at the marks as for the FIT laps, and an empty lap (two marks in a row) stays in the list so the numbers match the lap toast. The lap toast stays. The laps remain after the ride is stopped until a new ride starts.
- **Auto-pause notice** (§9.1): while auto-paused, a translucent banner in the upper middle of the map says "Auto-paused · start pedaling to resume". It disappears as soon as the ride moves again. The top-bar status shows "Auto-paused".
- Map: **heading-up** and zoomed in close (street level) by default; a small button below the progress panel toggles north-up.
- **3D world** (decided 2026-12-22, replaces the tilted 3D map of 2026-12-21): a **3D** button left of the orientation button switches between the top-down map and a 3D world seen from behind the rider. There are only these two views. The world is deliberately stylised (Poly-Art: large flat facets, few colours), not realistic: real terrain from the Terrarium elevation tiles (as Explore, §7.1), and buildings, churches, water and woods at their real places from OpenStreetMap vector tiles (OpenFreeMap, cached in IndexedDB); without them, invented woods stand in. Experimental: only while riding a route, not in Explore, which stays on the map. Off by default. The orientation button is hidden in the world. If the world can't be shown, the app returns to the map and the ride goes on. Tunables and colours are in `world.json`.

### 4.1 Elevation profile and power chart (decided 2026-12-20, milestone 22; layout changed 2026-12-21)

The elevation profile is a translucent panel at the top centre, between the effort and progress panels. The power / heart-rate chart is a strip along the whole bottom edge of the map, without a panel: only a soft dark fade from below keeps it readable.

**Elevation profile**

- Two views; a click anywhere in the profile switches between them:
  - **Ahead** (default): the last `profileBehindM` (200 m) and the next `profileAheadM` (2 km) **in the direction of travel**, so the rider's marker sits a little in from the left edge instead of at it. The x axis is labelled relative to the rider (−0.2 · 0 · +1 · +2 km); the stretch already ridden is tinted.
  - **Whole route**: the whole route with the position marker, as before.
- In the ahead view the window follows the route as ridden: on a loop it continues past the finish into the start; on an out-and-back route it turns at the end and runs back along the route, so on the way back the road ahead is still drawn to the right and the profile does not jump at the turnaround.
- Both views keep the vertical rule of the whole-route profile (at least 20 m of range, so flat stretches don't look mountainous), the min–max elevation label and the Strava segment ranges (§ Strava routes and segments). In the ahead view a segment is shown only where the window rides it in its own direction (a segment matched on the way back is not drawn on the way out), so no hatching is needed there.
- The chosen view is remembered as a rider setting (per user), like the shifting mode.
- Explore (§7.1) has no whole route: its profile is always the ahead view (milestone 15) and the click does nothing.
- The window lengths are config (`src/config/route.json`).

**Power and heart-rate chart**

- Shows the **last 10 minutes** of moving time (`windowS`, 600 s), newest on the right, built from the ride engine's 1 Hz samples. Pauses and auto-pause are left out, as for the averages (§4).
- Power: one bar per second, smoothed like the power figure (3 s), coloured by FTP zone (the same zone colours as the interval chart of the workout overlay), with a dashed line at the rider's FTP. The power scale runs from 0 to the larger of 1.5 × FTP and the highest value shown.
- Heart rate: a red line over the bars on its own fixed scale (60–200 bpm). Without a heart-rate monitor there is no line.
- No labels or axis numbers: the current values are in the effort panel. Screen readers get "Power and heart rate, last 10 minutes" and the FTP.
- Before the first sample the strip shows a short hint ("Starts when you ride").
- Window, smoothing and scales are config (`src/config/charts.json`).

### 4.2 Energy estimate (decided 2026-12-21, milestone 24)

The effort panel shows an estimate of the energy burned and how much of it came from carbohydrates and from fat. It is shown in the HUD only: not in the ride summary, the history, the FIT file or on Strava. The figures are not marked as estimates.

- **Energy** from power, not heart rate (power is always there; a heart-rate formula would need age and sex): `kcal = work [J] / gross efficiency / 4184`. Gross efficiency is config (0.24, so 1 kJ at the pedals is about 1 kcal). Only active energy: no resting metabolism, so coasting and pauses add nothing.
- **Carbs / fat split** by intensity, the power relative to the rider's FTP (crossover concept). Intensity is the average power over the last `intensityAverageS` (30 s) of moving time, because metabolism follows effort slowly; the energy itself uses each second's power. A table in config maps intensity to the carbohydrate share of the energy, linear in between and held flat outside: ≤ 0.5 → 35 %, 0.65 → 50 %, 0.75 → 60 %, 0.85 → 75 %, 0.95 → 85 %, ≥ 1.05 → 95 %. The rest is fat. Grams: 4 kcal/g carbohydrate, 9 kcal/g fat.
- **Carbs per hour**: carbs burned over moving time, shown after `ratesAfterS` (5 min) of moving time ("–" before), as a hint for fuelling.
- HUD rows: **Energy** `512 kcal`; **Carbs · Fat** `98 · 12 g` with `62 g/h` small above the value. To make room, the ERG target (or the simulated grade in manual shifting) moved small into the power headline.
- Built incrementally from the engine's samples and rebuilt for a restored ride, like the lap tracker. FTP changes apply from then on; a restored ride uses the current FTP.
- All numbers are in `src/config/energy.json`.

### 4.3 Real roads in the 3D world (decided 2026-12-23, milestones 25–27)

The road in the 3D world shows the real surface and road type, and bridges and tunnels stand where they really are. It uses only the vector tiles the world already loads (§4), with no extra requests. It changes the picture only: speed, grade, resistance and recording still come from the route.

**Data and matching**

- From the `transportation` layer of the detail tiles (zoom 14): `class` / `subclass`, `surface` (only `paved` or `unpaved`, often missing) and `brunnel` (`bridge` / `tunnel`).
- A GPX route doesn't know which road it is on. Every stretch is matched to a road by distance and direction; switching roads has a cost, so the match doesn't jump at junctions or to a parallel cycle path. If an open road and a tunnel fit about equally well, the open road wins.
- Matching covers the detailed ground around the rider and follows it. Ground built before the map data arrived is rebuilt once, as for buildings.

**Surface and road type (milestone 25)**

| Matched road | Look |
| --- | --- |
| Main road (primary, secondary, tertiary, trunk) | asphalt, 6 m wide, edge lines and centre line |
| Minor or service road | asphalt, a little narrower, no centre line |
| Unpaved | gravel, narrow, no lines or posts |
| No surface given | estimated from the road type: tracks and paths (except cycleways) unpaved, everything else paved |
| No road found | as before: main road |

`surface` wins over the estimate. Widths change gradually, and the rider's lane offset follows the width.

**Bridges (milestone 26)**

- The ground under a bridge is no longer raised to the road, so the valley or water below stays visible; it always stays below the deck.
- Deck, railings, and piers where there is enough height. Bridges shorter than a configured length (e.g. culverts) are left out.

**Tunnels (milestone 27)**

- The hill stays whole above the road. Portals with an opening in the ground, a tube with lamps, and dimmed light inside. Where too little ground covers the tube, the ground is raised slightly.
- The camera stays inside the tube instead of rising above the ground.

**Height of bridges and tunnels**

- Many GPX files take their elevation from a terrain model, so the route climbs over the hill at a tunnel and dips into the valley at a bridge. The road is therefore **drawn** straight between the two ends (as Explore does, §7.1). Grade and resistance keep following the route, so they can differ from the picture there.

**Not included:** finer surfaces such as cobbles (they would need Overpass), rolling resistance by surface, other roads around the route, and the 3D world in Explore.

Matching and ground shape are plain TypeScript in `src/core/world/`, tested with the Grimsel tile fixture and synthetic roads. Tunables and colours are in `world.json`. The author provides a route with a real road tunnel for milestone 27.

## 5. Hardware

### 5.1 Trainers

| Trainer | Control protocol | Priority |
|---|---|---|
| Elite Direto XR | Bluetooth **FTMS** (0x1826): ERG target power + indoor bike simulation | first |
| Elite Avanti (advertises as "AVANTI COG") | same driver, ERG ridden 2026-12-22 | second |

Other FTMS trainers should work with the same driver but are untested. Tacx Neo 2T is out of scope for now (see §1 non-goals).

Notes: Direto XR allows only one BLE connection at a time; ERG step response ~3–4 s (150→450 W).

FTMS control flow: Request Control → Start/Resume ("not supported" is tolerated) → Set Target Power. While riding, the trainer is in ERG (target from a workout, virtual shifting or the watt lock), except in manual shifting, where it gets Indoor Bike Simulation with the current grade (§3.1). The `Trainer` interface therefore takes a resistance command (ERG watts, simulation, or released) instead of only an ERG target. Outside a ride or while paused, ERG is released by sending Indoor Bike Simulation with a flat road (`src/config/ble.json`). The last ERG target is re-applied after an automatic reconnect (in manual shifting: the last simulation).

### 5.2 Heart rate

Standard Bluetooth Heart Rate Service (0x180D).

### 5.3 Controller: Zwift Click v2 (right pod only)

- The left pod is server-locked by Zwift (time-limited unlock via Zwift's servers). **We do not implement the unlock.** Only the right pod's buttons are used; it was never locked.
- Right pod buttons: **+, A, B, Y, Z**. We still connect via the left pod (it is the BLE endpoint; the right pod relays over a private radio link).
- Both pods advertise as "Zwift Click", so the chooser can list two identical entries. Decided 2026-12-19: while the Bluetooth controller is not connected, its popover shows a short guide: 1. wake up only the left pod, 2. Connect and choose "Zwift Click", 3. once connected, wake up the right pod and use its buttons.
- Protocol facts (reverse engineered, no official spec): Zwift service `0xFC82` (the author's Click v2, left pod, captured 2026-12-19; older firmware per zwiftboard: custom service `00000001-19ca-4651-86e5-fa29dcdd09d1`, tried second), characteristics Async `…0002` (notify), SyncRX `…0003` (write), SyncTX `…0004` (indicate). Plaintext "RideOn" handshake; Click v2 button frames type `0x23`, protobuf field 1 bitmap, **0 = pressed**. Manufacturer ID `0x094A`.
- Implementation (following zwiftboard, MIT): subscribe Async and SyncTX, then write `"RideOn" 02 03`, `00 08 00`, `00 08 10` to SyncRX ~100 ms apart. The left pod's unlock challenge (`ff 03 …`) is acknowledged with `ff 04 00` and not solved. After 55 s without a **button** frame we send `18` (pod reset), before the pod falls asleep on its own; if it hasn't dropped the link 5 s later, the app does, and reconnects either way. This only happens where the app can find the pod again without the chooser (§5.4); elsewhere it leaves the link alone and suggests Reconnect. Status frames don't count: on a real ride (2026-12-22) the last button frame came 35 s after connecting, while battery status kept arriving every 5 s for another 80 s. zwiftboard documents the same pattern. Right-pod masks: A `0x10`, B `0x20`, Y `0x40`, Z `0x80`, + `0x1000`.

#### Button mapping (in a config file, not editable in UI for v1)

| Button | Virtual shifting | Manual shifting | Watt lock | Workout (ERG on, step with a target) |
|---|---|---|---|---|
| **+** | shift harder | — | +5 W | intensity +5 % |
| **B** | shift easier | — | −5 W | intensity −5 % |
| **A** | → manual shifting | → watt lock on (current watts) | watt lock off → virtual shifting | pause / resume |
| **Y** | toggle heading-up / north-up | same | same | long press: skip interval |
| **Z** | mark lap | same | same | same |

Long press on +/B: multiple gears (e.g. 3) / ±50 W.

Decided 2026-12-18: in manual shifting + and B do nothing (shifting happens on the bike), and A cycles through the three free-ride modes. Difficulty is not on a button; it is a rider setting.

Keyboard fallback: ↑/↓ = +/B, `W` = A (cycles the free-ride mode), Space = pause.

The mapping lives in `src/config/buttons.json` and is validated at startup. Buttons with a long-press action fire their short action on release (or the long action once held for `longPressMs`); all other buttons fire on press. Keys mapped to buttons behave the same way.

### 5.4 Pairing

- Three device circles in the top bar (Trainer, Heart rate, Controller) show the status; their popovers connect (see §4). Web Bluetooth requires a user gesture/chooser per device per session.
- Automatic reconnect during a ride when a connection drops.
  - Chrome on macOS drops a disconnected device from its cache once its last advertisement is over 3 minutes old; `gatt.connect()` then fails at once with "no longer in range" until something scans (read in the Chromium source, matches the ride of 2026-12-22). So before a reconnect the app waits for the device's advertisement (`watchAdvertisements()`, up to `advertisementTimeoutMs` in `ble.json`). That API needs Chrome's experimental web platform features flag; without it the retries go straight to `gatt.connect()`.
  - Once a retry has failed, a **Reconnect** button next to the device circle opens the chooser directly (decided 2026-12-23). The ride keeps running and the last resistance is re-applied. Closing the chooser resumes the automatic retries.
- Reload / closed tab: the page disconnects its devices on `pagehide` (the Direto accepts one connection). Each device remembers its source (simulator / Bluetooth) and the chosen device; where the browser supports `navigator.bluetooth.getDevices()`, Connect reuses that device without the chooser. A first connect that fails or times out (`connectTimeoutMs` in `ble.json`) forgets the device, so the next click opens the chooser.
- Later experiment: `navigator.bluetooth.getDevices()` (behind a flag) for persistent pairing.

## 6. Physics

- Rider settings (UI): rider weight, height, bike weight, FTP, drivetrain preset (e.g. 2×12 50/34 + 11–34, or a virtual 1×24), shifting mode (virtual / manual, remembered from the last ride) and manual-shifting difficulty (§3.1), and auto-pause on/off (§9.1).
- Everything else lives in a **JSON physics config** for tuning by feel: CdA (hoods/drops defaults), Crr, air density, drivetrain inertia/smoothing, ERG target smoothing, power cap, low-cadence threshold and reduction, downhill floor, grade scaling.
  - `src/config/physics.json`: road model (CdA, Crr, air density, rotating mass, default masses).
  - Reference values (decided 2026-12-23): `cdaM2` 0.30 (aerodynamic road position at 180 cm) and `crr` 0.003 (fast tyres on very smooth asphalt, on every road). Calibrated so that 300 W on the flat gives about 40 km/h for a 193 cm, 85 kg rider on an 8 kg bike.
  - Height scales CdA (decided 2026-12-16): `CdA = cdaM2 · (height / cdaReferenceHeightCm) ^ cdaHeightExponent`. The exponent is deliberately small (0.4: 15 cm taller ≈ +3 % CdA), because tall riders often sit low; set it to 0 to ignore height.
  - `src/config/shifting.json`: virtual shifting (wheel circumference, start ratio, target smoothing, cap, floor, low-cadence threshold, grade scale, freewheel margin), manual shifting (default difficulty and its range, grade clamp, minimum grade change and minimum interval between simulation commands) and the minimum ERG change worth re-sending.
  - `src/config/drivetrains.json`: drivetrain presets.
- Road model: speed is integrated from measured power (m·dv/dt = P·η/v − gravity − rolling − aero), so climbs slow you down, descents speed you up, and the bike carries momentum.
- Virtual shifting: gear speed = cadence × ratio × wheel circumference; the ERG target is the power needed to hold that speed on the current grade. If the bike is faster than the gear speed (e.g. after a descent), the pedals don't engage and the target drops to the floor (freewheeling). Gear display (decided 2026-12-16): chainrings on top (big ring first, active one highlighted), the cassette below with the active cog in the middle and the next smaller/larger cog left and right; clicking a number shifts there, any combination allowed. The shift buttons (+/B, ↑/↓) move the cog on the current ring and change rings only at the end of the cassette, to the closest gear in that direction. Virtual 1× drivetrains show the neighbouring ratios instead.
- Tuning is done by editing the JSON and reloading. Keep all constants out of code.

## 7. Routes & GPX

- Import via file upload / drag & drop; stored in IndexedDB with name, length, elevation gain, preview.
- Elevation taken from the GPX, **smoothed**, grade clamped (e.g. ±20 %).
- Map tiles: OpenStreetMap (online). Respect the OSM tile usage policy (attribution, reasonable caching).
- 2–3 self-made sample routes ship with the app.

### 7.1 Explore: open roads (decided 2026-12-16, milestones 13–15)

The rider picks a start point and a direction on the map and then rides the real road network, choosing a direction at each junction. "Explore" is a world, like a route; it is not a ride mode (all resistance modes and workouts work in it, §3).

**Data**

- **Roads** come from OpenStreetMap via the **Overpass API**, loaded in cells around the rider, cached in IndexedDB and fetched ahead of the rider while riding (margin in config). Overpass usage policy: few, cached requests.
- **Roads only:** `highway` = `trunk` (unless `motorroad=yes`), `primary`, `secondary`, `tertiary` (and their `_link`s), `unclassified`, `residential`, `living_street`. No motorways, service roads, tracks, paths, cycleways or footways. Ways with `bicycle=no` or `access=no|private` are dropped.
- **One-way streets are ignored**: every road can be ridden both ways.
- **Elevation** from terrain tiles (Terrarium-encoded PNG, AWS Open Data, no API key), decoded in the browser and sampled along the roads. Bridges and tunnels (`bridge` / `tunnel` tags) are interpolated linearly between their ends instead of following the terrain. Elevation is smoothed and grades clamped as for routes (§7). Attribution for OSM and the elevation source is shown.

**Road graph** (plain TypeScript, tested against Overpass JSON fixtures)

- Ways are split at shared nodes into edges. A node with three or more edges is a **junction**; a node with one edge is a **dead end**. Where two ways merely continue each other (two edges), there is no junction.
- Junctions joined by a road shorter than `junctionMergeM` count as one junction (dual carriageways, offset side roads), so the rider isn't asked twice.
- Each edge is resampled like a route (spacing, smoothing, grade clamp from `route.json`).

**Riding**

- The ride engine moves a cursor along the graph (edge, direction, offset) instead of along a route. Physics, shifting, ERG, workouts and recording are unchanged.
- At a junction the rider takes the **chosen** direction or, if none was chosen, the **default**: the road with the smallest turn angle; ties and T-junctions go to the road with the same name, then the higher road class. Thresholds in config.
- At a dead end the rider turns around automatically and rides the same road back (no jump, as at the end of an A→B route).

**Junction overlay**

- Appears when the next junction is closer than `max(junctionPromptMinM, speed × junctionPromptS)`: one arrow per road, drawn relative to the current heading, with its street name. The default is preselected; the selected road is highlighted on the map. It disappears once the junction is passed.
- Chosen with the **arrow keys** (←/→ move the selection) or by **clicking an arrow** in the overlay. No Zwift Click support for now.

**Start**

- "Explore" in the start dialog opens a map: a click snaps to the nearest road, an arrow picks one of its two directions, then the roads around it are loaded and the ride can start.

**Map and elevation profile**

- The map draws the ridden track and the road ahead along the current choice.
- The elevation profile shows a sliding window: the last stretch ridden and a preview of the road ahead along the current choice (or the defaults), updated when the choice changes.

**Milestones**

- **13. Explore data:** Overpass loader, road filter, graph, terrain tiles, bridges/tunnels, cache, start point dialog.
- **14. Explore riding:** graph cursor, default direction, dead-end turnaround, junction overlay with keyboard and mouse, ridden track on the map.
- **15. Explore polish:** roundabouts (one junction with exits), elevation profile preview, loading ahead while riding.

Not decided yet: Zwift Click buttons for choosing a direction, Strava segments in Explore. Saving the ridden track as a route is not wanted.

Implementation notes (milestone 13):

- Code in `src/core/explore/` (framework-free), wiring and the PNG decoder in `src/app/explore.ts`, tunables in `src/config/explore.json`; elevation smoothing, resample spacing and grade clamp come from `route.json`.
- Overpass: `out body geom` (node ids + coordinates). Servers are tried in turn with exponential backoff; the one that answered last is asked first next time. Busy (429/502/503/504), unreadable answers and answers with an error `remark` are retried; other HTTP errors are not. The public servers are often busy or slow (up to ~30 s per cell). Note that the third-party servers in the list learn the area being loaded.
- Roads are cached in `cellSizeDeg` squares, but all missing cells of one load are fetched in a **single** Overpass request (the public servers queue every request, so the number of requests decides the wait, not the data size) and split into cells afterwards. Only the cells within `startRadiusM` are waited for; the cells up to `loadRadiusM` follow in the background, which never delays a new click (cells already being fetched are shared, not requested twice). No background load after a failed start area. Measured 2026-12-16 with busy servers: start area ~25 s instead of ~2 min; once cached, instant.
- Cached cells store the parsed roads with the query for that cell, so a changed road filter refetches. Terrain tiles are cached as PNG bytes.
- Junction merging: junctions joined by an edge shorter than `junctionMergeM` share one junction id; the graph itself is not changed.
- A closed way with no other junction is split in half, so no edge starts and ends at the same node.
- The Explore tab of the start dialog shows the loaded roads coloured by grade and the start as an arrow (click it or "Reverse" to turn it). A failed load still lets the rider start on the roads that did load.

Implementation notes (milestone 14):

- The ride engine takes a `RideWorld` (`setWorld`, only while not riding) instead of the route. It hands out positions in the route shape, so HUD, map, physics and recording are unchanged; `distanceM` is the distance ridden, `lap` stays 1. Starting a route ride clears the world.
- `junctions.ts` lists a junction's ways out: merged junctions are crossed as one (the short connecting roads become part of each option), the arrival road is never offered, and exits sharper than `uTurnMinDeg` (the other carriageway) only when nothing else is left. Turn angles are measured `bearingSampleM` into each road. Default: a road within `straightMaxDeg` counts as straight on; roads within `tieDeg` of the straightest tie, as do all roads at a T-junction. The tie goes to the same name, then the bigger road (`trunk` > … > `living_street`, a link just below its road), then the smaller turn.
- `navigator.ts` moves along the graph: through-nodes are followed, dead ends turn the rider around on the same road, and at a junction the chosen option (else the default) is taken and the choice reset. At the edge of the loaded roads (no way on) the rider turns around too. Grade is negated against the edge direction.
- When roads load in the background during a ride the edges are renumbered; the ride finds the rider again on the same OSM way (within `relocateMaxM`) and keeps the heading. A pending junction choice may be reset then.
- ←/→ are ride actions (`junctionLeft` / `junctionRight`, keyboard config in `buttons.json`); the overlay also takes clicks. The map draws the ridden track (orange) and the road ahead along the selected option (blue, dashed) to the end of the exit road.
- An interrupted Explore ride can be saved but not resumed (the roads may not be loaded at that point); it is recorded with the route name "Explore".

## 8. Workouts

- Import `.zwo` via upload / drag & drop; stored in IndexedDB.
- 2–3 self-made sample workouts (e.g. endurance, sweet spot, VO2max).

Implementation notes (milestone 8):

- The workout is chosen in the start dialog next to the route ("No workout" = Free Roam). Samples live in `src/workouts/*.zwo` and are added once; a deleted sample stays deleted.
- Parser: `SteadyState`, `Warmup`, `Cooldown`, `Ramp`, `IntervalsT` (expanded into on/off steps), `FreeRide`, `MaxEffort` (ridden as free ride), `Cadence` / `CadenceResting`, `textevent`. Unknown elements are skipped. Power values above 5 are read as percent.
- Workout time follows the ride's **moving time**: pauses and auto-pause hold the workout. Targets = fraction × FTP × intensity, recomputed every second (ramps) and sent on every change.
- **ERG button** in the workout overlay header (decided 2026-12-16, default on, reset for each workout): on, the trainer holds the workout target; off, the workout keeps running and shows its targets ("shift to match"), but resistance comes from the chosen free-ride mode (virtual shifting, manual shifting or the watt lock), and the buttons work as in Free Roam.
- Target priority in trainer control: running workout step with a target and ERG on → watt lock → the chosen shifting mode (virtual: ERG target; manual: simulation). A workout step with a target switches the watt lock off; free-ride steps use the normal shifting / watt-lock controls.
- Buttons in workout mode (`buttons.json`): + / B intensity ±5 % (50–150 %, `src/config/workout.json`), A pause/resume, Y map orientation (long: skip step), Z lap. Keyboard ↑/↓ = + / B.
- Stopping the ride ends the workout; "New ride" starts without one unless chosen again. A ride resumed after a crash continues without its workout (not restored).

### Workouts during the ride (decided 2026-12-19, milestone 19)

- **Workouts tab** in the profile overlay (§4): the workout list with preview, import (upload / drag & drop) and delete, the same library as in the start dialog (which keeps its workout choice).
- **Start:** during a ride (riding or paused) a workout can be started from the tab. Its time starts at the current moving time; intensity (100 %) and the ERG button (on) are reset. Outside a ride, Start is disabled with the hint "Choose a workout in the start dialog to ride it". While a workout runs, Start is disabled too: the running workout has to be ended first. Several workouts can be ridden one after another in one ride.
- **End workout:** the tab shows the running workout with an **End workout** button. Ending early and finishing the last step behave the same: the ride continues without a workout in manual shifting (§3.2).
- **Recording:** starting and ending a workout each set a lap mark, like the Z button, so the workout becomes its own FIT lap(s).

## 9. Recording & export

- Record at 1 Hz: position, altitude, power, heart rate, cadence, speed, distance, laps.
- Auto-pause: see §9.1.
- **Crash safety:** the in-progress ride is checkpointed to IndexedDB every 5–10 s; on next start the app offers to resume or save an interrupted ride.
- Ride history in the app: list, download FIT, (re-)upload to Strava, and "export all rides as FIT".
- FIT export as a **Virtual Ride with GPS track**. The track is continuous (no teleports, see §3).

Implementation notes (milestone 6):

- Every finished ride is saved to the history automatically (metadata in `rides`, samples in `rideData`). The checkpoint (`checkpoints`) is written every `checkpointIntervalS` (`src/config/recording.json`, 10 s), so a crash loses at most that much.
- On startup an interrupted ride is offered: **Resume** (selects its route and continues paused; the time in between counts as elapsed, not moving), **Save** or **Discard**. Starting a new ride instead saves the interrupted one, so nothing is overwritten.
- Manual laps (Z button) become FIT laps. Gaps between samples longer than 2 s (pauses) stop the FIT timer.
- FIT files are written with Garmin's FIT JavaScript SDK (`@garmin/fitsdk`), loaded only when exporting. "Export all" produces a zip of FIT files.

### 9.1 Auto-pause (decided 2026-12-19, milestone 21)

The rider is **not pedaling** when power or cadence is 0. Auto-pause stops the moving time and the recording, but descents can be coasted and the bike comes to a visible stop instead of jumping to 0 km/h.

| Situation | Behaviour |
| --- | --- |
| Pedaling | normal riding |
| Not pedaling on a descent (grade ≤ `descentGradePct`, −2 %) | coast freely: the road model runs with 0 W, moving time and samples continue |
| Not pedaling for more than `coastS` (5 s) elsewhere | a virtual brake (`brakeMps2`, 1.5 m/s²) slows the bike |
| Not pedaling for more than `maxCoastS` (120 s), also on a descent | the brake applies too, so a rider who leaves the bike doesn't roll down a whole pass |
| Not pedaling and slower than `stopSpeedKmh` (2 km/h) | **auto-paused**: speed 0, no samples, moving time and workout time stop |
| Trainer data missing (older than `dataTimeoutS`, e.g. connection lost) | auto-paused right away, without coasting |
| Pedaling again (power and cadence > 0) | the ride continues from standstill |

- Tunables live in `src/config/engine.json` (`autoPause`). A manual pause is never ended by pedaling.
- While auto-paused the trainer is released like in a manual pause (§5.1): no workout ERG target, virtual or manual shifting. On resume the current target is sent again. The watt lock behaves as in a manual pause (it stays on).
- **Setting:** auto-pause is a per-user rider setting (Rider tab, default on). Switched off, not pedaling just coasts with the road model (no brake) and the ride never pauses by itself.
- The screen shows a notice while auto-paused (§4).

### Strava upload

- No backend, so OAuth uses the **user's own Strava API application**: the user creates one at strava.com/settings/api and enters client ID and secret in settings (stored locally). README documents the steps.
- Upload as activity type Virtual Ride.

Implementation notes (milestone 7):

- Strava answers browser requests with CORS headers (checked 2026-12-16 for `/oauth/token` and `/api/v3/uploads`), so OAuth token exchange and uploads run directly in the browser.
- OAuth: same-tab redirect to Strava's consent page with scope `read,activity:write` and a random `state`; the redirect back is completed on startup and the code is removed from the URL. Connecting is disabled during a ride. Tokens are refreshed when they expire within `refreshMarginS` (`src/config/strava.json`).
- Upload (decided 2026-12-16): a **Strava** button after the ride and in the ride list opens a dialog with a suggested name ("Virtual ride: <route>") and a description; an opt-in setting uploads every saved ride automatically with the suggested name. The FIT file sets cycling / virtual activity, plus `external_id` = `sbt-<start time>`. No `trainer=1` (removed 2026-12-21): Strava tags such rides "Indoor Cycling" and hides their map; the FIT sub-sport alone makes them a Virtual Ride.
- The app polls the upload until Strava reports an activity (link "View on Strava"), an error (shown on the ride, retry possible) or `pollTimeoutMs` passes. A duplicate counts as uploaded. Upload status is stored on the ride, and processing uploads are followed again after a reload.

### Strava routes and segments (decided 2026-12-16, milestones 9–12)

**Shared groundwork**

- **Scope** becomes `read,read_all,activity:read_all,activity:write`: `read_all` for private routes and segments, `activity:read_all` for the PR activity (PR power). The granted scope (Strava returns it on the redirect) is stored. Upload needs only `activity:write`; features that need more show "Reconnect Strava" instead of failing. Existing connections reconnect once.
- CORS preflight for `/athletes/{id}/routes`, `/routes/{id}/export_gpx`, `/segments/starred`, `/segments/{id}`, `/activities/{id}` checked 2026-12-16: allowed from any origin with an `Authorization` header.
- **Rate limits** (2026-12): reads 100 / 15 min and 1,000 / day; overall 200 / 15 min and 2,000 / day. Windows reset at :00/:15/:30/:45, the day at midnight UTC; exceeding returns `429`.
- Strava route ids exceed JavaScript's safe integers: always use `id_str`.

**Strava routes (milestone 9)**

- The start dialog shows a "From Strava" list under the route library: the newest `routeListSize` ride routes (name, distance, elevation gain, outline from `map.summary_polyline`), from `GET /athletes/{id}/routes`. The list is cached for `routeListTtlMin`; a refresh button reloads it.
- Clicking a Strava route downloads it (`GET /routes/{id_str}/export_gpx`), imports it into the library and selects it; "Start ride" then starts as usual. A route that is already imported is selected without downloading again, unless Strava's `updated_at` is newer than the import: then the stored GPX is replaced in place (same library id).
- If the GPX has no elevation, the route is built from `GET /routes/{id_str}/streams` (latlng + altitude) instead.
- Imported routes keep `stravaRouteId` and `stravaUpdatedAt`.

**Starred segments (milestones 10–12)**

- **Sync (milestone 10).** Local table of the athlete's starred segments. An **Update** button in the Strava settings:
  1. Fetches the starred list (`GET /segments/starred?per_page=200`, 1 call per 200 segments): new and removed ids, plus PR time, date, effort count and PR activity id, which come with the list for free.
  2. Queues per-segment work: details (`GET /segments/{id}`: polyline and KOM time) for new segments; PR power (`GET /activities/{pr_activity_id}?include_all_efforts=true`, the PR effort's `average_watts`) when the PR date changed; KOM refresh when older than `komMaxAgeDays`. Segments on the selected route go first.
  3. Works through the queue while the read budget allows, writes each result immediately, and keeps the rest of the queue for later (continued automatically after the window resets, never during a ride). Progress is shown ("12 / 40, continuing in 9 min").
- **Read budget.** All Strava reads go through one budget that counts calls per 15-min window and per UTC day (persisted, so a reload doesn't reset it), uses Strava's usage headers when the browser can read them, keeps `reserveCalls` free for route imports and uploads, and stops all reads on `429` until the next window.
- **Segments on the route (milestone 11).** A segment matches a route stretch when its start and end project onto the route within `matchStartToleranceM`, every `matchSampleM` sample of its polyline lies within `matchCorridorM` of that stretch, the direction agrees and the lengths agree within `matchLengthTolerance`. Reverse matches count on the way back of an out-and-back route; a segment can match more than once; loops are unrolled once for segments across the start. Matches are drawn on the map and the elevation profile.
- **Live segment overlay (milestone 12).** Shown `segmentPreviewM` before the start and while on the segment: name, length, grade, KOM time, PR time and power; live elapsed time, remaining distance, average power and projected gap to the PR. Start and finish are interpolated between ticks. Turning around inside the segment or stopping the ride drops the effort; a pause keeps the clock running (elapsed time, as on Strava). The result is shown for `resultDisplayS` and stored on the ride. The UI says the time is virtual and for comparison only (Strava doesn't match virtual rides to real segments).
- If Strava's segment details carry no KOM (`xoms` is undocumented), the overlay shows the PR only. Leaderboards are not in the API.

Implementation notes (milestone 10):

- The Update button and a table of the synced segments (distance, grade, KOM, PR, PR power; `*` = power estimated by Strava) are in profile → Connections under the Strava connection.
- Only `Ride` segments are kept. Unstarred segments stay in the table (marked) so starring them again costs no calls; another athlete connecting clears the table.
- The queue is not stored: it is derived from the table (details missing or older than `komMaxAgeDays`, PR date ≠ date of the stored PR power), so a reload continues where the budget stopped. PR power is skipped without `activity:read_all`; a 403/404 marks the item done instead of retrying it.
- Route list and import go through the same budget as foreground reads (no reserve). Uploads are not counted (they fall under the overall limit, not the read limit).

Implementation notes (milestone 11):

- Matching runs in the browser whenever the selected route or the synced segments change; segments without a line (details not fetched yet) are skipped. Thresholds: `matchStartToleranceM`, `matchSampleM`, `matchCorridorM`, `matchLengthTolerance` in `src/config/strava.json`.
- Map: the matched stretch of the route is drawn in violet with a green start and a white finish dot. Elevation profile: a shaded range per match with the segment name; ranges for the return of an out-and-back route are hatched.

Implementation notes (milestone 12):

- The popup sits top centre over the map. Before: name, length, grade, KOM, PR time and power. During: elapsed time, gap to the PR pace (green ahead, red behind), a progress bar, distance to go, average power vs. PR power. After: time, average power, gaps to PR and KOM.
- An effort's time is elapsed time; its average power counts moving time only. Overlapping segments are timed at the same time; the popup shows the earliest started one.
- A segment ending at the end of an A→B route finishes before the turnaround; one starting there is picked up after it.
- Results are stored on the ride (`segmentEfforts`) once it is saved and listed in the ride history. They are not part of the crash checkpoint: a resumed ride loses the efforts finished before the crash.
- Tunables in `src/config/strava.json`.

## 10. Testing strategy

Agents cannot pedal or drive Web Bluetooth in automation. Therefore:

- Simulated trainer/HR/controller implement the same interfaces as real devices.
- Unit tests for physics, GPX smoothing, `.zwo` parser, FIT encoder, FTMS / Click parsers (against recorded byte captures).
- A **BLE recorder** (dev tool) saves real packets from the author's devices as test fixtures. It also records connection steps and failures (`dir: "info"`); when a service or characteristic is missing it lists the services and characteristics the device does offer.
- The author tests real hardware after each milestone.

## 11. Milestones

1. **Scaffold & simulator:** repo, Vite, Vitest, device interfaces, simulated trainer, ride engine at 1 Hz.
2. **Map & route:** GPX import, smoothing, MapLibre, elevation profile, loop / out-and-back. Ridden with the simulator.
3. **Real trainer (Direto, FTMS) & heart rate**, Free Roam with watt lock. → first real ride.
4. **Physics & virtual shifting**, JSON tuning config.
5. **Zwift Click v2 (right pod) & keyboard.**
6. **Recording:** checkpoints, history, FIT export. → first complete ride exported.
7. **Strava upload.**
8. **Workouts** (`.zwo`) combined with routes.
9. **Strava routes** in the start dialog (scope change, list, import).
10. **Strava segment sync** with the read budget and a resumable queue.
11. **Segments on the route:** matching, map and elevation profile.
12. **Live segment overlay** and results on the ride.
13. **Explore data:** road graph from OSM, elevation, start point (§7.1).
14. **Explore riding:** junctions, default direction, dead ends, junction overlay.
15. **Explore polish:** roundabouts, elevation profile preview, loading ahead.
16. **Manual shifting** (§3.1): trainer resistance commands (ERG / simulation / released) with byte fixtures, the manual mode in trainer control, the three-way free-ride switch, the button column and the rider setting.
17. **Multiple users** (§2.1): shared and per-user databases, migration of the single-user database, the shared route library with Strava route owners, Switch user and Who's riding? overlays, initials in the top bar.
18. **Gear estimate** (optional, after testing 16 on real hardware): read the trainer's speed from FTMS Indoor Bike Data, derive the ratio (speed ÷ (cadence × wheel circumference)), snap it to the rider's drivetrain and show it read-only in the gear display. Whether device-side virtual shifting (KICKR BIKE SHIFT, Elite Square) shows up in that speed is unknown until tested.
19. **Workouts during the ride** (§3, §3.2, §8): start a workout mid-ride and end it from the new Workouts tab in the profile overlay; on any workout end the ride continues in manual shifting; lap marks at workout start and end.
20. **First-start tutorial** (§2.2): the onboarding state in the shared database, set only on a fresh install; welcome, about-you and Strava cards; the guided Strava setup with highlighted elements; Skip tutorial. Developer flags (§2.3): `?debug` for the simulated devices, `?tutorial` to run the tutorial again.
21. **Auto-pause** (§9.1): coasting on descents, virtual brake and stop speed in the ride engine, immediate auto-pause on missing trainer data, trainer released while auto-paused, the per-user on/off setting, the on-screen notice.
22. **Elevation profile and power chart** (§4.1): the ahead window along the direction of travel as a pure, tested function (loop wrap, out-and-back turnaround, segments clipped to the window), the click toggle with the view remembered per user, the power / heart-rate chart of the last 5 minutes, the bottom row with both panels side by side.
23. **Lap overlay** (§4): a lap tracker in the recording core (per-lap moving time, average power and heart rate, built incrementally and rebuilt for a restored ride), the lap panel below the effort panel when no workout runs.
24. **Energy estimate** (§4.2): an energy tracker in the core (kcal from work and gross efficiency, carbs / fat split by intensity over FTP, carbs per hour, built incrementally and rebuilt for a restored ride), two new effort-panel rows, the ERG target moved into the power headline.
25. **Road surfaces in the 3D world** (§4.3): roads from the vector tiles, matching the route to them, asphalt / gravel and width by road type.
26. **Bridges in the 3D world** (§4.3): open ground below, deck, railings and piers, the road drawn straight between the ends.
27. **Tunnels in the 3D world** (§4.3): hill kept above the road, portals, lit tube, camera inside the tube.

## 12. Licensing

- Project license: **MIT**.
- Write our own code from protocol facts. Code may be borrowed only from MIT-licensed sources with their copyright notice kept (e.g. `jat255/zwift_click_handling`, `thomaschampagne/zwiftboard`).
- **Do not copy** code from: OpenBikeControl/bikecontrol (non-commercial licence; older versions GPL-3.0), `cagnulein/qdomyos-zwift` (GPL-3.0), `dvmarinoff/Auuki` (AGPL-3.0), `ajchellew/zwiftplay` (no licence). Reading them for understanding is fine.

## 13. References

- Zwift Play encryption write-up: https://www.makinolo.com/blog/2023/10/08/connecting-to-zwift-play-controllers/
- zwiftboard (Click v2, MIT): https://github.com/thomaschampagne/zwiftboard
- zwift_click_handling (Click v1, MIT): https://github.com/jat255/zwift_click_handling
- BikeControl Click v2 notes: https://bikecontrol.app/blog/zwift-click-v2-with-other-trainer-apps/
- Tacx trainer protocol matrix (for a later Neo 2T revisit): https://developer.garmin.com/tacx-trainer/overview/
- FE-C over BLE (for a later Neo 2T revisit): https://github.com/jedla22/BleTrainerControl
- Web Bluetooth status: https://github.com/WebBluetoothCG/web-bluetooth/blob/main/implementation-status.md
- GATT blocklist: https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt
