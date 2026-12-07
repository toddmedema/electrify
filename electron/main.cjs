const {
  app,
  BrowserWindow,
  WebContentsView,
  MessageChannelMain,
  dialog,
  ipcMain,
  protocol,
  powerMonitor,
  screen,
  session,
  shell,
  utilityProcess,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  APP_URL,
  isAppUrl,
  resolveAsset,
  trustedSender,
  normalizeDisplay,
  resolutionsFor,
  validateBoard,
  validateScore,
} = require("./runtime.cjs");
const { atomicWrite, readJson, DesktopSaveStore } = require("./storage.cjs");
const { CouchViews } = require("./couch.cjs");
const { coopRelayUrl } = require("./coop-relay-url.cjs");
const { LocalCoopSaveClient } = require("./local-coop-save-client.cjs");
const { SteamService } = require("./steam.cjs");
const {
  createSteamCrossplayApi,
  trustedCrossplaySender,
} = require("./crossplay-api.cjs");
const {
  loadSteamCrossplayFunctions,
  observeSteamInvites,
  withSteamWebTicket,
} = require("./steam-crossplay.cjs");
const { reserveSteamOverlayHotkey } = require("./steam-overlay.cjs");
const { submitFeedback } = require("./feedback.cjs");
const { openExternalUrl } = require("./external.cjs");
const { SteamMultiplayer, lobbyFromArgs } = require("./steam-multiplayer.cjs");
const { ModStore } = require("./mods.cjs");
const { SteamWorkshop } = require("./steam-workshop.cjs");
const {
  applyConfirmedDisplay,
  createDisplayQueue,
  showWithConfirmedDisplay,
} = require("./display.cjs");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "electrify",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
app.enableSandbox();
app.name = "Electrify";

const profile =
  process.argv
    .find((argument) => argument.startsWith("--electrify-profile="))
    ?.slice("--electrify-profile=".length) ||
  (!app.isPackaged && process.env.ELECTRIFY_USER_DATA_DIR);
if (profile) {
  if (!path.isAbsolute(profile))
    throw new Error("The desktop profile must be an absolute path");
  app.setPath("userData", profile);
}
let config = { mode: "offline" };
const configPath = path.join(app.getAppPath(), "desktop-config.json");
if (fs.existsSync(configPath)) config = readJson(configPath);
else if (!app.isPackaged && process.env.STEAM_APP_ID)
  config = { mode: "steam", appId: Number(process.env.STEAM_APP_ID) };
if (
  !["steam", "offline"].includes(config.mode) ||
  (config.mode === "steam" &&
    (!Number.isSafeInteger(config.appId) ||
      config.appId <= 0 ||
      config.appId > 2147483647))
)
  throw new Error("A Steam build needs its real Steam App ID");

reserveSteamOverlayHotkey(app, config.mode === "steam");

// Take the lock before Steam starts: a second launch must not initialize the SDK, replace
// the running game's rich presence, or clear it again while it exits.
const primaryInstance = app.requestSingleInstanceLock();
const steam = new SteamService();
let crossplay;
let confirmedInvite;
let stopSteamInvites;
let modStore;
let workshop;

if (primaryInstance)
  steam.initialize(
    app,
    config,
    !app.isPackaged &&
      (process.env.ELECTRIFY_TEST === "1" ||
        process.env.ELECTRIFY_OFFLINE === "1"),
  );
let window;
let saves;
let couch;
let localSaves;
let couchTextRequest;
let preferences;
let quitting = false;
let finalizingQuit = false;
let quitRequested = false;
let quitTimer;
let rendererReady = false;
let power = { phase: "awake", generation: 0 };
let rendererCrashed = false;
let quitWarningOpen = false;
let resizeTimer;
let displayUpdating = false;
let manualResize = false;
const preferenceFile = path.join(app.getPath("userData"), "display.json");
const root = path.join(app.getAppPath(), "build");

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".csv": "text/csv; charset=utf-8",
  ".bin": "application/octet-stream",
  ".ico": "image/x-icon",
};

