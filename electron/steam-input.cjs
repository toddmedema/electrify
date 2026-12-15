const fs = require("node:fs");
const path = require("node:path");
const { nativeLibraryPath } = require("./steam-native.cjs");

const MENU_ACTIONS = [
  "up",
  "down",
  "left",
  "right",
  "confirm",
  "back",
  "menu",
  "menuAlt",
];
// Gameplay keeps the menu's Back, but its Select/View button toggles the map layers,
// so it drops the menu's alternate menu action in favor of a dedicated select.
const ACTION_SETS = {
  Menu: MENU_ACTIONS,
  Gameplay: [
    ...MENU_ACTIONS.filter((action) => action !== "menuAlt"),
    "select",
    "pause",
    "speedUp",
    "speedDown",
    "panUp",
    "panDown",
    "panLeft",
    "panRight",
    "previousPane",
    "nextPane",
    "build",
    "previousChart",
    "nextChart",
  ],
};
// Steam configurations (including players' own layouts) reference these stable IDs.
const nativeActionName = (context, action) =>
  context === "Gameplay" && action === "select"
    ? "Gameplay_menuAlt"
    : `${context}_${action}`;
const DIRECTIONS = new Set(["up", "down", "left", "right"]);
const MAP_PAN = new Set(["panUp", "panDown", "panLeft", "panRight"]);
const STICKS = ["leftStick", "rightStick"];
const STICK_DEAD_ZONE = 0.12;
// Couch uses the bumpers for tabs and the triggers for speed. Keep the existing
// Steam action names and solo defaults, and route the matching glyphs per seat.
const COUCH_SHOULDER_ACTIONS = {
  speedDown: "previousPane",
  speedUp: "nextPane",
  previousPane: "speedDown",
  nextPane: "speedUp",
};
const couchAction = (action) =>
  Object.hasOwn(COUCH_SHOULDER_ACTIONS, action)
    ? COUCH_SHOULDER_ACTIONS[action]
    : action;
const VIBRATION_DECLARATION =
  "void SteamAPI_ISteamInput_TriggerVibration(void *, uint64_t, uint16_t, uint16_t)";
const VIBRATION_INTERVAL_MS = 180;
const ALL_CONTROLLERS = 0xffffffffffffffffn;

// Match the SteamInput006 flat ABI in the SDK bundled with steamworks.js 0.4.0.
// In particular, Init and RunFrame both take a bool, unlike the older web docs.
// https://github.com/Noxime/steamworks-rs/blob/fbb79635b06b4feea8261e5ca3e8ea3ef42facf9/steamworks-sys/lib/steam/public/steam/steam_api_flat.h
const INPUT_DECLARATIONS = {
  input: "void * SteamAPI_SteamInput_v006()",
  init: "bool SteamAPI_ISteamInput_Init(void *, bool)",
  shutdown: "bool SteamAPI_ISteamInput_Shutdown(void *)",
  manifest:
    "bool SteamAPI_ISteamInput_SetInputActionManifestFilePath(void *, const char *)",
  runFrame: "void SteamAPI_ISteamInput_RunFrame(void *, bool)",
  controllers:
    "int SteamAPI_ISteamInput_GetConnectedControllers(void *, void *)",
  actionSet:
    "uint64_t SteamAPI_ISteamInput_GetActionSetHandle(void *, const char *)",
  activate:
    "void SteamAPI_ISteamInput_ActivateActionSet(void *, uint64_t, uint64_t)",
  action:
    "uint64_t SteamAPI_ISteamInput_GetDigitalActionHandle(void *, const char *)",
  origins:
    "int SteamAPI_ISteamInput_GetDigitalActionOrigins(void *, uint64_t, uint64_t, uint64_t, void *)",
  label:
    "const char * SteamAPI_ISteamInput_GetStringForActionOrigin(void *, int)",
  glyph:
    "const char * SteamAPI_ISteamInput_GetGlyphPNGForActionOrigin(void *, int, int, uint32_t)",
};

