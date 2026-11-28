/**
 * Glayr glasses app — a thin client (CLAUDE.md §5): render the screen the server sends, forward input and
 * presence. No exchange key or token ever reaches this code.
 *
 * VERIFIED: node_modules/@evenrealities/even_hub_sdk/dist/index.d.ts (0.0.16): waitForEvenAppBridge,
 *   createStartUpPageContainer, TextContainerProperty, textContainerUpgrade, onEvenHubEvent, onDeviceStatusChanged
 *   (DeviceStatus.isWearing?), OsEventTypeList (CLICK 0, SCROLL_TOP 1, SCROLL_BOTTOM 2, DOUBLE_CLICK 3,
 *   LONG_PRESS 9, LONG_PRESS_RELEASE 10), EventSourceType (1 glasses R, 2 ring, 3 glasses L),
 *   setLocalStorage/getLocalStorage, shutDownPageContainer(exitMode).
 * VERIFIED: fixtures/simulator/ — a tap arrives with no eventType (CLICK = 0 omitted on the wire); swipes arrive on
 *   textEvent; long press arrives with no eventSource in the simulator.
 */
import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
  EventSourceType,
  AudioInputSource,
  AppLocationAccuracy,
} from '@evenrealities/even_hub_sdk';
import {
  copy,
  encodeAudioFrame,
  PRESENCE_INTERVAL_MS,
  type SpeakerRole,
  type GlassesToServer,
  type InputAction,
  type InputSource,
  type Lines,
  type ServerToGlasses,
} from '@glayr/shared';

const SERVER_WS: string = import.meta.env.VITE_GLAYR_WS ?? 'ws://127.0.0.1:8787/ws';
const SESSION_KEY = 'glayr.sessionId';
const CONTAINER = { id: 1, name: 'glayr' } as const;

const status = document.getElementById('app');
const setStatus = (s: string) => {
  if (status) status.textContent = s;
};

const bridge = await waitForEvenAppBridge();

await bridge.createStartUpPageContainer(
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
        paddingLength: 8,
        containerID: CONTAINER.id,
        containerName: CONTAINER.name,
        content: copy.connecting().join('\n'),
        isEventCapture: 1,
      }),
    ],
  }),
);

let shown = '';
let currentScreen = 'PAIR';
function render(lines: Lines): void {
  const content = lines.join('\n');
  if (content === shown) return;
  shown = content;
  void bridge.textContainerUpgrade(
    new TextContainerUpgrade({ containerID: CONTAINER.id, containerName: CONTAINER.name, content }),
  );
  setStatus(`Glayr · ${currentScreen}\n${content}`);
}

// ── presence ───────────────────────────────────────────────────────────────────────────────────────────
// The simulator never emits device status (Phase 0), so isWearing stays null and the server falls back to the
// SIMULATED SIGNAL from the dev panel. On real glasses onDeviceStatusChanged supplies it.
let deviceWearing: boolean | null = null;
bridge.onDeviceStatusChanged((s) => {
  if (typeof s.isWearing === 'boolean') {
    const changed = s.isWearing !== deviceWearing;
    deviceWearing = s.isWearing;
    if (changed) sendPresence();
  }
});

// ── server link ────────────────────────────────────────────────────────────────────────────────────────
let ws: WebSocket | undefined;
let retryMs = 1000;
/** P1-4: the mic is on only while the server asks for it (an SOS word exists and speech-to-text is set up). */
let micOn = false;

function setMic(on: boolean): void {
  if (on === micOn) return;
  micOn = on;
  // VERIFIED: node_modules/@evenrealities/even_hub_sdk/dist/index.d.ts — audioControl(isOpen, source?)
  void bridge.audioControl(on, AudioInputSource.Glasses).catch(() => {
    micOn = false;
  });
}

function send(msg: GlassesToServer): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function sendPresence(): void {
  send({
    type: 'presence',
    isWearing: deviceWearing,
    source: deviceWearing === null ? 'none' : 'device',
    ts: Date.now(),
  });
}