function contentPolicy(relay) {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .filter((match) => match[1].trim())
    .map(
      (match) =>
        `'sha256-${crypto.createHash("sha256").update(match[1]).digest("base64")}'`,
    );
  return `default-src 'self'; script-src 'self' ${hashes.join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' blob: https://electrifygame.com/package.json${relay ? ` ${relay.origin}` : ""}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-src 'none'; form-action 'none'`;
}

function state() {
  const display = window
    ? screen.getDisplayMatching(window.getBounds())
    : screen.getPrimaryDisplay();
  return {
    power: { ...power },
    display: {
      ...preferences,
      resolutions: resolutionsFor(display, preferences),
    },
    steam: steam.state(),
  };
}

/**
 * Cancel any company-owned text request before releasing native company views.
 * This also runs during shell teardown, when the window may already be destroyed.
 */
function closeCouch() {
  if (couchTextRequest) {
    couchTextRequest = undefined;
    steam.textInput?.finish({ status: "cancelled" });
  }
  couch?.close();
}

/**
 * Publish current desktop capabilities only while the shell can receive events.
 */
function publishState() {
  if (window && !window.isDestroyed())
    window.webContents.send("desktop:state-changed", state());
}

/**
 * Apply the same focus, power and native-dialog gates to Steam Input and every renderer.
 * Company views must stop accepting input whenever the shared shell loses game focus.
 */
function publishGameFocus() {
  steam.setInputEnabled(
    !!window &&
      !window.isDestroyed() &&
      window.isFocused() &&
      !steam.overlayActive &&
      !steam.textInput?.active &&
      !steam.dialogs?.active &&
      !quitRequested &&
      rendererReady &&
      power.phase === "awake",
  );
  if (window && !window.isDestroyed())
    window.webContents.send(
      "desktop:focus-changed",
      window.isFocused() &&
        !steam.overlayActive &&
        !steam.textInput?.active &&
        !steam.dialogs?.active &&
        !quitRequested &&
        power.phase === "awake",
    );
  couch?.foreground(
    !!window &&
      !window.isDestroyed() &&
      window.isFocused() &&
      !steam.overlayActive &&
      !steam.textInput?.active &&
      !steam.dialogs?.active &&
      !quitRequested &&
      power.phase === "awake",
  );
}
const publishOriginalGameFocus = publishGameFocus;
steam.onOverlayChanged = publishOriginalGameFocus;

/**
 * Advance the power generation and gate native input before notifying shell and seats.
 * Focus is recalculated afterward so waking cannot bypass an active modal or quit.
 */
function publishPower(phase) {
  power = { phase, generation: power.generation + 1 };
  // Gate native input before notifying the renderer, even if the OS keeps our window focused.
  steam.setInputEnabled(false);
  if (window && !window.isDestroyed())
    window.webContents.send("desktop:power-changed", { ...power });
  for (const seat of couch?.seats.values() ?? [])
    seat.view.webContents.send("desktop:power-changed", { ...power });
  publishGameFocus();
}

function savePreferences() {
  atomicWrite(preferenceFile, JSON.stringify(preferences));
  publishState();
}

const displayChanges = createDisplayQueue(updateDisplay);
function applyDisplay(input) {
  const display = screen.getDisplayMatching(window.getBounds());
  const next = normalizeDisplay(input, display);
  return displayChanges.apply(next);
}

async function updateDisplay(input) {
  const display = screen.getDisplayMatching(window.getBounds());
  const next = normalizeDisplay(input, display);
  const [width, height] = window.getContentSize();
  // Saved startup preferences are intent until the first native transition completes.
  // Roll back to the actual mode, retaining the stored windowed size while fullscreen.
  const previous = window.isFullScreen()
    ? { ...preferences, fullscreen: true }
    : { fullscreen: false, width, height };
  displayUpdating = true;
  manualResize = false;
  clearTimeout(resizeTimer);
  try {
    await applyConfirmedDisplay(window, previous, next, (confirmed) => {
      preferences = confirmed;
      savePreferences();
    });
    return window.isDestroyed() ? next : state().display;
  } finally {
    displayUpdating = false;
    manualResize = false;
    publishState();
  }
}