function loadInputFunctions(
  library = require("koffi").load(nativeLibraryPath()),
  koffi = require("koffi"),
) {
  try {
    const api = Object.fromEntries(
      Object.entries(INPUT_DECLARATIONS).map(([key, declaration]) => [
        key,
        library.func(declaration),
      ]),
    );
    api.data = library.func(
      "SteamAPI_ISteamInput_GetDigitalActionData",
      koffi.struct({ bState: "bool", bActive: "bool" }),
      ["void *", "uint64_t", "uint64_t"],
    );
    try {
      api.analogHandle = library.func(
        "uint64_t SteamAPI_ISteamInput_GetAnalogActionHandle(void *, const char *)",
      );
      api.analogData = library.func(
        "SteamAPI_ISteamInput_GetAnalogActionData",
        koffi.struct({ eMode: "int", x: "float", y: "float", bActive: "bool" }),
        ["void *", "uint64_t", "uint64_t"],
      );
      api.analogOrigins = library.func(
        "int SteamAPI_ISteamInput_GetAnalogActionOrigins(void *, uint64_t, uint64_t, uint64_t, void *)",
      );
    } catch {
      // Keep digital bindings available if the installed SDK lacks analog support.
      api.analogData = undefined;
    }
    try {
      api.vibration = library.func(VIBRATION_DECLARATION);
    } catch {
      // An older Steam library can still provide controller input.
    }
    return api;
  } catch {
    // Controller support is optional, including when an older SDK is installed.
    return null;
  }
}

function validateInputContext(context) {
  if (context !== "Menu" && context !== "Gameplay")
    throw new Error("Invalid Steam Input context");
  return context;
}

