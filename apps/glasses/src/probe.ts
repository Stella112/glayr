/**
 * Phase 0 simulator probe (CLAUDE.md §11). Not part of the shipped app.
 * Logs a one-line JSON summary of every bridge event to the console, which the
 * simulator automation API exposes at GET /api/console.
 *
 * VERIFIED: node_modules/@evenrealities/even_hub_sdk/dist/index.d.ts (v0.0.16) —
 * waitForEvenAppBridge, onEvenHubEvent, onDeviceStatusChanged, audioControl(isOpen, source),
 * AudioInputSource.Glasses, AudioEvent{audioPcm,source,direction,speakerRole},
 * Sys_ItemEvent{eventType,eventSource}, createStartUpPageContainer, TextContainerProperty.
 */
import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  AudioInputSource,
} from '@evenrealities/even_hub_sdk';

const log = (kind: string, data: unknown) =>
  console.log(`PROBE ${JSON.stringify({ kind, t: Date.now(), data })}`);

const bridge = await waitForEvenAppBridge();
log('bridge', 'ready');

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [
      new TextContainerProperty({
        xPosition: 0,
        yPosition: 0,
        width: 576,
        height: 288,
        borderWidth: 0,
        borderColor: 5,
        paddingLength: 4,
        containerID: 1,
        containerName: 'main',
        content: 'GLAYR PROBE\nTap / hold / swipe\nLogging events',
        isEventCapture: 1,
      }),
    ],
  }),
);
log('createStartUpPageContainer', created);

bridge.onDeviceStatusChanged((status) => log('deviceStatus', status));

let audioFrames = 0;
let audioBytes = 0;
const roles: Record<string, number> = {};
const sizes: Record<string, number> = {};
let firstAudio: unknown = null;
let peak = 0;
let nonZeroSamples = 0;

bridge.onEvenHubEvent((event) => {
  if (event.audioEvent) {
    const a = event.audioEvent;
    audioFrames += 1;
    audioBytes += a.audioPcm.length;
    // s16le: peak absolute sample value, to tell real mic signal from silence.
    const view = new DataView(a.audioPcm.buffer, a.audioPcm.byteOffset, a.audioPcm.byteLength);
    for (let i = 0; i + 1 < view.byteLength; i += 2) {
      const s = Math.abs(view.getInt16(i, true));
      if (s > peak) peak = s;
      if (s > 0) nonZeroSamples += 1;
    }
    roles[String(a.speakerRole)] = (roles[String(a.speakerRole)] ?? 0) + 1;
    sizes[String(a.audioPcm.length)] = (sizes[String(a.audioPcm.length)] ?? 0) + 1;
    if (!firstAudio) {
      firstAudio = {
        bytes: a.audioPcm.length,
        source: a.source,
        direction: a.direction,
        speakerRole: a.speakerRole,
        first8: Array.from(a.audioPcm.slice(0, 8)),
      };
      log('audioFirst', firstAudio);
    }
    return;
  }
  // Non-audio events: log the envelope keys and the parsed fields.
  log('event', {
    keys: Object.keys(event).filter((k) => (event as Record<string, unknown>)[k] !== undefined),
    sysEvent: event.sysEvent ?? null,
    textEvent: event.textEvent ?? null,
    listEvent: event.listEvent ?? null,
    menuItemClickEvent: event.menuItemClickEvent ?? null,
  });
});

const audioOk = await bridge.audioControl(true, AudioInputSource.Glasses);
log('audioControl', audioOk);

setInterval(
  () => log('audioSummary', { audioFrames, audioBytes, roles, sizes, peak, nonZeroSamples }),
  2000,
);