async function finishQuit() {
  if (finalizingQuit) return;
  finalizingQuit = true;
  quitRequested = true;
  clearTimeout(quitTimer);
  // Keep the native close guard until confirmed settings have reached disk.
  // The queue blocks later inputs and treats already-reported failures as settled.
  await displayChanges.drain();
  stopSteamInvites?.();
  await crossplay?.dispose();
  quitting = true;
  app.quit();
}

async function quitFailure() {
  clearTimeout(quitTimer);
  if (quitWarningOpen || finalizingQuit) return;
  if (!window || window.isDestroyed()) return finishQuit();
  const crashed = !rendererReady;
  quitWarningOpen = true;
  let response;
  try {
    ({ response } = await steam.withNativeDialog(() =>
      dialog.showMessageBox(
        window,
        crashed
          ? {
              type: "warning",
              title: "Restart or quit",
              message: "The game stopped unexpectedly.",
              detail:
                "Your previous saves are safe. Restart to reload the game using the last saved state, or quit.",
              buttons: ["Restart game", "Quit with previous save"],
              defaultId: 0,
              cancelId: 0,
            }
          : {
              type: "warning",
              title: "Save before quitting",
              message: "Your latest game could not finish saving.",
              detail:
                "Your previous saves are safe. You can retry, return to the game, or quit using the last saved state.",
              buttons: [
                "Retry saving",
                "Return to game",
                "Quit with previous save",
              ],
              defaultId: 0,
              cancelId: 1,
            },
      ),
    ));
  } finally {
    quitWarningOpen = false;
  }
  if (response === (crashed ? 1 : 2)) return finishQuit();
  quitRequested = false;
  displayChanges.resume();
  publishGameFocus();
  if (!window || window.isDestroyed()) return finishQuit();
  // The renderer can also die while the ordinary save warning is already open.
  // Both Retry and Return then recover the game instead of pretending to save it.
  if (crashed || !rendererReady) window.webContents.reload();
  else if (response === 0) requestQuit();
}

function requestQuit() {
  if (quitting || quitRequested) return;
  if (!window || window.isDestroyed() || (!rendererReady && !rendererCrashed))
    return finishQuit();
  quitRequested = true;
  publishGameFocus();
  displayChanges.pause();
  if (rendererCrashed) return quitFailure();
  window.webContents.send("desktop:before-quit");
  quitTimer = setTimeout(() => {
    void quitFailure();
  }, 20000);
}

function handle(channel, callback) {
  ipcMain.handle(channel, (event, ...arguments_) => {
    if (!trustedSender(event, window))
      throw new Error("Untrusted desktop request");
    return callback(...arguments_);
  });
}

ipcMain.handle(
  "desktop:crossplay",
  (event, operation, body, requestId, userAction) => {
    if (!trustedCrossplaySender(event, window))
      throw new Error("Untrusted cross-play request");
    return (
      crossplay?.request(operation, body, requestId, userAction) ?? {
        ok: false,
        code: "unavailable",
      }
    );
  },
);
ipcMain.handle("desktop:crossplay-cancel", (event, requestId) => {
  if (!trustedCrossplaySender(event, window))
    throw new Error("Untrusted cross-play request");
  crossplay?.cancel(requestId);
});

ipcMain.handle("desktop:crossplay-invite", (event) => {
  if (!trustedCrossplaySender(event, window))
    throw new Error("Untrusted cross-play request");
  if (config.mode !== "steam") return undefined;
  const pending = confirmedInvite;
  confirmedInvite = undefined;
  return pending?.expiresAt > Date.now() ? pending.token : undefined;
});

function configureSteamCrossplay() {
  if (config.mode !== "steam" || !steam.dispatcher || !steam.user) return;
  try {
    const api = loadSteamCrossplayFunctions();
    crossplay = createSteamCrossplayApi({
      online: () => !steam.stopped && !!steam.native?.online(steam.user),
      withTicket: (exchange, signal) =>
        withSteamWebTicket(
          { api, user: steam.user, dispatcher: steam.dispatcher, signal },
          exchange,
        ),
    });
    stopSteamInvites = observeSteamInvites(api, steam.dispatcher, (token) => {
      if (
        confirmedInvite?.token === token &&
        confirmedInvite.expiresAt > Date.now()
      )
        return;
      confirmedInvite = { token, expiresAt: Date.now() + 10 * 60_000 };
      if (window && !window.isDestroyed())
        window.webContents.send("desktop:crossplay-invite-available");
    });
  } catch {
    console.warn("Steam cross-play is unavailable");
  }
}

