# CLAUDE.md

SimpleBikeTrainer (SBT): a browser-based indoor cycling app (Web Bluetooth, map view of GPX routes, ERG workouts, virtual shifting). The full agreed design is in `docs/SPEC.md`: read it before starting any milestone. Don't change product decisions in the spec on your own; ask.

## Ground rules

- **English** everywhere: UI, code, comments, docs, commits.
- Target runtime: Chrome / Edge desktop only. Web Bluetooth is assumed; no polyfills for other browsers.
- Stack: Vite + TypeScript (strict) + React, MapLibre GL, Dexie, Vitest, Garmin FIT JS SDK.
- **No backend.** Everything persists in IndexedDB.

## Architecture

- Domain logic (ride engine, physics, route geometry, workouts, recording, protocol parsing, file formats) is **plain TypeScript with no React imports** and is unit tested in Node.
- React is only the view layer. It subscribes to engine state; it does not own ride logic.
- Hardware sits behind interfaces (`Trainer`, `HeartRateMonitor`, `Controller`). Every interface has a **simulated implementation**, used by default in dev and in tests.
- Protocol code is split into pure **encode/decode** functions (tested against byte fixtures) and thin Web Bluetooth transport adapters.
- Tunables (physics constants, smoothing, thresholds) live in JSON config, never as magic numbers in code. The button mapping is config too.

## Testing

- You cannot use real hardware. Make logic testable without it; the author tests on real devices after each milestone.
- Every parser/encoder gets fixture-based tests. Real captures from the BLE recorder go into `test/fixtures/`.
- Run `npm test` and `npm run typecheck` before declaring work done.

## Workflow

- One milestone (see SPEC §11) per branch. Keep scope to that milestone.
- Commit only when the author asks.
- **Version and changelog in every PR to `main`:** bump `version` in `package.json` (`npm version <x.y.z> --no-git-tag-version`) and add a matching entry at the top of `CHANGELOG.md` in the same branch, before it is merged. A milestone or new feature raises MINOR, a fix or small change raises PATCH; 1.0.0 is the author's call. Write entries for riders, not as commit messages. A test fails if the two versions differ. Format: see the top of `CHANGELOG.md`.

## Hardware facts (verified 2026-12)

- **Elite Direto XR:** FTMS (`0x1826`) control: ERG + simulation; max 24 % grade; single BLE connection; ERG step response ~3–4 s.
- **Elite Avanti** (advertises as "AVANTI COG"): the author's second trainer, same FTMS driver; ERG ridden 2026-12-22.
- **Tacx Neo 2T:** out of scope for now (dropped 2026-12-16, see SPEC §1). Don't implement FE-C.
- **Heart rate:** standard HRS `0x180D`.
- **Zwift Click v2:** use the **right pod only** (+, A, B, Y, Z). Left pod is server-locked by Zwift; do **not** implement the unlock (needs Zwift's private server API). Connect via the left pod (BLE endpoint). Service `0xFC82` (verified 2026-12-19 on the left pod; `00000001-19ca-4651-86e5-fa29dcdd09d1` per zwiftboard is the fallback); Async `…0002` notify, SyncRX `…0003` write, SyncTX `…0004` indicate. Plaintext "RideOn" handshake; v2 button frame type `0x23`, protobuf field 1 bitmap, 0 = pressed. Manufacturer ID `0x094A`. Button bitmasks (zwiftboard): A 0x10, B 0x20, Y 0x40, Z 0x80, + 0x1000.
- Web Bluetooth: `startNotifications()` works despite `0x2902` being write-blocked. Add the Zwift service UUID to `optionalServices`.

## Licensing (MIT project)

- Write original code. Only MIT sources may be copied, with their notice kept: `jat255/zwift_click_handling`, `thomaschampagne/zwiftboard`.
- **Never copy** from OpenBikeControl/bikecontrol (non-commercial licence), `cagnulein/qdomyos-zwift` (GPL-3.0), `dvmarinoff/Auuki` (AGPL-3.0) or `ajchellew/zwiftplay` (no licence). Reading them to understand the protocol is fine.
- Sample routes and workouts that ship with the app must be self-made.
