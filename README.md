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

Open the app in Chrome or Edge, pick **Bluetooth** on the Trainer, Heart rate or Controller tile and choose the device in the browser's dialog. The dev server on `localhost` counts as a secure context, so Web Bluetooth works without HTTPS. The **BLE log** panel records raw packets; download it to turn real captures into test fixtures (`test/fixtures/`).

The controller is a Zwift Click v2 (right pod: + / B shift or change watts, A watt lock, Y map orientation, Z lap). Keyboard: ↑/↓ = + / B, W = watt lock, Space = pause. The mapping is in `src/config/buttons.json`.

Tunables live in `src/config/*.json` (physics, virtual shifting, drivetrains, buttons, ride engine, simulator, route smoothing, map). Edit and reload to tune the ride feel.

Map tiles come from the [OpenStreetMap](https://www.openstreetmap.org/copyright) tile servers; please respect their [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## License

MIT, see [LICENSE](LICENSE).

FIT files are written with Garmin's [FIT JavaScript SDK](https://www.npmjs.com/package/@garmin/fitsdk), which is not MIT-licensed: it is covered by Garmin's FIT Protocol License (see `node_modules/@garmin/fitsdk/LICENSE.txt`). It is a dependency, not part of this repository's code.