handle("desktop:state", () => {
  rendererReady = true;
  rendererCrashed = false;
  publishGameFocus();
  void steam.flushScores();
  return state();
});
handle("desktop:resume-ready", (generation) => {
  if (!Number.isSafeInteger(generation) || generation < 0)
    throw new Error("Invalid power generation");
  // An old checkpoint completing after another sleep must never re-enable held input.
  if (power.phase !== "resuming" || generation !== power.generation) return;
  power = { ...power, phase: "awake" };
  window.webContents.send("desktop:power-changed", { ...power });
  publishGameFocus();
  publishState();
  void steam.flushScores();
});
handle("desktop:display", applyDisplay);
handle("desktop:quit", requestQuit);
handle("desktop:feedback", (input) => submitFeedback(input));
handle("desktop:read-saves", () => saves.read());
handle("desktop:write-saves", (library, sync) => saves.write(library, sync));
handle("desktop:leaderboard", async (input) => {
  if (!input || !["global", "friends", "player"].includes(input.scope))
    throw new Error("Invalid leaderboard scope");
  if (input.difficulty === undefined) {
    const rows = [];
    for (const difficulty of ["Intern", "Employee", "Manager", "VP", "CEO"])
      rows.push(
        ...(await steam.getLeaderboard({
          ...validateBoard({ ...input, difficulty }),
          scope: input.scope,
          startRank: input.startRank,
          endRank: input.endRank,
        })),
      );
    return rows.sort((left, right) => right.score - left.score);
  }
  return steam.getLeaderboard({
    ...validateBoard(input),
    scope: input.scope,
    startRank: input.startRank,
    endRank: input.endRank,
  });
});
handle("desktop:score", (input) => steam.submitScore(validateScore(input)));
handle("desktop:friends", () => {
  steam.openFriends();
});
handle("desktop:activity", (activity) => steam.setActivity(activity));
handle("desktop:timeline-event", (event) => steam.addTimelineEvent(event));
handle("desktop:input-context", (context) => {
  if (couch?.active()) {
    if (!couch.setup && !couch.overlayOwner)
      return { connected: false, actions: [], glyphs: {} };
    return couch.shellContext(context);
  }
  return steam.setInputContext(context);
});
handle("desktop:text-input", (input) => {
  if (
    !window?.isFocused() ||
    steam.overlayActive ||
    steam.dialogs?.active ||
    quitRequested ||
    power.phase !== "awake"
  )
    return { status: "unavailable" };
  return steam.showTextInput(input);
});
handle("desktop:achievements", (intent) => steam.submitAchievements(intent));
handle("desktop:readAchievements", () => steam.readAchievements());
// Like the multiplayer bridge, mod requests resolve with player-facing errors rather than
// rejecting, so the renderer never shows Electron's IPC wrapper text.
handle("desktop:mods", (input) =>
  modStore
    ? modStore.request(input)
    : { entries: [], error: "Mod management is still starting. Try again." },
);
function multiplayerRequest(input) {
  if (!steam.multiplayer && (!steam.state().online || !steam.dispatcher)) {
    if (input?.kind === "state")
      return {
        available: false,
        members: [],
        connected: [],
        error: "Connect to Steam to play online",
      };
    throw new Error("Connect to Steam to play online");
  }
  steam.multiplayer ??= new SteamMultiplayer(
    steam,
    steam.dispatcher,
    saves.directory,
    (event) => {
      if (window && !window.isDestroyed()) {
        if (event.kind === "state") {
          const throttle = !event.state.lobbyId;
          if (window.webContents.getBackgroundThrottling() !== throttle)
            window.webContents.setBackgroundThrottling(throttle);
        }
        window.webContents.send("desktop:multiplayer-event", event);
      }
    },
  );
  return steam.multiplayer.request(input);
}
handle("desktop:multiplayer", multiplayerRequest);
handle("desktop:couch", async (input) => {
  if (!input || typeof input !== "object")
    throw new Error("Invalid local session request");
  switch (input.kind) {
    case "status":
      return couch.status();
    case "setup": {
      const status = couch.status();
      if (!status.available) return status;
      if (couch.seats.size) throw new Error("A local session is already open");
      couch.setup = true;
      steam.input?.setDeviceMode(true);
      steam.input?.setContext("Menu");
      for (const device of couch.devices) steam.input?.releaseDevice(device.id);
      return couch.status();
    }
    case "setup-confirm":
      if (typeof input.value !== "boolean")
        throw new Error("Invalid setup confirmation mode");
      couch.confirmOnly = input.value;
      return couch.status();
    case "open":
      return couch.open(input);
    case "close":
      closeCouch();
      return couch.status();
    case "reset-bindings":
      if (couch.seats.size)
        throw new Error("The company roster is frozen during a match");
      for (const device of couch.devices) steam.input?.releaseDevice(device.id);
      couch.bindings.clear();
      return couch.status();
    case "bind":
      return couch.bind(input.seatId, input.controllerId);
    case "send":
      return couch.send(input);
    case "layout":
      return couch.relayout(
        input.options ?? {
          bandHeight: input.bandHeight,
          zoom: input.zoom,
          inset: input.inset,
          screenEdgePadding: input.screenEdgePadding,
          gutter: input.gutter,
        },
      );
    case "overlay": {
      const shared = input.shared ?? false;
      if (typeof shared !== "boolean")
        throw new Error("Invalid shared dialog mode");
      return couch.overlay(
        input.seatId ?? (input.open ? input.ownerSeatId : null),
        shared && !couchTextRequest && !steam.textInput?.active,
      );
    }
    case "overlay-ready":
      return couch.overlayReady(input.version, input.captureId);
    case "refresh-overlay":
      return couch.refreshOverlay();
    case "reload-seat":
      return couch.reload(input.seatId);
    case "cancel-text":
      if (
        typeof input.requestId !== "string" ||
        couchTextRequest?.id !== input.requestId
      )
        return false;
      steam.textInput?.finish({ status: "cancelled" });
      return true;
    case "list-saves":
    case "read-save":
    case "delete-save":
      return localSaves.request(input.kind, input.id);
    case "write-save":
      return localSaves.request(input.kind, input.world);
    default:
      throw new Error("Unknown local session request");
  }
});
ipcMain.handle("couch:state", (event) => {
  if (!couch?.identify(event)) throw new Error("Untrusted local seat request");
  return state();
});
ipcMain.handle("couch:input-context", (event, context) => {
  const seat = couch?.identify(event);
  if (!seat) throw new Error("Untrusted local seat request");
  return couch.setContext(seat, context);
});
ipcMain.handle("couch:text-input", async (event, input) => {
  const seat = couch?.identify(event);
  if (!seat) throw new Error("Untrusted local seat request");
  if (
    couchTextRequest ||
    couch.overlayOwner ||
    !window.isFocused() ||
    steam.overlayActive ||
    steam.dialogs?.active ||
    quitRequested ||
    power.phase !== "awake"
  )
    return { status: "unavailable" };
  const request = {
    seatId: seat.id,
    generation: seat.generation,
    id: crypto.randomUUID(),
  };
  couchTextRequest = request;
  couch.overlay(seat.id);
  request.overlayVersion = couch.overlayVersion;
  window.webContents.send("desktop:couch-event", {
    kind: "global-text",
    open: true,
    ...request,
  });
  try {
    const result = await steam.showTextInput(input);
    if (
      couch.seats.get(seat.id) !== seat ||
      seat.generation !== request.generation
    )
      return { status: "cancelled" };
    return result;
  } finally {
    if (couchTextRequest === request) {
      couchTextRequest = undefined;
      if (
        couch.overlayVersion === request.overlayVersion &&
        couch.seats.get(seat.id) === seat &&
        seat.generation === request.generation
      )
        couch.overlay(null);
      window.webContents.send("desktop:couch-event", {
        kind: "global-text",
        open: false,
        ...request,
      });
    }
  }
});

