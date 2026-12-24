# Changelog

What changed in each version of SimpleBikeTrainer. The app shows this file in Profile → Developer.

Versions are `0.MINOR.PATCH`: a milestone or a new feature raises MINOR, a fix or small change raises PATCH. Up to 0.21 the minor number is the milestone number from `docs/SPEC.md` §11 (milestones 15 and 18 are not built yet, so there is no 0.15 or 0.18).

Format: one `## <version> – <YYYY-MM-DD>` heading per version, newest first, with `### Added`, `### Changed` or `### Fixed` groups of `- ` bullets. The version at the top must match `package.json`; a test checks this.

## 0.29.2 – 2026-12-24

### Fixed

- The ride screen now fits smaller portrait and landscape displays. A compact header and panels leave more room for the map; power and heart-rate history share a chart with the elevation profile at the bottom, beside the ride controls in landscape. The map credit sits at the right edge, and the panels expand for more statistics.

## 0.29.1 – 2026-12-23

### Changed

- You ride a little faster for the same power: the rider sits more aerodynamically and the road is now very smooth asphalt. For example, 300 W on the flat gives about 40 km/h instead of 39 for a rider of 193 cm and 85 kg on an 8 kg bike. With virtual shifting, the same gear and cadence need a little less power than before.

## 0.29.0 – 2026-12-23

### Added

- 3D world: bridges. Where your route crosses a real bridge, you now ride over it, with railings, piers under high bridges and the valley or water below you. The road is drawn straight from one end of the bridge to the other, even if the route's elevation dips into the valley; grade and resistance still follow the route. Very short bridges are left out, and tunnels are not shown yet.

## 0.28.0 – 2026-12-23

### Added

- 3D world: the road now looks like the real one. Main roads are asphalt with a centre line, minor roads are narrower without one, and unpaved roads and tracks are gravel. The information comes from OpenStreetMap; where it doesn't say what the surface is, the app goes by the type of road. Only the look changes: speed and resistance stay the same.

## 0.27.1 – 2026-12-23

### Fixed

- When a device loses its connection and doesn't come back at once, a **Reconnect** button appears next to its circle in the top bar. One click opens the device list; the ride and the trainer target carry on.
- Automatic reconnect now also works long after pairing, if you turn on an experimental Chrome feature (see "Automatic reconnect" in the README). Without it, Chrome on the Mac can't find a device again once it was paired more than about 3 minutes ago.
- Zwift Click: the app now notices when its buttons may have stopped responding. After about a minute without a button press it restarts the connection, so the Click may be away for a few seconds. Without the Chrome feature above it shows the Reconnect button instead.
- The BLE log now also records when a device loses its connection, which makes dropouts easier to track down.

## 0.27.0 – 2026-12-22

### Added

- 3D world (experimental): the **3D** button now takes you into a stylised 3D world of your route, with a rider in front of you and the real hills around you. Houses, churches, lakes, rivers and woods stand where they really are, from OpenStreetMap. Press the button again for the map. It works on routes; Explore stays on the map. Bridges and tunnels are not shown yet.

### Changed

- The 3D world replaces the tilted 3D map, which is gone.

## 0.26.2 – 2026-12-22

### Changed

- The Strava segment panel now sits at the top beside the elevation profile instead of below it. The profile gets narrower while a segment is coming up, in progress or just finished, so the panel no longer covers more of the map. In a narrow window it still moves below the profile.

## 0.26.1 – 2026-12-21

### Fixed

- Rides uploaded to Strava now show their map on the Strava website too. Strava used to tag them "Indoor Cycling" and hide the map. Rides you uploaded before keep the tag: edit the activity on Strava and remove it there.

## 0.26.0 – 2026-12-21

### Added

- Energy estimate: the left panel now shows the calories you've burned in the ride and how many grams of carbs and fat they came from, with your carbs per hour above (after the first 5 minutes) to help you plan your fuelling. The estimate comes from your power and your FTP, so keep your FTP up to date in Profile → Rider.

### Changed

- The ERG target (or the simulated grade in manual shifting) now sits small next to the power at the top of the left panel.

## 0.25.0 – 2026-12-21

### Added

- 3D view: the new **3D** button next to the map orientation button tilts the map behind you, zooms in closer and shows hills and valleys in 3D, so you see the road ahead much like from a chase camera. Press it again for the flat map.

## 0.24.0 – 2026-12-21

### Added

- Lap overview: after your first lap (Z on the Zwift Click), the left side shows the lap you're riding with its time, average power and heart rate, and below it all earlier laps, newest first. During a workout the workout panel stays there; the laps come back when it ends.

