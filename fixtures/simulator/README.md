# Simulator probe — 2026-11-27

Simulator `@evenrealities/evenhub-simulator` 0.9.5 (win32-x64), SDK `@evenrealities/even_hub_sdk` 0.0.16,
probe page `apps/glasses/probe.html`, driver `scripts/probe/simulator.mjs`.

Files:

- `probe-events.json` — every non-audio event the probe page saw, plus audio summaries, and the HTTP status of
  each automation input.
- `sdk-raw-input-envelopes.json` — the SDK's own `[EvenAppBridge]` log of the raw input envelopes.
- `probe-glasses.png` — glasses framebuffer from `GET /api/screenshot/glasses`.

## Observed

| Automation input | Envelope received | Notes |
| --- | --- | --- |
| `click` | `sysEvent {eventSource: 1}` | no `eventType` → CLICK (0); source 1 = `TOUCH_EVENT_FROM_GLASSES_R` |
| `double_click` | `sysEvent {eventType: 3, eventSource: 1}` | |
| `up` | `textEvent {containerID: 1, eventType: 1}` | SCROLL_TOP on the text container |
| `down` | `textEvent {containerID: 1, eventType: 2}` | SCROLL_BOTTOM |
| `long_press` | `sysEvent {eventType: 9}` | **no `eventSource`** |
| `long_press_release` | `sysEvent {eventType: 10}` | **no `eventSource`** |

- `createStartUpPageContainer` → `0` (success). `audioControl(true, AudioInputSource.Glasses)` → `true`.
- Audio: 3200-byte frames (100 ms of 16 kHz s16le mono), ~10 per second. `source: "glasses"`,
  `direction: null`, `speakerRole: "unknown"` on every frame. Real mic signal: 479,804 of 480,000 samples
  non-zero, peak 285 / 32767 (quiet room).
- `onDeviceStatusChanged` never fired (0 events), as the simulator README states.

## Consequences for the build

1. **Wear status** must come from the `SIMULATED SIGNAL` dev toggle in the simulator (planned).
2. **`speakerRole` is always `unknown`** in the simulator, so voice-gated features (`speakerRole === Self`)
   need the dev speaker toggle. The SDK also documents it as "App algorithm result; this is not a firmware
   identity assertion" — Glayr must not describe it as voice identity.
3. **Two-key confirm (ring + temple long press)** can't be exercised: long press carries no `eventSource`, and
   the automation API has no source parameter. Needs a simulated source in the dev panel, labelled
   `SIMULATED SIGNAL`.
4. The SDK logs raw PCM to the console on every audio frame — check for a way to turn this off before release.