ipcMain.on("desktop:ready-to-quit", (event, success) => {
  if (
    !trustedSender(event, window) ||
    !quitRequested ||
    finalizingQuit ||
    typeof success !== "boolean"
  )
    return;
  if (success) finishQuit();
  else void quitFailure();
});

function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password)
      return;
    const allowed = [
      "electrifygame.com",
      "forms.gle",
      "github.com",
      "store.steampowered.com",
      "steamcommunity.com",
      "toddmedema.com",
      "www.toddmedema.com",
      "discord.gg",
      "discord.com",
    ];
    if (!allowed.includes(parsed.hostname)) return;
    openExternalUrl(shell, parsed.href, { dialog });
  } catch {
    // Ignore malformed or unapproved external URLs.
  }
}

/** Opens a Steam Community page in the overlay, or the browser when Steam isn't running. */
function openSteamPage(url) {
  if (steam.state().online && steam.client)
    try {
      steam.client.overlay.activateToWebPage(url);
      return;
    } catch (error) {
      console.warn(`Steam overlay unavailable: ${error.message}`);
    }
  openExternal(url);
}

/**
 * Create a partition restricted to bundled resources, with browser permissions denied.
 * Its protocol serves verified asset paths with the shared CSP and media byte ranges.
 */
async function prepareBundledSession(partition, relay) {
  const isolatedSession = session.fromPartition(partition);
  isolatedSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  isolatedSession.setPermissionCheckHandler(() => false);
  isolatedSession.webRequest.onBeforeRequest((details, callback) => {
    const relaySocket =
      details.resourceType === "webSocket" && details.url === relay?.href;
    callback({
      cancel:
        !relaySocket &&
        !isAppUrl(details.url) &&
        !details.url.startsWith("devtools:") &&
        !details.url.startsWith("blob:") &&
        !details.url.startsWith("data:"),
    });
  });
  const policy = contentPolicy(relay);
  await isolatedSession.protocol.handle("electrify", async (request) => {
    try {
      const filename = resolveAsset(root, request.url);
      const data = await fs.promises.readFile(filename);
      const headers = {
        "Content-Type":
          contentTypes[path.extname(filename).toLowerCase()] ||
          "application/octet-stream",
        "Content-Security-Policy": policy,
        "X-Content-Type-Options": "nosniff",
        "Accept-Ranges": "bytes",
      };
      const range = request.headers.get("range");
      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (!match) return new Response(null, { status: 416 });
        const start = Number(match[1]);
        const end = match[2]
          ? Math.min(Number(match[2]), data.length - 1)
          : data.length - 1;
        if (start > end || start >= data.length)
          return new Response(null, { status: 416 });
        return new Response(data.subarray(start, end + 1), {
          status: 206,
          headers: {
            ...headers,
            "Content-Range": `bytes ${start}-${end}/${data.length}`,
          },
        });
      }
      return new Response(data, { headers });
    } catch {
      return new Response("Bundled asset unavailable", { status: 404 });
    }
  });
  return isolatedSession;
}