async function connect(): Promise<void> {
  const saved = (await bridge.getLocalStorage(SESSION_KEY).catch(() => '')) || undefined;
  ws = new WebSocket(SERVER_WS);
  ws.onopen = () => {
    retryMs = 1000;
    send(saved ? { type: 'hello', sessionId: saved } : { type: 'hello' });
    sendPresence();
  };
  ws.onmessage = (ev) => {
    let msg: ServerToGlasses;
    try {
      msg = JSON.parse(String(ev.data)) as ServerToGlasses;
    } catch {
      return;
    }
    if (msg.type === 'session') {
      void bridge.setLocalStorage(SESSION_KEY, msg.sessionId);
    } else if (msg.type === 'screen') {
      currentScreen = msg.screen;
      render(msg.lines);
    } else if (msg.type === 'mic') {
      setMic(msg.on);
    } else if (msg.type === 'locate') {
      // SOS only. VERIFIED: even_hub_sdk index.d.ts getAppLocation(options?) → AppLocation | null
      // (latitude, longitude, accuracy?); "location" permission in app.json.
      const requestId = msg.requestId;
      void bridge
        .getAppLocation({ accuracy: AppLocationAccuracy.High, timeoutMs: 5000 })
        .then((loc) =>
          send(
            loc
              ? {
                  type: 'location',
                  requestId,
                  available: true,
                  lat: loc.latitude,
                  lon: loc.longitude,
                  ...(loc.accuracy !== undefined ? { accuracyM: loc.accuracy } : {}),
                }
              : { type: 'location', requestId, available: false },
          ),
        )
        .catch(() => send({ type: 'location', requestId, available: false }));
    }
  };
  ws.onclose = () => {
    setMic(false); // never keep listening without the server
    render(copy.offline());
    setTimeout(() => void connect(), retryMs);
    retryMs = Math.min(retryMs * 2, 15_000);
  };
}
void connect();
setInterval(sendPresence, PRESENCE_INTERVAL_MS);

// ── input ──────────────────────────────────────────────────────────────────────────────────────────────
// CLICK_EVENT is 0 and omitted on the wire, so the default is resolved inside the envelope check
// (pattern from the official template).
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null;
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT;
}

function sourceOf(src: EventSourceType | undefined): InputSource {
  if (src === EventSourceType.TOUCH_EVENT_FROM_RING) return 'ring';
  if (
    src === EventSourceType.TOUCH_EVENT_FROM_GLASSES_R ||
    src === EventSourceType.TOUCH_EVENT_FROM_GLASSES_L
  ) {
    return 'temple';
  }
  return 'unknown';
}

const ACTIONS: Partial<Record<OsEventTypeList, InputAction>> = {
  [OsEventTypeList.CLICK_EVENT]: 'tap',
  [OsEventTypeList.DOUBLE_CLICK_EVENT]: 'double_tap',
  [OsEventTypeList.SCROLL_TOP_EVENT]: 'up',
  [OsEventTypeList.SCROLL_BOTTOM_EVENT]: 'down',
  [OsEventTypeList.LONG_PRESS_EVENT]: 'long_press',
  [OsEventTypeList.LONG_PRESS_RELEASE_EVENT]: 'long_press_release',
};

bridge.onEvenHubEvent((event) => {
  if (event.audioEvent) {
    // VERIFIED (same .d.ts): AudioEvent { audioPcm: Uint8Array; speakerRole: "self" | "other" | "unknown" }.
    // 16 kHz s16le mono, ~100 ms per frame (fixtures/simulator). Sent as one binary frame, never stored here.
    const a = event.audioEvent;
    if (micOn && ws && ws.readyState === WebSocket.OPEN) {
      const r = String(a.speakerRole);
      const role: SpeakerRole = r === 'self' || r === 'other' ? r : 'unknown';
      ws.send(encodeAudioFrame(role, a.audioPcm));
    }
    return;
  }
  const sysType = eventTypeOf(event.sysEvent);
  const textType = eventTypeOf(event.textEvent);

  if (
    sysType === OsEventTypeList.SYSTEM_EXIT_EVENT ||
    sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT
  ) {
    ws?.close();
    return;
  }
  if (
    sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT ||
    sysType === OsEventTypeList.FOREGROUND_EXIT_EVENT
  ) {
    return;
  }

  // Double tap on the root screens exits the app (template rule: users must always be able to leave).
  const type = sysType ?? textType;
  if (type === null) return;
  if (
    type === OsEventTypeList.DOUBLE_CLICK_EVENT &&
    (currentScreen === 'HOME' || currentScreen === 'PAIR')
  ) {
    void bridge.shutDownPageContainer(1);
    return;
  }
  const action = ACTIONS[type];
  if (!action) return;
  send({ type: 'input', action, source: sourceOf(event.sysEvent?.eventSource), ts: Date.now() });
});