## 0.23.0 – 2026-12-21

### Changed

- Bigger ride screen: the panels, elevation profile, shift bar and messages over the map are larger and easier to read from the saddle. The top bar stays the same.
- The elevation profile moved to the top of the screen, between the two data panels. Segment, junction and lap messages now appear just below it.
- The power and heart-rate chart now runs along the whole bottom edge of the map, shows the last 10 minutes, and has no panel or labels.
- The north-up / heading-up button moved below the right-hand panel.

## 0.22.0 – 2026-12-20

### Added

- Power and heart-rate chart of the last 5 minutes next to the elevation profile: power bars in your training-zone colours with a line at your FTP, heart rate as a red line.
- The elevation profile shows the next 2 km ahead of you (and the last 200 m behind) by default. Click it to switch to the whole route and back; your choice is remembered. On an out-and-back route the view follows you through the turnaround.

## 0.21.2 – 2026-12-20

### Added

- Version number, build and this changelog in Profile → Developer.

## 0.21.1 – 2026-12-19

### Fixed

- Zwift Click v2 connects again: SBT now uses the service `0xFC82` that the Click offers, with the older 128-bit service as fallback.
- Bluetooth errors after the device chooser are shown instead of hidden, and a device that failed its first connect is forgotten.

### Added

- The controller popover explains how to pair the Click (left pod first).
- The BLE log records connection steps and lists the services a device offers when one is missing.

## 0.21.0 – 2026-12-19

### Added

- Auto-pause: the ride pauses when you stop pedalling, coasting on descents and a virtual brake are taken into account, and it pauses at once when trainer data is missing.
- The trainer is released while auto-paused, and an on-screen notice shows the pause.
- Auto-pause can be turned on or off per rider.

## 0.20.0 – 2026-12-19

### Added

- First-start tutorial: welcome, about you and a guided Strava setup with highlighted elements; it can be skipped.
- Developer flags: `?debug` shows the simulated devices, `?tutorial` runs the tutorial again.

## 0.19.1 – 2026-12-19

### Added

- SBT is hosted on GitHub Pages and can be installed as an app (PWA) that opens offline.

## 0.19.0 – 2026-12-19

### Added

- Start and end a workout during a ride from the new Workouts tab.
- After a workout ends, the ride continues in manual shifting; lap marks at workout start and end.

## 0.17.0 – 2026-12-19

### Added

- Several riders per household: Switch user, "Who's riding?" and the rider's initials in the top bar.
- Each rider has their own data; the route library is shared.

## 0.16.0 – 2026-12-18

### Added

- Manual shifting: set the trainer's resistance yourself, with a three-way switch for free rides (Watt lock, Virtual, Manual).

## 0.14.0 – 2026-12-16

### Added

- Explore riding: choose your way at junctions, with a default direction and dead-end handling.

## 0.13.0 – 2026-12-16

### Added

- Explore mode: ride open roads from OpenStreetMap with elevation, starting at a point you pick on the map.

## 0.12.0 – 2026-12-16

### Added

- Live Strava segment overlay during the ride and segment results afterwards.

## 0.11.0 – 2026-12-16

### Added

- Starred Strava segments shown on the route map and elevation profile.

## 0.10.0 – 2026-12-16

### Added

- Strava segment sync that stays within the API read limits and resumes where it stopped.

## 0.9.0 – 2026-12-16

### Added

- Strava routes in the start dialog.

## 0.8.0 – 2026-12-16

### Added

- `.zwo` workouts with ERG control and a workout overlay, combinable with routes.

## 0.7.1 – 2026-12-16

### Changed

- New layout: a slim top bar with device circles, floating ride panels over the map and a profile overlay.
- Rider height now scales air resistance.

## 0.7.0 – 2026-12-16

### Added

- Upload rides to Strava.

## 0.6.0 – 2026-12-16

### Added

- Ride recording with crash-safe checkpoints, ride history and FIT export.

## 0.5.0 – 2026-12-16

### Added

- Zwift Click v2 (right pod) and keyboard controls.

## 0.4.0 – 2026-12-14

### Added

- Road physics and virtual shifting, tunable in JSON config.

## 0.3.0 – 2026-12-14

### Added

- Elite Direto XR over Bluetooth (FTMS), heart-rate strap and watt lock for free rides.

## 0.2.1 – 2026-12-14

### Changed

- A→B routes are ridden out and back instead of jumping back to the start.

## 0.2.0 – 2026-12-14

### Added

- GPX routes on a map with an elevation profile.

## 0.1.0 – 2026-12-14

### Added

- First version: simulated trainer and ride engine.