/**
 * Create the desktop shell and its isolated services from the packaged renderer.
 * Native close, crash and resize handlers retain ownership of company-view cleanup.
 */
async function createWindow() {
  if (!fs.existsSync(path.join(root, "index.html")))
    throw new Error("Run npm run desktop:build before opening Electrify");
  const display = screen.getPrimaryDisplay();
  try {
    preferences = normalizeDisplay(readJson(preferenceFile, null), display);
  } catch {
    preferences = normalizeDisplay(null, display);
  }
  saves = new DesktopSaveStore(app.getPath("userData"), steam);
  modStore = new ModStore(app.getPath("userData"), {
    appId: config.appId,
    workshop: () => {
      if (!steam.state().online || !steam.dispatcher) return null;
      workshop ??= new SteamWorkshop(steam, config.appId);
      return workshop;
    },
    chooseFile: () =>
      steam.withNativeDialog(async () => {
        const result = await dialog.showOpenDialog(window, {
          title: "Import data-only scenario mod",
          properties: ["openFile"],
          filters: [{ name: "Scenario package", extensions: ["json"] }],
        });
        return result.canceled ? undefined : result.filePaths[0];
      }),
    chooseSave: () =>
      steam.withNativeDialog(async () => {
        const result = await dialog.showSaveDialog(window, {
          title: "Save scenario mod template",
          defaultPath: "scenario.json",
          filters: [{ name: "Scenario package", extensions: ["json"] }],
        });
        return result.canceled ? undefined : result.filePath;
      }),
    openUrl: openSteamPage,
  });
  // Upload stages from an earlier session; a failure is logged and never blocks launch.
  void modStore.cleanupStages();
  steam.configureScoreQueue(saves.directory);
  steam.configureAchievements(saves.directory, config.appId);
  if (steam.state().online) {
    try {
      multiplayerRequest({ kind: "state" });
    } catch (error) {
      console.warn(`Steam multiplayer unavailable: ${error.message}`);
    }
  }
  const player = steam.state().steamId || "offline";
  const relayConfig = path.join(root, "coop-relay.json");
  const relay = fs.existsSync(relayConfig)
    ? coopRelayUrl(readJson(relayConfig).url)
    : undefined;
  const isolatedSession = await prepareBundledSession(
    `persist:electrify-${player}`,
    relay,
  );
  window = new BrowserWindow({
    title: "Electrify",
    width: preferences.width,
    height: preferences.height,
    useContentSize: true,
    fullscreenable: true,
    show: false,
    minWidth: Math.min(800, display.workAreaSize.width),
    minHeight: Math.min(600, display.workAreaSize.height),
    backgroundColor: "#0b1016",
    autoHideMenuBar: true,
    icon: path.join(root, "images/icon/512x512.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [
        ...(config.mode === "steam" ? ["--electrify-steam-edition"] : []),
        ...(relay ? [`--electrify-coop-relay=${relay.href}`] : []),
      ],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      session: isolatedSession,
      devTools: !app.isPackaged,
    },
  });
  window.setMenu(null);
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url) || new URL(url).pathname !== "/index.html") {
      event.preventDefault();
      if (isAppUrl(url))
        openExternal(`https://electrifygame.com${new URL(url).pathname}`);
      else openExternal(url);
    }
  });
  window.webContents.on("will-frame-navigate", (event) => {
    if (!isAppUrl(event.url)) event.preventDefault();
  });
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  window.webContents.on("before-input-event", (event, input) => {
    if (
      input.type === "keyDown" &&
      !input.isAutoRepeat &&
      (input.key === "F11" || (input.alt && input.key === "Enter"))
    ) {
      event.preventDefault();
      const intended = displayChanges.intended(preferences);
      void applyDisplay({
        ...intended,
        fullscreen: !intended.fullscreen,
      }).catch((error) =>
        console.error("Display change failed:", error.message),
      );
    }
  });
  window.on("enter-full-screen", () => {
    if (displayUpdating) return;
    preferences.fullscreen = true;
    savePreferences();
  });
  window.webContents.on("render-process-gone", () => {
    // A crashed renderer can't answer the save handshake; don't make Quit wait for it.
    rendererReady = false;
    rendererCrashed = true;
    closeCouch();
    steam.setInputEnabled(false);
    if (quitRequested && !finalizingQuit) void quitFailure();
  });
  window.on("blur", publishGameFocus);
  window.on("focus", publishGameFocus);
  window.webContents.on(
    "did-frame-navigate",
    (_event, _url, _code, _text, mainFrame) => {
      if (!mainFrame) return;
      closeCouch();
      rendererReady = false;
      steam.setInputEnabled(false);
    },
  );
  const inputManifest = app.isPackaged
    ? path.join(process.resourcesPath, "steam-input", "actions.vdf")
    : path.join(app.getAppPath(), "steamworks", "input", "actions.vdf");
  couch = new CouchViews({
    window,
    WebContentsView,
    MessageChannelMain,
    prepareSession: prepareBundledSession,
    preload: path.join(__dirname, "couch-preload.cjs"),
    url: APP_URL,
    publish: (event) => {
      if (
        event.kind === "seat-lost" &&
        couchTextRequest?.seatId === event.seatId &&
        couchTextRequest.generation === event.generation
      )
        steam.textInput?.finish({ status: "cancelled" });
      window.webContents.send("desktop:couch-event", event);
    },
    input: () => steam.input,
  });
  localSaves ??= new LocalCoopSaveClient(
    (entry, args, options) => utilityProcess.fork(entry, args, options),
    saves.directory,
    steam.state().steamId || "offline",
  );
  window.on("resize", () => {
    if (couch?.seats.size) couch.relayout();
  });
  window.on("enter-full-screen", () => {
    if (couch?.seats.size) couch.relayout();
  });
  window.on("leave-full-screen", () => {
    if (couch?.seats.size) couch.relayout();
  });
  screen.on?.("display-metrics-changed", () => {
    if (couch?.seats.size) couch.relayout();
  });
  steam.configureInput(inputManifest, (frame) => {
    if (window && !window.isDestroyed() && rendererReady && !couch?.active())
      window.webContents.send("desktop:input-event", frame);
  });
  steam.input?.setDevicePublisher((devices) => {
    couch.inputFrame(devices);
    if (
      couchTextRequest &&
      devices.some(
        (device) =>
          !device.connected &&
          device.id === couch.bindings.get(couchTextRequest.seatId),
      )
    )
      steam.textInput?.finish({ status: "cancelled" });
    if (steam.textInput?.active) return;
    const shellFrame = couch.shellFrame(devices);
    if (shellFrame) window.webContents.send("desktop:input-event", shellFrame);
  });
  window.on("leave-full-screen", () => {
    if (displayUpdating) return;
    preferences.fullscreen = false;
    savePreferences();
  });
  window.on("will-resize", () => {
    // Electron emits this only for a dragged native frame, never setContentSize,
    // fullscreen restoration, centering, or programmatic DPI corrections.
    manualResize = true;
  });
  window.on("resize", () => {
    clearTimeout(resizeTimer);
    if (process.platform === "linux" && !displayUpdating) manualResize = true;
    if (displayUpdating || !manualResize) return;
    resizeTimer = setTimeout(() => {
      if (
        !window ||
        window.isDestroyed() ||
        window.isFullScreen() ||
        window.isMaximized() ||
        displayUpdating ||
        !manualResize
      )
        return;
      const [width, height] = window.getContentSize();
      manualResize = false;
      preferences = { fullscreen: false, width, height };
      savePreferences();
    }, 250);
  });
  window.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      requestQuit();
    }
  });
  window.once("ready-to-show", () => {
    void showWithConfirmedDisplay(
      window,
      { ...preferences },
      applyDisplay,
    ).catch((error) => console.error("Display change failed:", error.message));
  });
  await window.loadURL(APP_URL);
  let previousSteamState = JSON.stringify(steam.state());
  let wasSteamOnline = steam.state().online;
  const steamTimer = setInterval(() => {
    steam.refreshActivity();
    steam.refreshAchievements();
    const state = steam.state();
    if (wasSteamOnline && !state.online) void crossplay?.reset();
    wasSteamOnline = state.online;
    const next = JSON.stringify(state);
    if (next !== previousSteamState) {
      previousSteamState = next;
      publishState();
      void steam.flushScores();
    }
  }, 5000);
  steamTimer.unref();
  window.once("closed", () => {
    closeCouch();
    steam.input?.dispose();
    clearInterval(steamTimer);
    clearTimeout(resizeTimer);
  });
}

if (!primaryInstance) app.quit();
else {
  app.on("second-instance", (_event, args) => {
    const lobbyId = lobbyFromArgs(args);
    if (lobbyId) steam.multiplayer?.receiveInvite(lobbyId);
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.on("before-quit", (event) => {
    if (!quitting && window && !window.isDestroyed()) {
      event.preventDefault();
      requestQuit();
    }
  });
  app
    .whenReady()
    .then(() => {
      powerMonitor.on("suspend", () => {
        if (power.phase !== "suspended") publishPower("suspended");
      });
      powerMonitor.on("resume", () => {
        if (power.phase === "suspended") publishPower("resuming");
      });
      configureSteamCrossplay();
      return createWindow();
    })
    .catch((error) => {
      console.error("Electrify startup failed:", error);
      dialog.showErrorBox("Electrify could not start", error.message);
      quitting = true;
      app.quit();
    });
  app.on("window-all-closed", () => {
    if (quitting) app.quit();
  });
}