function readGlyph(filename) {
  // Only main supplies this SDK-returned path; the renderer cannot request files.
  if (!filename || !path.isAbsolute(filename)) return undefined;
  try {
    if (fs.statSync(filename).size > 128 * 1024) return undefined;
    const data = fs.readFileSync(filename);
    if (!data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
      return undefined;
    return `data:image/png;base64,${data.toString("base64")}`;
  } catch {
    return undefined;
  }
}

class SteamInput {
  constructor(api, manifest, publish, onError = () => {}, now = Date.now) {
    this.api = api;
    this.publish = publish;
    this.onError = onError;
    this.now = now;
    this.context = "Menu";
    this.enabled = false;
    this.controllers = new Map();
    this.deviceContexts = new Map();
    this.connectedHandles = [];
    this.vibrations = new Map();
    this.sets = new Map();
    this.handles = new Map();
    this.analogHandles = new Map();
    this.glyphCache = new Map();
    this.frame = { connected: false, actions: [], glyphs: {} };
    if (!api) return;
    this.input = api.input();
    if (!this.input || !api.init(this.input, true)) return;
    this.initialized = true;
    try {
      if (!api.manifest(this.input, manifest))
        throw new Error("Steam Input action manifest unavailable");
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  start() {
    if (!this.initialized || this.timer) return;
    this.timer = setInterval(() => this.poll(), 1000 / 30);
    this.timer.unref();
  }

  setEnabled(enabled) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.stopAllVibration();
    // A button held over an overlay, focus change or quit cannot activate on return.
    for (const state of this.controllers.values()) state.armed = false;
  }

  setContext(context) {
    validateInputContext(context);
    if (this.context !== context) {
      this.context = context;
      this.controllers.clear();
      this.glyphController = undefined;
      this.nextGlyphRefresh = 0;
      this.glyphsNeedRefresh = true;
      this.glyphs = {};
      this.frame = { ...this.frame, glyphs: {} };
    }
    return { ...this.frame, actions: [] };
  }

  setDeviceMode(enabled) {
    this.deviceMode = enabled;
    if (!enabled) this.stopAllVibration();
    for (const state of this.controllers.values()) {
      state.armed = false;
      state.glyphAt = 0;
    }
  }

  setDevicePublisher(publish) {
    this.devicePublisher = publish;
    this.deviceSnapshots = new Map();
  }

  setDeviceContext(id, context) {
    validateInputContext(context);
    if (typeof id !== "string" || !/^\d+$/.test(id))
      return { connected: false, actions: [], glyphs: {} };
    const controller = BigInt(id);
    if (this.deviceContexts.get(controller) !== context) {
      this.deviceContexts.set(controller, context);
      this.controllers.delete(controller);
    }
    return {
      connected: this.connectedHandles.includes(controller),
      actions: [],
      glyphs: this.controllers.get(controller)?.glyphs ?? {},
    };
  }

  releaseDevice(id) {
    this.stopVibration(id);
    if (typeof id !== "string" || !/^\d+$/.test(id)) return;
    const state = this.controllers.get(BigInt(id));
    if (state) {
      state.armed = false;
      state.held.clear();
    }
  }

  supportsVibration() {
    return !!this.initialized && typeof this.api.vibration === "function";
  }

  /** Steam routes to the same opaque 64-bit handle used to sample the device. */
  vibrate(id, cue) {
    const duration = cue === "confirm" ? 35 : cue === "milestone" ? 70 : 0;
    if (
      !duration ||
      !this.enabled ||
      !this.deviceMode ||
      !this.supportsVibration()
    )
      return false;
    const handle = this.connectedHandles.find((item) => String(item) === id);
    const now = this.now();
    if (
      handle === undefined ||
      now - (this.vibrations.get(id)?.at ?? -Infinity) < VIBRATION_INTERVAL_MS
    )
      return false;
    this.stopVibration(id);
    try {
      this.api.vibration(this.input, handle, 8000, 12000);
    } catch {
      // Vibration is optional even when controller input continues to work.
      return false;
    }
    this.vibrations.set(id, {
      handle,
      at: now,
      timer: setTimeout(() => this.stopVibration(id), duration).unref(),
    });
    return true;
  }

  stopVibration(id) {
    const pulse = this.vibrations.get(id);
    if (!pulse?.timer) return;
    clearTimeout(pulse.timer);
    pulse.timer = undefined;
    try {
      this.api.vibration(this.input, pulse.handle, 0, 0);
    } catch {
      // A disconnected or unsupported controller may ignore the reset.
    }
  }

  stopAllVibration() {
    for (const id of this.vibrations.keys()) this.stopVibration(id);
  }

  handle(cache, name, getter) {
    if (!cache.has(name)) {
      const handle = getter(this.input, name);
      // Bindings can still be loading when Steam Input starts. Retry missing handles.
      if (handle) {
        cache.set(name, handle);
        this.glyphsNeedRefresh = true;
      }
      return handle;
    }
    return cache.get(name);
  }

  readSticks(controller, context) {
    const sticks = {};
    let navigationStickAvailable = false;
    if (context !== "Gameplay" || !this.api.analogData)
      return { sticks, navigationStickAvailable };
    for (const stick of STICKS) {
      const handle = this.handle(
        this.analogHandles,
        `${context}_${stick}`,
        this.api.analogHandle,
      );
      if (!handle) continue;
      const { bActive, x, y } = this.api.analogData(
        this.input,
        controller,
        handle,
      );
      if (stick === "leftStick") navigationStickAvailable = !!bActive;
      const length = Math.hypot(x, y);
      if (bActive && Number.isFinite(length) && length >= STICK_DEAD_ZONE) {
        const divisor = Math.max(1, length);
        sticks[stick] = { x: x / divisor, y: -y / divisor };
      }
    }
    return { sticks, navigationStickAvailable };
  }

  /** Convert an optional SDK failure into one disconnected frame, then stop polling safely. */
  poll() {
    if (!this.initialized) return;
    try {
      this.readFrame();
    } catch (error) {
      this.devicePublisher?.(
        this.connectedHandles.map((handle) => ({
          id: String(handle),
          connected: false,
          disconnected: true,
          actions: [],
          glyphs: {},
        })),
      );
      if (this.frame.connected)
        this.publish({
          connected: false,
          disconnected: true,
          actions: [],
          glyphs: {},
        });
      this.frame = { connected: false, actions: [], glyphs: {} };
      this.dispose();
      this.onError(error);
    }
  }

  /**
   * Sample independent controller contexts with release-before-activation barriers.
   * Publish action edges/repeats and presence changes; serialize PNG glyphs only on throttled origin refresh.
   */
  readFrame() {
    const { api, input } = this;
    api.runFrame(input, true);
    const buffer = Buffer.alloc(16 * 8);
    const count = api.controllers(input, buffer);
    if (!Number.isInteger(count) || count < 0 || count > 16)
      throw new Error("Invalid Steam Input controller count");
    const handles = Array.from({ length: count }, (_, index) =>
      buffer.readBigUInt64LE(index * 8),
    ).filter((handle) => handle !== 0n && handle !== ALL_CONTROLLERS);
    const removed = this.connectedHandles.filter(
      (handle) => !handles.includes(handle),
    );
    const disconnected = removed.length > 0;
    for (const handle of removed) {
      const id = String(handle);
      this.stopVibration(id);
      this.vibrations.delete(id);
    }
    this.connectedHandles = handles;
    for (const handle of this.controllers.keys())
      if (!handles.includes(handle)) this.controllers.delete(handle);
    const actionSet = this.handle(this.sets, this.context, api.actionSet);
    const actions = new Set();
    let sticks;
    let navigationStickAvailable;
    let stickInputChanged = false;
    let horizontalInputChanged = false;
    let heldHorizontal = 0;
    const deviceFrames = [];
    const snapshot = new Map();
    const now = this.now();
    for (const controller of handles) {
      const context = this.deviceContexts.get(controller) ?? this.context;
      const deviceSet = this.handle(this.sets, context, api.actionSet);
      const deviceActions = new Set();
      let state = this.controllers.get(controller);
      if (!state) {
        state = { armed: false, held: new Map(), glyphKey: "" };
        this.controllers.set(controller, state);
        snapshot.set(String(controller), { glyphKey: "", confirmHeld: false });
        if (deviceSet) api.activate(input, controller, deviceSet);
        deviceFrames.push({
          id: String(controller),
          connected: true,
          actions: [],
          glyphs: {},
        });
        // Activate before the next RunFrame, so the first read sees the new set.
        continue;
      }
      if (!deviceSet) continue;
      api.activate(input, controller, deviceSet);
      let active = false;
      let held = false;
      let confirmHeld = false;
      let dpadHorizontal = 0;
      const { sticks: sampledSticks, navigationStickAvailable: available } =
        this.readSticks(controller, context);
      const moving = Object.keys(sampledSticks).length > 0;
      for (const action of ACTION_SETS[context]) {
        const handle = this.handle(
          this.handles,
          nativeActionName(context, action),
          api.action,
        );
        if (!handle) continue;
        const data = api.data(input, controller, handle);
        active ||= data.bActive;
        const pressed = data.bActive && data.bState;
        held ||= pressed;
        if (pressed && action === "left") dpadHorizontal--;
        if (pressed && action === "right") dpadHorizontal++;
        if (action === "confirm")
          confirmHeld = pressed && this.enabled && state.armed;
        const repeatAt = state.held.get(action);
        if (
          pressed &&
          this.enabled &&
          state.armed &&
          (!disconnected || !!this.deviceMode) &&
          (repeatAt === undefined ||
            MAP_PAN.has(action) ||
            (DIRECTIONS.has(action) && now >= repeatAt))
        ) {
          actions.add(action);
          deviceActions.add(this.deviceMode ? couchAction(action) : action);
          this.glyphController = controller;
          state.held.set(action, now + (repeatAt === undefined ? 400 : 120));
        } else if (!pressed) state.held.delete(action);
      }
      const accepting =
        this.enabled && state.armed && (!disconnected || this.deviceMode);
      const stickSample = accepting ? sampledSticks : {};
      const horizontal = accepting ? dpadHorizontal : 0;
      if (context === "Gameplay" && (deviceActions.size || horizontal))
        navigationStickAvailable = available;
      horizontalInputChanged ||= !!horizontal || !!state.horizontal;
      if (horizontal) heldHorizontal = horizontal;
      const motion = !!accepting && moving;
      const motionSample =
        motion || state.moving || horizontal || state.horizontal;
      stickInputChanged ||= motion || !!state.moving;
      if (motion) {
        sticks = stickSample;
        this.glyphController = controller;
      }
      state.moving = motion;
      state.horizontal = horizontal;
      if (!this.enabled || (disconnected && !this.deviceMode))
        state.armed = false;
      else if (active && !held && !moving) state.armed = true;
      if (now >= (state.glyphAt ?? 0)) {
        const glyphs = this.readGlyphs(
          controller,
          deviceSet,
          context,
          this.deviceMode,
        );
        // PNG payloads are serialized only on this throttled origin refresh.
        const key = JSON.stringify(glyphs);
        if (key !== state.glyphKey) {
          state.glyphs = glyphs;
          state.glyphKey = key;
        }
        state.glyphAt = now + 1000;
      }
      snapshot.set(String(controller), {
        glyphKey: state.glyphKey,
        confirmHeld,
        samplingMotion: motion || !!horizontal,
      });
      deviceFrames.push({
        id: String(controller),
        connected: true,
        actions: [...deviceActions],
        ...(deviceActions.size || motionSample ? { context } : {}),
        ...(context === "Gameplay"
          ? { sticks: stickSample, navigationStickAvailable: available }
          : {}),
        ...(horizontal || motionSample ? { dpadHorizontal: horizontal } : {}),
        ...(confirmHeld ? { confirmHeld } : {}),
        glyphs: state.glyphs ?? {},
      });
    }
    if (this.devicePublisher) {
      for (const id of this.deviceSnapshots.keys())
        if (!handles.some((handle) => String(handle) === id))
          deviceFrames.push({
            id,
            connected: false,
            disconnected: true,
            actions: [],
            glyphs: {},
          });
      if (
        deviceFrames.some(
          (frame) =>
            frame.actions.length ||
            (frame.sticks && Object.keys(frame.sticks).length) ||
            frame.dpadHorizontal ||
            this.deviceSnapshots.get(frame.id)?.samplingMotion,
        ) ||
        snapshot.size !== this.deviceSnapshots.size ||
        [...snapshot].some(([id, frame]) => {
          const previous = this.deviceSnapshots.get(id);
          return (
            previous?.glyphKey !== frame.glyphKey ||
            previous?.confirmHeld !== frame.confirmHeld
          );
        })
      )
        this.devicePublisher(deviceFrames);
      this.deviceSnapshots = snapshot;
    }
    const glyphController = handles.includes(this.glyphController)
      ? this.glyphController
      : handles[0];
    if (
      now >= (this.nextGlyphRefresh ?? 0) ||
      this.glyphsNeedRefresh ||
      glyphController !== this.previousGlyphController
    ) {
      const glyphs = this.readGlyphs(glyphController, actionSet);
      // PNG data can be large; compare it only on the throttled origin refresh.
      if (JSON.stringify(glyphs) !== JSON.stringify(this.glyphs))
        this.glyphs = glyphs;
      this.glyphsNeedRefresh = false;
      this.previousGlyphController = glyphController;
      this.nextGlyphRefresh = now + 1000;
    }
    const next = {
      connected: handles.length > 0,
      actions: [],
      glyphs: this.glyphs ?? {},
    };
    const changed =
      next.connected !== this.frame.connected ||
      next.glyphs !== this.frame.glyphs;
    this.frame = next;
    if (
      actions.size ||
      stickInputChanged ||
      horizontalInputChanged ||
      disconnected ||
      changed
    ) {
      this.publish({
        ...this.frame,
        actions: [...actions],
        ...(actions.size || stickInputChanged || horizontalInputChanged
          ? { context: this.context }
          : {}),
        ...(navigationStickAvailable === undefined
          ? {}
          : { navigationStickAvailable }),
        ...(stickInputChanged ? { sticks: sticks ?? {} } : {}),
        ...(horizontalInputChanged ? { dpadHorizontal: heldHorizontal } : {}),
        ...(disconnected ? { disconnected: true } : {}),
      });
    }
  }

  readGlyphs(controller, actionSet, context = this.context, couch = false) {
    if (!controller || !actionSet) return {};
    const glyphs = {};
    const analogActions =
      context === "Gameplay" && this.api.analogOrigins ? STICKS : [];
    for (const action of [...ACTION_SETS[context], ...analogActions]) {
      const analog = analogActions.includes(action);
      const handle = (analog ? this.analogHandles : this.handles).get(
        nativeActionName(context, action),
      );
      if (!handle) continue;
      const origins = Buffer.alloc(8 * 4);
      const originsFor = analog ? this.api.analogOrigins : this.api.origins;
      const count = originsFor(
        this.input,
        controller,
        actionSet,
        handle,
        origins,
      );
      if (count < 1 || count > 8) continue;
      const origin = origins.readInt32LE(0);
      if (!origin) continue;
      const label = this.api.label(this.input, origin)?.slice(0, 128);
      if (!label) continue;
      if (!this.glyphCache.has(origin)) {
        // Medium PNG, dark backing with neutral white symbols (SDK flags 0x2 | 0x10).
        // The default transparent white outlines disappear against the light palette.
        const image = readGlyph(this.api.glyph(this.input, origin, 1, 0x12));
        if (image) {
          if (this.glyphCache.size >= 128)
            this.glyphCache.delete(this.glyphCache.keys().next().value);
          this.glyphCache.set(origin, image);
        }
      }
      const image = this.glyphCache.get(origin);
      glyphs[couch ? couchAction(action) : action] = {
        label,
        ...(image ? { image } : {}),
      };
    }
    return glyphs;
  }

  dispose() {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.initialized) {
      this.stopAllVibration();
      this.vibrations.clear();
      this.initialized = false;
      try {
        this.api.shutdown(this.input);
      } catch {
        // Steam may have exited before the game.
      }
    }
  }
}

module.exports = {
  SteamInput,
  ACTION_SETS,
  INPUT_DECLARATIONS,
  loadInputFunctions,
  validateInputContext,
  readGlyph,
};
