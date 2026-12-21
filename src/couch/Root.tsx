import { createPortal } from "react-dom";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "../components/base/RemovalCollapse";
import { CouchColors, CouchPlayerText } from "./PlayerColor";
import {
  cloneElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { getDesktop } from "../Desktop";
import { afterPaint } from "../components/base/AfterPaint";
import type { DesktopInputFrame, DesktopPowerState } from "../Desktop";
import { shallowEqual } from "react-redux";
import type { MatchSpec, Seat, World } from "../multiplayer/Types";
import { MatchResult, MatchResultTitle } from "../multiplayer/MatchResult";
import { activeScenario } from "../helpers/GameSelectors";
import {
  coopScoreBoard,
  saveLocalCoopScore,
  winningScore,
} from "../multiplayer/Leaderboard";
import { registerLocalCoopControls } from "../multiplayer/Registry";
import { setCouchShellPlaying } from "./ShellPlay";
import { navigate } from "../reducers/Card";
import { delta as uiDelta, dialogOpen } from "../reducers/UI";
import { store, useAppSelector } from "../Store";
import { registerShutdownCheckpoint } from "../desktop/Shutdown";
import type { CouchSummary } from "./Protocol";
import { seatPresentation } from "./Presentation";
import SettingsContainer from "../components/views/SettingsContainer";
import { beginCouchPlatform } from "./Platform";
import type { BindingFailure } from "./Bindings";
import { nextControllerSeat, settleBindingFailures } from "./Bindings";
import type { EvidenceTargetType, GameType } from "../Types";
import CouchToolbar from "./Toolbar";
import CouchBackdrop from "./Backdrop";
import type { CouchOverlayBackdrop } from "./Backdrop";
import CouchDialog from "./Dialog";
import { ControlsLegend } from "../desktop/InputHints";
import {
  backInput,
  confirmInput,
  inputScope,
  moveInputFocus,
} from "../desktop/InputNavigation";
import { updateInputPresentation } from "../desktop/InputPresentation";
import {
  hideCursor,
  isCursorHidden,
  routeCouchCursor,
  showCursor,
} from "../desktop/CursorPresence";
import { useSetupRosterSlot } from "./SetupRosterSlot";
import {
  readSetupPreferences,
  readLogoPreference,
  rememberLogo,
} from "../multiplayer/SetupPreferences";
import ManualContainer from "../components/views/ManualContainer";
import {
  selectActiveEventGroups,
  selectUpcomingStoryEvents,
} from "../components/views/StoryEventSelectors";
import {
  JoinRoster,
  logoCursor,
  JOIN_HOLD_MS,
  LOGO_COLUMNS,
  ROSTER_ADVANCE_MS,
} from "./JoinRoster";
import {
  assignUtilityColors,
  UTILITY_COLORS,
  type UtilityColor,
  UTILITY_LOGOS,
  utilityLogoName,
} from "../data/UtilityLogos";
import { brandedUtilitySeats } from "../helpers/UtilityLogoAssignment";
import { storyHash } from "../data/WorldEvents";
import type { UtilityLogoId } from "../data/UtilityLogos";
import "./couch.scss";

type Device = DesktopInputFrame & { id: string };
const setupDirections = ["up", "down", "left", "right"] as const;
const setupButtons = ["confirm", "back", "menu", "menuAlt"] as const;
function setupIntent(devices: Device[]) {
  for (const frame of devices) {
    const action = setupButtons.find((button) =>
      frame.actions.includes(button),
    );
    if (action) return { frame, action };
  }
  for (const frame of devices) {
    const action = setupDirections.find((direction) =>
      frame.actions.includes(direction),
    );
    if (action) return { frame, action };
  }
}
function presentSetupController(frame: Device) {
  document.documentElement.dataset.controllerInput = "true";
  updateInputPresentation({
    active: true,
    connected: true,
    glyphs: frame.glyphs,
  });
}
type NativeEvent = {
  kind: string;
  seatId: string;
  generation: number;
  message?: unknown;
  reason?: string;
  devices?: Device[];
  routedControllers?: string[];
  layout?: { fits: boolean; zoom: number };
  owner?: string | null;
  version?: number;
  captureId?: number;
  viewport?: CouchOverlayBackdrop["viewport"];
  snapshots?: CouchOverlayBackdrop["snapshots"];
  open?: boolean;
  id?: string;
  controllerId?: string;
};
type Saved = { id: string; name: string; updatedAt: number; players: Seat[] };
const defaultSeats: Seat[] = [
  { id: "local-p1", name: "Player 1" },
  { id: "local-p2", name: "Player 2" },
];

function recalledLogoCursors(): Record<string, number> {
  return Object.fromEntries(
    defaultSeats.map(({ id }, index) => {
      const logo = readLogoPreference(id);
      const choice = UTILITY_LOGOS.findIndex((entry) => entry.id === logo);
      return [id, choice >= 0 ? choice : index];
    }),
  );
}

/** Dialogs where Confirm joins, readies or claims a company. The shell also
 * delivers that press to the focused element, so focus stays on the dialog
 * instead of the theme's first action (Back or Save & Quit for everyone). */
const confirmClaimsController = {
  transition: { onEntered: () => undefined },
};

/** Let the TV paint between company views, with a deadline for hidden windows. */
function afterSeatPaint(callback: () => void) {
  let pending = true;
  const deliver = () => {
    if (!pending) return;
    cancel();
    callback();
  };
  const paint = afterPaint(deliver);
  const timeout = setTimeout(deliver, 50);
  const cancel = () => {
    pending = false;
    paint();
    clearTimeout(timeout);
  };
  return cancel;
}

/** The shell owns the worker and persistence; native binds every inbound seat route. */
export default function CouchRoot({ onClose }: { onClose: () => void }) {
  const desktop = getDesktop()!;
  const request = (input: Record<string, unknown>) =>
    desktop.couchRequest!(input);
  const [seats, setSeats] = useState<Seat[]>(defaultSeats);
  const [joining, setJoining] = useState<Record<string, string>>({});
  const holds = useRef(
    new Map<
      string,
      { controllerId: string; timeout: ReturnType<typeof setTimeout> }
    >(),
  );
  const [cursors, setCursors] = useState(recalledLogoCursors);
  const logoCursors = useRef(cursors);
  const launch = useRef<(choice: MatchSpec) => void>();
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [devices, setDevices] = useState<Device[]>([]);
  const [stage, setStage] = useState<
    "join" | "configure" | "library" | "confirm" | "play"
  >("join");
  const beforeLibrary = useRef<"join" | "configure">("join");
  const rosterSlot = useSetupRosterSlot();
  const [saved, setSaved] = useState<World>();
  const [library, setLibrary] = useState<Saved[]>([]);
  const [deleting, setDeleting] = useState<Saved>();
  const [removed, setRemoved] = useState<{ slot: Saved; index: number }>();
  const exitingCampaign = useRef<string>();
  const displayedLibrary = library.slice();
  if (removed && !displayedLibrary.some(({ id }) => id === removed.slot.id))
    displayedLibrary.splice(removed.index, 0, removed.slot);
  const [saveFailed, setSaveFailed] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [ready, setReady] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveTime, setSaveTime] = useState<number>();
  const [summary, setSummary] = useState<CouchSummary>();
  const [scoreSaveFailure, setScoreSaveFailure] = useState<string>();
  const [commonGame, setCommonGame] = useState<GameType>();
  const [menuOwner, setMenuOwner] = useState<string>();
  const [manualOwner, setManualOwner] = useState<string>();
  const [exitOwner, setExitOwner] = useState<string>();
  const [routedExit, setRoutedExit] = useState<string>();
  const [recovery, setRecovery] = useState<string[]>([]);
  const [invalidLayout, setInvalidLayout] = useState(false);
  const [nativeZoom, setNativeZoom] = useState(1);
  const [backdrop, setBackdrop] = useState<CouchOverlayBackdrop>();
  const [textOwner, setTextOwner] = useState<string>();
  const [settingsOwner, setSettingsOwner] = useState<string>();
  const screenEdgePadding = useAppSelector(
    (state) => state.settings.screenEdgePadding,
  );
  const clockType = useAppSelector((state) => state.settings.clockType);
  const [controlsController, setControlsController] = useState<string>();
  const [sessionFaultMessage, setSessionFaultMessage] = useState<string>();
  const sessionFault = sessionFaultMessage !== undefined;
  const globalRequest = useRef<{
    kind: "leave" | "settings" | "text" | "menu" | "manual";
    seatId: string;
    generation: number;
    id: string;
  }>();
  const routes = useRef(new Map<string, number>());
  const pointerRevision = useRef(0);
  const sendCursor = (generation: number, seatId: string) => {
    void request({
      kind: "send",
      seatId,
      generation,
      message: { kind: "cursor", generation, hidden: isCursorHidden() },
    });
  };
  const setSharedCursor = (hidden: boolean) => {
    if (hidden === isCursorHidden()) return;
    if (hidden) hideCursor();
    else showCursor();
    routes.current.forEach(sendCursor);
  };
  const restorePointer = () => {
    // Even a move while visible supersedes a pending replacement intent.
    pointerRevision.current++;
    setSharedCursor(false);
  };
  const shellController = useRef<{ seatId: string; generation: number }>();
  const deviceGlyphs = useRef(new Map<string, DesktopInputFrame["glyphs"]>());
  const platform = useRef<ReturnType<typeof beginCouchPlatform>>();
  const mounted = useRef(false);
  const closing = useRef(false);
  const starts = useRef(0);
  const resumingSave = useRef(false);
  const bindingAttempts = useRef(
    new Map<string, { epoch: number; controllerId: string }>(),
  );
  const bindingFailures = useRef(new Map<string, BindingFailure>());
  const leaveRequest = useRef<{
    seatId: string;
    generation: number;
    requestId: string;
  }>();
  const band = useRef<HTMLDivElement>(null);
  const measureLayout = useCallback(
    () => ({
      screenEdgePadding: store.getState().settings.screenEdgePadding,
      bandHeight: Math.ceil(band.current?.getBoundingClientRect().height ?? 96),
    }),
    [],
  );
  const coordinator = useRef<import("./Coordinator").CouchCoordinator>();
  const applyLifecycle =
    useRef<(owner: import("./Coordinator").CouchCoordinator) => void>();
  const refreshLifecycle = useRef<() => Promise<void>>();
  const overlayOwner = useRef<string>();
  const acknowledgeBackdrop = useCallback(
    (version: number, captureId: number) => {
      void desktop.couchRequest!({
        kind: "overlay-ready",
        version,
        captureId,
      }).catch((failure) => setError(String(failure)));
    },
    [desktop],
  );
  const current = useRef({
    seats,
    bindings,
    stage,
    ready,
    summary,
    saved,
    exitOwner,
    busy,
    devices,
  });
  current.current = {
    seats,
    bindings,
    stage,
    ready,
    summary,
    saved,
    exitOwner,
    busy,
    devices,
  };

  /** Native may change routing before a later reload fails. Keep the affected company
   * unready until an acknowledged attempt matches current native status; never restore
   * an old routing snapshot or release another company's recovery blocker. */
  const bindController = async (seat: Seat, controllerId: string) => {
    const retry =
      current.current.stage === "join" && !current.current.saved
        ? "Hold Confirm again."
        : "Press Confirm again.";
    const pointerAtPress = pointerRevision.current;
    const attempt = { epoch: starts.current, controllerId };
    const owner = coordinator.current;
    let nativeOwner: string | undefined;
    bindingAttempts.current.set(seat.id, attempt);
    const pending = { ...current.current.bindings };
    delete pending[seat.id];
    current.current.bindings = pending;
    setBindings(pending);
    setReady((value) => value.filter((id) => id !== seat.id));
    const isCurrent = () =>
      mounted.current &&
      starts.current === attempt.epoch &&
      coordinator.current === owner &&
      bindingAttempts.current.get(seat.id) === attempt;
    try {
      let acknowledged = false;
      let bindFailure: unknown;
      try {
        await request({ kind: "bind", seatId: seat.id, controllerId });
        acknowledged = true;
      } catch (failure) {
        bindFailure = failure;
      }
      if (!isCurrent()) return;
      const status = (await request({ kind: "status" })) as {
        bindings?: Record<string, string>;
        devices?: Device[];
      };
      if (!isCurrent()) return;
      nativeOwner = current.current.seats.find(
        (candidate) => status.bindings?.[candidate.id] === controllerId,
      )?.id;
      if (!acknowledged) {
        const reason =
          bindFailure instanceof Error
            ? bindFailure.message
            : String(bindFailure);
        throw new Error(
          `${reason}${status.bindings?.[seat.id] === controllerId ? `. Native routing changed but recovery did not finish. ${retry}` : ""}`,
        );
      }
      if (
        status.bindings?.[seat.id] !== controllerId ||
        !status.devices?.some(
          (device) => device.id === controllerId && device.connected,
        ) ||
        !current.current.devices.some(
          (device) => device.id === controllerId && device.connected,
        )
      ) {
        throw new Error(
          `The controller assignment could not be confirmed. ${retry}`,
        );
      }
      const accepted = { ...current.current.bindings, [seat.id]: controllerId };
      current.current.bindings = accepted;
      setBindings(accepted);
      const cleared = settleBindingFailures(
        bindingFailures.current,
        attempt.epoch,
        seat.id,
        controllerId,
      );
      if (cleared.length)
        setError((value) => (cleared.includes(value) ? "" : value));
      if (
        owner &&
        owner === coordinator.current &&
        current.current.stage === "play"
      ) {
        if (pointerAtPress === pointerRevision.current) setSharedCursor(true);
        owner.setBlocker(`controller:${seat.id}`, null);
        owner.requireReady(
          `${seat.name}: replacement controller assigned. Everyone select a speed to resume.`,
        );
      }
    } catch (failure) {
      if (isCurrent()) {
        const message = String(failure);
        bindingFailures.current.set(seat.id, {
          epoch: attempt.epoch,
          message,
          controllerId,
          nativeOwner,
        });
        setError(message);
      }
    } finally {
      if (bindingAttempts.current.get(seat.id) === attempt)
        bindingAttempts.current.delete(seat.id);
    }
  };

  const cancelHold = (id: string) => {
    const hold = holds.current.get(id);
    if (!hold) return;
    clearTimeout(hold.timeout);
    holds.current.delete(id);
    setJoining((value) => {
      const next = { ...value };
      delete next[id];
      return next;
    });
  };

  const openLibrary = (from: "join" | "configure") => {
    if (current.current.busy) return;
    for (const id of holds.current.keys()) cancelHold(id);
    beforeLibrary.current = from;
    current.current.stage = "library";
    setStage("library");
  };

  const pickLogo = (seatId: string, logo?: UtilityLogoId) => {
    setSeats((previous) => {
      if (
        logo &&
        previous.some((seat) => seat.id !== seatId && seat.utilityLogo === logo)
      )
        return previous;
      return previous.map((seat, index) =>
        seat.id === seatId
          ? {
              ...seat,
              name: logo ? utilityLogoName(logo) : `Player ${index + 1}`,
              utilityLogo: logo,
            }
          : seat,
      );
    });
  };

  const pickColor = (id: string, color: UtilityColor) => {
    setSeats((previous) =>
      previous.some((seat) => seat.id !== id && seat.utilityColor === color)
        ? previous
        : previous.map((seat) =>
            seat.id === id ? { ...seat, utilityColor: color } : seat,
          ),
    );
  };
  const logoInput = (seat: Seat, device: Device, roster: Seat[]) => {
    if (
      device.actions.includes("nextPane") ||
      device.actions.includes("previousPane")
    ) {
      const choices = UTILITY_COLORS.filter(
        (color) =>
          !roster.some(
            (other) => other.id !== seat.id && other.utilityColor === color,
          ),
      );
      const index = choices.indexOf(assignUtilityColors(roster)[seat.id]);
      pickColor(
        seat.id,
        choices[
          (index +
            (device.actions.includes("nextPane") ? 1 : -1) +
            choices.length) %
            choices.length
        ],
      );
      return;
    }
    if (seat.utilityLogo) return;
    const index = logoCursor(
      roster,
      seat,
      logoCursors.current[seat.id] ?? roster.indexOf(seat),
    );
    if (device.actions.includes("confirm")) {
      pickLogo(seat.id, UTILITY_LOGOS[index].id);
      return;
    }
    const step = { left: -1, right: 1, up: -LOGO_COLUMNS, down: LOGO_COLUMNS };
    const direction = device.actions.find(
      (action): action is keyof typeof step => Object.hasOwn(step, action),
    );
    if (!direction) return;
    const horizontal = Math.abs(step[direction]) === 1;
    for (
      let next = index + step[direction];
      next >= 0 &&
      next < UTILITY_LOGOS.length &&
      (!horizontal ||
        Math.floor(next / LOGO_COLUMNS) === Math.floor(index / LOGO_COLUMNS));
      next += step[direction]
    ) {
      if (roster.some((other) => other.utilityLogo === UTILITY_LOGOS[next].id))
        continue;
      logoCursors.current = { ...logoCursors.current, [seat.id]: next };
      setCursors(logoCursors.current);
      break;
    }
  };

  const resumeSave = async (slot: Saved) => {
    if (current.current.busy || current.current.stage !== "library") return;
    const generation = ++starts.current;
    const active = () => mounted.current && generation === starts.current;
    resumingSave.current = true;
    current.current.busy = true;
    setBusy(true);
    try {
      const world = (await request({
        kind: "read-save",
        id: slot.id,
      })) as World;
      if (!active()) return;
      await request({ kind: "reset-bindings" });
      if (!mounted.current || closing.current) return;
      // The native reset took effect even if a disconnect canceled this resume.
      const clearedBindings = {};
      current.current.bindings = clearedBindings;
      setBindings(clearedBindings);
      if (!active()) return;
      store.dispatch(uiDelta({ coop: undefined }));
      store.dispatch(navigate("MAIN_MENU"));
      setStage("join");
      setSaved(world);
      setSaveTime(slot.updatedAt);
      setSeats(brandedUtilitySeats(world.seats, storyHash(world.matchId)));
      setReady([]);
      setError("Assign a controller to each saved company before resuming.");
    } catch (failure) {
      if (active()) setError(String(failure));
    } finally {
      resumingSave.current = false;
      if (mounted.current && !closing.current) {
        current.current.busy = false;
        setBusy(false);
      }
    }
  };

  /** Revoke pending starts and leave the shell even if native teardown fails.
   * Cleanup errors are reported on the main menu after the couch UI unmounts. */
  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    current.current.busy = true;
    for (const id of holds.current.keys()) cancelHold(id);
    starts.current++;
    coordinator.current?.dispose();
    coordinator.current = undefined;
    let closeFailure: unknown;
    try {
      await request({ kind: "close" });
    } catch (failure) {
      closeFailure = failure;
    } finally {
      store.dispatch(uiDelta({ coop: undefined }));
      store.dispatch(navigate("MAIN_MENU"));
      onClose();
    }
    if (closeFailure)
      store.dispatch(
        dialogOpen({
          open: true,
          title: "TV session cleanup failed",
          message: String(closeFailure),
        }),
      );
  };
  /** Release this shared request and settle any waiting leave/text operation.
   * Other pause blockers remain owned by the coordinator and its lifecycle effects. */
  const cancelGlobal = (message: string) => {
    const active = globalRequest.current;
    if (active?.kind === "text") {
      setTextOwner(undefined);
      coordinator.current?.setBlocker(`text:${active.id}`, null);
      void request({ kind: "cancel-text", requestId: active.id }).catch(
        (failure) => setError(String(failure)),
      );
    }
    if (active?.kind === "leave")
      coordinator.current?.resolveLeave(
        active.seatId,
        active.generation,
        active.id,
        message,
      );
    globalRequest.current = undefined;
    leaveRequest.current = undefined;
    setExitOwner(undefined);
    setSettingsOwner(undefined);
    setMenuOwner(undefined);
    setManualOwner(undefined);
    coordinator.current?.setInputGate("global-request", false);
  };
  const gateGlobal = () => {
    coordinator.current?.setInputGate("global-request", true);
    coordinator.current?.setBlocker("global-dialog", "TV session dialog open");
  };
  /** Keep settings and input ownership with the requesting seat during display recovery too. */
  const openSettings = (
    seatId: string,
    generation = routes.current.get(seatId) ?? 0,
    id: string = crypto.randomUUID(),
  ) => {
    if (globalRequest.current) return;
    globalRequest.current = { kind: "settings", seatId, generation, id };
    gateGlobal();
    setSettingsOwner(seatId);
    store.dispatch(navigate("SETTINGS"));
  };
  /** Company panes request to open the shared menu. Once it owns input, the
   * shell can close it. This also handles two open requests from one sample. */
  const openMenu = (seatId?: string, generation?: number, id?: string) => {
    const state = current.current;
    if (state.stage !== "play" || state.busy) return;
    const active = globalRequest.current;
    if (active) {
      if (
        seatId === undefined &&
        ["menu", "settings", "manual"].includes(active.kind)
      )
        cancelGlobal("Menu closed");
      return;
    }
    const owner =
      seatId ??
      state.seats.find((seat) =>
        state.devices.some(
          (device) => device.id === state.bindings[seat.id] && device.connected,
        ),
      )?.id;
    if (!owner) return;
    globalRequest.current = {
      kind: "menu",
      seatId: owner,
      generation: generation ?? routes.current.get(owner) ?? 0,
      id: id ?? crypto.randomUUID(),
    };
    shellController.current = undefined;
    gateGlobal();
    setMenuOwner(owner);
  };
  const activeShellRoute = () => {
    const controller = shellController.current;
    if (!controller) return;
    const { bindings, devices } = current.current;
    if (
      routes.current.get(controller.seatId) === controller.generation &&
      devices.some(
        (device) =>
          device.id === bindings[controller.seatId] && device.connected,
      )
    )
      return controller;
  };
  /** Transfer an open menu's request identity to its destination without releasing input.
   * The same pause and native overlay remain in force throughout the transition. */
  const menuAction = (kind: "settings" | "manual" | "leave") => {
    const active = globalRequest.current;
    if (!active || active.kind !== "menu") return;
    const requester =
      kind === "leave" ? (activeShellRoute() ?? active) : active;
    globalRequest.current = {
      ...active,
      kind,
      seatId: requester.seatId,
      generation: requester.generation,
    };
    setMenuOwner(undefined);
    if (kind === "settings") {
      setSettingsOwner(active.seatId);
      store.dispatch(navigate("SETTINGS"));
    } else if (kind === "manual") {
      setManualOwner(active.seatId);
      store.dispatch(navigate("MANUAL"));
    } else {
      setExitOwner(requester.seatId);
      setSaveFailed(false);
      setDiscarding(false);
    }
  };
  /** Open shared evidence in an active, connected company without competing with a modal request. */
  const showEvidence = (target: EvidenceTargetType) => {
    if (globalRequest.current) return;
    const state = current.current;
    const owner = state.seats.find(
      (seat) =>
        !state.summary?.players.find((player) => player.id === seat.id)
          ?.retired &&
        state.devices.some(
          (device) => device.id === state.bindings[seat.id] && device.connected,
        ),
    )?.id;
    const generation = owner && routes.current.get(owner);
    if (owner && generation)
      void request({
        kind: "send",
        seatId: owner,
        generation,
        message: { kind: "evidence", generation, target },
      });
  };
  /** Gate every company while the requesting route confirms a single whole-world save and exit. */
  const requestExit = (fallbackSeatId: string) => {
    if (globalRequest.current || current.current.busy) return;
    const requester = activeShellRoute() ?? {
      seatId: fallbackSeatId,
      generation: routes.current.get(fallbackSeatId) ?? 0,
    };
    globalRequest.current = {
      kind: "leave",
      ...requester,
      id: crypto.randomUUID(),
    };
    gateGlobal();
    setExitOwner(requester.seatId);
    setSaveFailed(false);
    setDiscarding(false);
  };
  /** Invalidate the failed session before rebuilding the join screen and save library.
   * Late completions cannot revive it; native failures remain visible after local reset. */
  const returnToSetup = async (destination: "join" | "library") => {
    const generation = ++starts.current;
    setBusy(true);
    const failures: string[] = [];
    platform.current?.dispose();
    platform.current = beginCouchPlatform();
    coordinator.current?.dispose();
    coordinator.current = undefined;
    try {
      await request({ kind: "close" });
    } catch (failure) {
      failures.push(String(failure));
    }
    if (!mounted.current || generation !== starts.current) return;
    routes.current.clear();
    globalRequest.current = undefined;
    leaveRequest.current = undefined;
    setBindings({});
    setReady([]);
    setSummary(undefined);
    setCommonGame(undefined);
    setRecovery([]);
    setInvalidLayout(false);
    setSessionFaultMessage(undefined);
    setSettingsOwner(undefined);
    setMenuOwner(undefined);
    setManualOwner(undefined);
    setExitOwner(undefined);
    setTextOwner(undefined);
    setControlsController(undefined);
    setSaved(undefined);
    setSeats(defaultSeats);
    logoCursors.current = recalledLogoCursors();
    setCursors(logoCursors.current);
    beforeLibrary.current = "join";
    setStage(destination);
    store.dispatch(uiDelta({ coop: undefined }));
    store.dispatch(navigate("MAIN_MENU"));
    setLibrary([]);
    try {
      await request({ kind: "setup" });
      const library = (await request({ kind: "list-saves" })) as {
        slots?: Saved[];
      };
      if (mounted.current && generation === starts.current)
        setLibrary(library.slots ?? []);
    } catch (failure) {
      failures.push(String(failure));
    } finally {
      if (mounted.current && generation === starts.current) {
        setError(failures.join(". "));
        setBusy(false);
      }
    }
  };
  useEffect(() => {
    mounted.current = true;
    const stopCursor = routeCouchCursor((source) => {
      if (source === "restore") restorePointer();
      else if (source === "controller") setSharedCursor(true);
    });
    const startCounter = starts;
    const pendingHolds = holds.current;
    platform.current = beginCouchPlatform();
    const toggleMenu = () => openMenu();
    window.addEventListener("electrify:couch-menu", toggleMenu);
    let live = true;
    const stop = desktop.onCouchEvent!((input) => {
      const event = input as NativeEvent;
      if (event.kind === "devices") {
        const next = (event.devices ?? []).map((device) => {
          const glyphs = {
            ...deviceGlyphs.current.get(device.id),
            ...device.glyphs,
          };
          deviceGlyphs.current.set(device.id, glyphs);
          return { ...device, glyphs };
        });
        // Native acknowledgments can settle before React commits this input frame.
        current.current.devices = next;
        setDevices(next);
        const state = current.current;
        const connected = new Set(
          next.filter((device) => device.connected).map((device) => device.id),
        );
        // Setup accepts new controllers. During play, only native seat routes
        // count here. The desktop input service handles shell menu frames.
        const playing = state.stage === "play";
        const assigned = new Set(Object.values(state.bindings));
        const hasController = playing
          ? [...assigned].some((id) => connected.has(id))
          : connected.size > 0;
        if (!hasController) setSharedCursor(false);
        else if (
          next.some(
            ({ id, connected, actions, sticks, dpadHorizontal }) =>
              connected &&
              (!playing ||
                (assigned.has(id) && event.routedControllers?.includes(id))) &&
              (actions.length ||
                dpadHorizontal ||
                sticks?.leftStick?.x ||
                sticks?.leftStick?.y ||
                sticks?.rightStick?.x ||
                sticks?.rightStick?.y),
          )
        )
          setSharedCursor(true);
        const retired = new Set(
          state.summary
            ? state.summary.players
                .filter((player) => player.retired)
                .map((player) => player.id)
            : Object.keys(state.saved?.outcomes ?? {}),
        );
        if (
          (state.stage === "configure" ||
            state.stage === "library" ||
            state.stage === "confirm") &&
          state.seats.some(
            (seat) =>
              !retired.has(seat.id) &&
              state.bindings[seat.id] &&
              !connected.has(state.bindings[seat.id]),
          )
        ) {
          if (state.busy) {
            ++starts.current;
            coordinator.current?.dispose();
            coordinator.current = undefined;
            platform.current?.dispose();
            platform.current = beginCouchPlatform();
            // Hold off fresh binds until the in-flight resume has settled.
            if (!resumingSave.current) {
              state.busy = false;
              setBusy(false);
            }
          }
          state.stage = "join";
          setReady([]);
          setStage("join");
          setError(
            "A controller disconnected. Reconnect it or join with another controller.",
          );
          return;
        }
        if (
          !state.saved &&
          (state.stage === "configure" || state.stage === "library")
        ) {
          // Setup uses the same per-device stream as joining. The ordinary desktop
          // input context can be warming up when the roster reveals the form.
          if (state.busy || closing.current) return;
          const candidates = next.filter(
            ({ id, connected }) =>
              connected &&
              (state.stage === "library" ||
                Object.values(state.bindings).includes(id)),
          );
          const intent = setupIntent(candidates);
          if (!intent) return;
          const { action, frame } = intent;
          presentSetupController(frame);
          if (action === "confirm") confirmInput();
          else if (
            action === "back" ||
            action === "menu" ||
            action === "menuAlt"
          ) {
            const scope = inputScope();
            if (scope.matches('[role="dialog"],[role="menu"],[role="listbox"]'))
              backInput();
            else if (state.stage === "library") setStage(beforeLibrary.current);
            else void close();
          } else moveInputFocus(action);
          return;
        }
        const activeGlobal = globalRequest.current;
        if (
          activeGlobal &&
          activeGlobal.kind !== "text" &&
          !state.busy &&
          !next.some(
            (device) =>
              device.id === state.bindings[activeGlobal.seatId] &&
              device.connected,
          )
        )
          cancelGlobal("The requesting controller disconnected");
        if (
          state.exitOwner &&
          !next.some(
            (device) =>
              device.id === state.bindings[state.exitOwner!] &&
              device.connected,
          )
        ) {
          if (!state.busy) {
            const pending = leaveRequest.current;
            if (pending)
              coordinator.current?.resolveLeave(
                pending.seatId,
                pending.generation,
                pending.requestId,
                "The requesting controller disconnected",
              );
            leaveRequest.current = undefined;
            setExitOwner(undefined);
          } else
            setError(
              "The requesting controller disconnected while saving. The complete checkpoint is still being written.",
            );
        }
        if (state.stage === "play") {
          for (const seat of state.seats) {
            const connected = next.some(
              (device) =>
                device.id === state.bindings[seat.id] && device.connected,
            );
            const retired = state.summary?.players.find(
              (player) => player.id === seat.id,
            )?.retired;
            coordinator.current?.setBlocker(
              `controller:${seat.id}`,
              connected || retired
                ? null
                : `${seat.name}: Controller disconnected`,
              !connected && !retired,
            );
          }
        }
        for (const [id, attempt] of bindingAttempts.current) {
          if (attempt.epoch !== starts.current)
            bindingAttempts.current.delete(id);
        }
        for (const [seatId, hold] of holds.current) {
          if (
            !next.some(
              (device) => device.id === hold.controllerId && device.confirmHeld,
            )
          )
            cancelHold(seatId);
        }
        if (
          state.stage === "join" &&
          !state.saved &&
          !state.busy &&
          store.getState().ui.coop?.hasSaves &&
          next.some(
            (device) =>
              device.connected &&
              (device.actions.includes("menu") ||
                device.actions.includes("menuAlt")),
          )
        ) {
          openLibrary("join");
          return;
        }
        for (const device of next) {
          if (!device.connected) continue;
          if (
            [
              ...bindingAttempts.current.values(),
              ...holds.current.values(),
            ].some((attempt) => attempt.controllerId === device.id)
          )
            continue;
          const assigned = state.seats.find(
            (seat) => state.bindings[seat.id] === device.id,
          );
          if (state.stage === "join" && !state.saved && !state.busy) {
            if (device.actions.length) presentSetupController(device);
            if (device.actions.includes("back")) {
              if (assigned?.utilityLogo) pickLogo(assigned.id);
              else if (
                assigned === state.seats[0] ||
                !state.bindings[state.seats[0].id]
              ) {
                void close();
                return;
              }
              continue;
            }
            if (assigned) {
              logoInput(assigned, device, state.seats);
              continue;
            }
          }
          if (!device.actions.includes("confirm")) continue;
          if (
            !assigned &&
            !state.busy &&
            (state.stage === "join" || state.stage === "play")
          ) {
            // A rejected reload can leave native ownership ahead of accepted UI state.
            // Use it only to retry that company; acceptance still requires a fresh ack.
            const nativeOwner = [...bindingFailures.current.values()].find(
              (failure) =>
                failure.epoch === starts.current &&
                failure.controllerId === device.id &&
                failure.nativeOwner !== undefined,
            )?.nativeOwner;
            const free = nextControllerSeat(
              state.seats,
              state.bindings,
              connected,
              retired,
              nativeOwner,
              new Set([
                ...bindingAttempts.current.keys(),
                ...holds.current.keys(),
              ]),
            );
            if (!free) continue;
            if (state.stage === "play" || state.saved) {
              void bindController(free, device.id);
            } else if (device.confirmHeld) {
              const timeout = setTimeout(() => {
                cancelHold(free.id);
                if (
                  current.current.stage === "join" &&
                  !current.current.busy &&
                  !current.current.saved
                )
                  void bindController(free, device.id);
              }, JOIN_HOLD_MS);
              holds.current.set(free.id, { controllerId: device.id, timeout });
              setJoining((value) => ({ ...value, [free.id]: device.id }));
            }
          } else if (assigned && state.stage === "confirm") {
            setReady((value) =>
              value.includes(assigned.id) ? value : [...value, assigned.id],
            );
          }
        }
      } else if (event.kind === "seat-attached") {
        routes.current.set(event.seatId, event.generation);
        sendCursor(event.generation, event.seatId);
        setRecovery((value) => value.filter((id) => id !== event.seatId));
        coordinator.current?.attachSeat(
          event.seatId,
          event.generation,
          (message) => {
            void request({
              kind: "send",
              seatId: event.seatId,
              generation: event.generation,
              message,
            });
          },
        );
        void request({
          kind: "send",
          seatId: event.seatId,
          generation: event.generation,
          message: {
            kind: "presentation",
            generation: event.generation,
            settings: store.getState().settings,
          },
        });
      } else if (event.kind === "shell-controller") {
        if (
          event.controllerId &&
          current.current.bindings[event.seatId] === event.controllerId &&
          routes.current.get(event.seatId) === event.generation
        ) {
          shellController.current = {
            seatId: event.seatId,
            generation: event.generation,
          };
          setControlsController(event.controllerId);
        }
      } else if (event.kind === "seat-message") {
        if (
          (event.message as { kind?: string } | null)?.kind === "cursor-restore"
        ) {
          if (routes.current.get(event.seatId) === event.generation)
            restorePointer();
          return;
        }
        coordinator.current?.receive(
          event.seatId,
          event.generation,
          event.message,
        );
      } else if (event.kind === "seat-lost") {
        if (routes.current.get(event.seatId) !== event.generation) return;
        if (
          globalRequest.current?.seatId === event.seatId &&
          globalRequest.current.generation === event.generation &&
          !current.current.busy
        )
          cancelGlobal("The requesting seat reconnected");
        routes.current.delete(event.seatId);
        coordinator.current?.detachSeat(event.seatId, event.generation);
        if (
          current.current.summary?.players.find(
            (player) => player.id === event.seatId,
          )?.retired
        )
          return;
        setError(
          `${current.current.seats.find(({ id }) => id === event.seatId)?.name ?? "A company"} lost its game view. Restore it to keep playing.`,
        );
        setRecovery((value) =>
          value.includes(event.seatId) ? value : [...value, event.seatId],
        );
      } else if (event.kind === "layout") {
        setInvalidLayout(!event.layout?.fits);
        if (event.layout?.zoom) setNativeZoom(event.layout.zoom);
        coordinator.current?.setInputGate("layout", !event.layout?.fits);
        coordinator.current?.setBlocker(
          "layout",
          event.layout?.fits
            ? null
            : "Restore a display area with at least 360 CSS pixels per company",
          true,
        );
      } else if (event.kind === "overlay-backdrop") {
        if (event.owner === null) setBackdrop(undefined);
        else if (
          event.owner === overlayOwner.current &&
          typeof event.owner === "string" &&
          typeof event.version === "number" &&
          typeof event.captureId === "number" &&
          event.viewport &&
          event.snapshots
        ) {
          setBackdrop({
            owner: event.owner,
            version: event.version,
            captureId: event.captureId,
            viewport: event.viewport,
            snapshots: event.snapshots.filter(
              (snapshot) =>
                routes.current.get(snapshot.seatId) === snapshot.generation,
            ),
          });
        }
      } else if (event.kind === "global-text") {
        if (event.open) {
          if (current.current.busy) {
            void request({ kind: "cancel-text", requestId: event.id });
            return;
          }
          cancelGlobal(
            "Steam text entry took control of the TV session dialog",
          );
          globalRequest.current = {
            kind: "text",
            seatId: event.seatId,
            generation: event.generation,
            id: event.id!,
          };
          setTextOwner(event.seatId);
          gateGlobal();
        } else if (globalRequest.current?.id === event.id) {
          globalRequest.current = undefined;
          setTextOwner(undefined);
          coordinator.current?.setInputGate("global-request", false);
        }
        coordinator.current?.setBlocker(
          `text:${event.id}`,
          event.open ? `${event.seatId}: Entering text in Steam` : null,
        );
      }
    });
    registerLocalCoopControls({
      start: (choice) => launch.current?.(choice),
      ready: () => {},
      back: () => void close(),
      copyCode: () => {},
      openSaves: () => {
        const { stage } = current.current;
        if (stage !== "join" && stage !== "configure") return;
        openLibrary(stage);
      },
    });
    void request({ kind: "setup" })
      .then((value) => {
        if (!live) return;
        const status = value as { available?: boolean; devices?: Device[] };
        setDevices(status.devices ?? []);
        if (!status.available)
          setError(
            "Local Co-op requires Steam Input. Start Electrify through Steam with installed controller bindings, including in Offline Mode.",
          );
      })
      .catch((failure) => setError(String(failure)));
    void request({ kind: "list-saves" })
      .then((value) => {
        if (live) setLibrary((value as { slots?: Saved[] }).slots ?? []);
      })
      .catch((failure) => setError(String(failure)));
    return () => {
      mounted.current = false;
      stopCursor();
      showCursor();
      startCounter.current++;
      platform.current?.dispose();
      live = false;
      stop();
      window.removeEventListener("electrify:couch-menu", toggleMenu);
      registerLocalCoopControls(undefined);
      for (const hold of pendingHolds.values()) clearTimeout(hold.timeout);
      pendingHolds.clear();
      coordinator.current?.dispose();
      void request({ kind: "close" }).catch((failure) =>
        console.error("TV session cleanup failed", failure),
      );
    };
    // The shell's lifetime spans setup, play and the save barrier.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allJoined = seats.every(
    (seat) =>
      saved?.outcomes[seat.id] ||
      devices.some(
        (device) => device.id === bindings[seat.id] && device.connected,
      ),
  );
  const advancing =
    stage === "join" &&
    !saved &&
    !busy &&
    allJoined &&
    seats.every((seat) => !!seat.utilityLogo);
  useEffect(() => {
    if (!advancing) return;
    const timeout = setTimeout(() => setStage("configure"), ROSTER_ADVANCE_MS);
    return () => clearTimeout(timeout);
  }, [advancing]);
  const freshSetup = !saved && stage !== "play";
  const setupReady =
    stage === "configure" ||
    (stage === "library" && beforeLibrary.current === "configure");
  useEffect(() => {
    if (stage === "configure") {
      for (const seat of seats)
        if (seat.utilityLogo) rememberLogo(seat.utilityLogo, seat.id);
    }
  }, [stage, seats]);
  useLayoutEffect(() => {
    if (!freshSetup) return;
    document.documentElement.dataset.couchSetupInput = "true";
    return () => {
      delete document.documentElement.dataset.couchSetupInput;
    };
  }, [freshSetup]);
  useLayoutEffect(() => {
    if (!freshSetup) return;
    const entering = !store.getState().ui.coop?.local;
    store.dispatch(
      uiDelta({
        ...(entering
          ? {
              previewDifficulty:
                readSetupPreferences(true)?.difficulty ?? "Employee",
            }
          : {}),
        coop: {
          local: true,
          localSetupReady: setupReady,
          role: "host",
          hostName: seats[0].name,
          players: seats.map((seat, index) => ({
            ...seat,
            host: index === 0,
            ready: false,
            connected: !!bindings[seat.id],
          })),
          ready: false,
          starting: busy && setupReady,
          hasSaves: library.length > 0,
        },
      }),
    );
    if (entering) store.dispatch(navigate("CUSTOM_GAME"));
  }, [freshSetup, setupReady, seats, bindings, library.length, busy]);

  useEffect(() => {
    let live = true;
    let focusRevision = 0;
    let powerRevision = 0;
    let nativeFocused: boolean | undefined;
    let power: DesktopPowerState | undefined;
    applyLifecycle.current = (owner) => {
      const foreground =
        nativeFocused !== false && document.visibilityState !== "hidden";
      const awake = !power || power.phase === "awake";
      owner.setInputGate("foreground", !foreground);
      owner.setInputGate("power", !awake);
      owner.setBlocker(
        "foreground",
        foreground ? null : "Game in background or Steam overlay open",
      );
      owner.setBlocker("power", awake ? null : "System sleeping or resuming");
    };
    const update = () => {
      if (coordinator.current) applyLifecycle.current?.(coordinator.current);
    };
    const stopFocus = desktop.onGameFocusChanged((focused) => {
      focusRevision++;
      nativeFocused = focused;
      update();
    });
    const stopPower = desktop.onPowerStateChanged?.((next) => {
      powerRevision++;
      power = next;
      update();
    });
    document.addEventListener("visibilitychange", update);
    refreshLifecycle.current = async () => {
      const focusAtRequest = focusRevision;
      const powerAtRequest = powerRevision;
      const state = await desktop.getState().catch(() => undefined);
      if (!live) return;
      // A newer event takes precedence over the snapshot while its reply was in flight.
      if (focusAtRequest === focusRevision && state?.gameFocused !== undefined)
        nativeFocused = state.gameFocused;
      if (powerAtRequest === powerRevision && state?.power) power = state.power;
      update();
    };
    void refreshLifecycle.current();
    return () => {
      live = false;
      applyLifecycle.current = undefined;
      refreshLifecycle.current = undefined;
      stopFocus();
      stopPower?.();
      document.removeEventListener("visibilitychange", update);
    };
  }, [desktop]);

  useEffect(() => {
    if (stage !== "play") return;
    const stopCheckpoint = registerShutdownCheckpoint(async (reason) => {
      coordinator.current?.setBlocker(
        "shutdown",
        "Saving before leaving or sleeping",
        reason === "quit",
      );
      try {
        await coordinator.current?.save(reason === "quit");
      } finally {
        if (reason === "suspend")
          coordinator.current?.setBlocker("shutdown", null);
      }
    });
    return stopCheckpoint;
  }, [desktop, stage]);

  /** Create one authoritative worker, then open native seats after shared state is ready.
   * Lifecycle tokens reject stale starts, and measured toolbar height reserves their bounds. */
  const start = async (choice?: MatchSpec) => {
    if ((!choice && !saved) || current.current.busy || !allJoined) return;
    current.current.busy = true;
    setBusy(true);
    const coop = store.getState().ui.coop;
    if (coop?.local)
      store.dispatch(uiDelta({ coop: { ...coop, starting: true } }));
    const generation = ++starts.current;
    setError("");
    setSessionFaultMessage(undefined);
    try {
      const [{ CouchCoordinator }, { createMultiplayerWorker }] =
        await Promise.all([
          import("./Coordinator"),
          import("../multiplayer/WorkerClient"),
        ]);
      if (!mounted.current || generation !== starts.current) return;
      const worker = createMultiplayerWorker();
      const accountPlatform = platform.current;
      const owner = new CouchCoordinator(worker, {
        afterSeatPaint,
        refreshLifecycle: async () => refreshLifecycle.current?.(),
        onAccountView: (view) => accountPlatform?.publish(view),
        /** Keep common calendar/event presentation separate from private company command replies. */
        onSharedView: (view) => {
          if (view.game) setCommonGame(view.game);
        },
        persist: async (world: World) => {
          const result = (await request({ kind: "write-save", world })) as {
            updatedAt: number;
          };
          setSaveTime(result.updatedAt);
        },
        /** Correlate one leave decision with its route, rejecting requests that would stack dialogs. */
        onLeave: (seatId, generation, message) => {
          if (globalRequest.current) {
            owner.resolveLeave(
              seatId,
              generation,
              message.requestId,
              "Another TV session dialog is open",
            );
            return;
          }
          globalRequest.current = {
            kind: "leave",
            seatId,
            generation,
            id: message.requestId,
          };
          gateGlobal();
          leaveRequest.current = {
            seatId,
            generation,
            requestId: message.requestId,
          };
          setSaveFailed(false);
          setDiscarding(false);
          setExitOwner(seatId);
        },
        onSettings: openSettings,
        onMenu: (seatId, generation, requestId) =>
          openMenu(seatId, generation, requestId),
        /** Promote worker faults to session recovery so ordinary dialog dismissal cannot resume play. */
        onError: (message: string) => {
          setError(message);
          if (coordinator.current?.getSnapshot().phase === "faulted")
            setSessionFaultMessage(message);
        },
        /** Release retired companies' controller blockers while retaining all other session blockers. */
        onSummary: (value) => {
          setSummary(value);
          value.players
            .filter((player) => player.retired)
            .forEach((player) => {
              coordinator.current?.setBlocker(`controller:${player.id}`, null);
              setRecovery((ids) => ids.filter((id) => id !== player.id));
            });
        },
      });
      coordinator.current = owner;
      applyLifecycle.current?.(owner);
      if (saved) owner.restore(saved, crypto.randomUUID());
      else if (choice)
        owner.start(choice, seats, crypto.randomUUID(), crypto.randomUUID());
      await new Promise<void>((resolve, reject) => {
        let stop = () => {};
        /** Settle native startup only after the worker publishes a playing baseline, or a terminal fault. */
        const sync = () => {
          const state = owner.getSnapshot();
          if (state.phase === "playing" && state.summary) {
            stop();
            resolve();
          } else if (state.phase === "faulted" || state.phase === "closed") {
            stop();
            reject(new Error(state.error ?? "The local session closed"));
          }
        };
        stop = owner.subscribe(sync);
        sync();
      });
      current.current.stage = "play";
      setStage("play");
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      if (!mounted.current || generation !== starts.current) return;
      await request({
        kind: "open",
        seats,
        ...measureLayout(),
        gutter: 8,
      });
      if (!mounted.current || generation !== starts.current) return;
      await request({
        kind: "layout",
        options: measureLayout(),
      });
    } catch (failure) {
      if (!mounted.current || generation !== starts.current) return;
      setError(String(failure));
      coordinator.current?.dispose();
      coordinator.current = undefined;
      // Clear any published match so the next start owns a fresh account and music run.
      platform.current?.dispose();
      platform.current = beginCouchPlatform();
      const failures = [String(failure)];
      try {
        await request({ kind: "close" });
        await request({ kind: "setup" });
      } catch (cleanupFailure) {
        failures.push(String(cleanupFailure));
      }
      if (!mounted.current || generation !== starts.current) return;
      setError(failures.join(". "));
      current.current.bindings = {};
      setBindings({});
      setReady([]);
      setStage("join");
      store.dispatch(uiDelta({ coop: undefined }));
      store.dispatch(navigate("MAIN_MENU"));
    } finally {
      if (mounted.current && generation === starts.current) {
        current.current.busy = false;
        setBusy(false);
      }
    }
  };
  launch.current = (choice) => void start(choice);
  useEffect(() => {
    if (stage !== "play" || !band.current) return;
    // A padding change can move the band without resizing it. Observe the new
    // box so native positions also update when its measured height stays put.
    const resize = new ResizeObserver(() => {
      void request({
        kind: "layout",
        options: measureLayout(),
      }).catch((failure) => setError(String(failure)));
    });
    resize.observe(band.current);
    return () => resize.disconnect();
  }, [stage, screenEdgePadding, measureLayout]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const playing = stage === "play";
    if (playing) document.documentElement.dataset.couchShellActive = "true";
    else delete document.documentElement.dataset.couchShellActive;
    // Unmount setup. Hiding it leaves portaled text in the gap between company views.
    setCouchShellPlaying(playing);
    return () => {
      delete document.documentElement.dataset.couchShellActive;
    };
  }, [stage]);
  useEffect(() => () => setCouchShellPlaying(false), []);

  useEffect(() => {
    void request({
      kind: "setup-confirm",
      value:
        stage === "confirm" || (stage === "join" && (!saved || !allJoined)),
    });
  }, [stage, saved, allJoined]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (
      stage === "confirm" &&
      !busy &&
      seats.every((seat) => saved?.outcomes[seat.id] || ready.includes(seat.id))
    )
      void start();
  }, [stage, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let previous = store.getState().settings;
    let live = true;
    let revision = 0;
    let refreshTimer: number | undefined;
    let paintFrame: number | undefined;
    /** Superseded preferences must not refresh an old image or reopen a disposed overlay. */
    const cancelRefresh = () => {
      window.clearTimeout(refreshTimer);
      if (paintFrame !== undefined) cancelAnimationFrame(paintFrame);
      refreshTimer = undefined;
      paintFrame = undefined;
    };
    const stop = store.subscribe(() => {
      const state = store.getState();
      if (settingsOwner && state.card.name !== "SETTINGS")
        cancelGlobal("Settings closed");
      if (manualOwner && state.card.name !== "MANUAL")
        cancelGlobal("Manual closed");
      if (previous === state.settings) return;
      const visualChange = !shallowEqual(
        seatPresentation(previous),
        seatPresentation(state.settings),
      );
      previous = state.settings;
      const lifecycle = starts.current;
      const owner = overlayOwner.current;
      const currentRevision = visualChange ? ++revision : revision;
      if (visualChange) cancelRefresh();
      const sent = [...routes.current].map(([seatId, generation]) =>
        request({
          kind: "send",
          seatId,
          generation,
          message: { kind: "presentation", generation, settings: previous },
        }),
      );
      void Promise.all(sent)
        .then(() => {
          if (!visualChange) return;
          /** A superseded preference, overlay owner or world cannot request another frame capture. */
          const current = () =>
            live &&
            mounted.current &&
            lifecycle === starts.current &&
            currentRevision === revision &&
            !!owner &&
            owner === overlayOwner.current;
          if (!current()) return;
          // Collapse rapid preference changes, then let both company documents
          // paint their final presentation before capturing the paused screens.
          refreshTimer = window.setTimeout(() => {
            if (!current()) return;
            paintFrame = requestAnimationFrame(() => {
              if (!current()) return;
              paintFrame = requestAnimationFrame(() => {
                if (current())
                  void request({ kind: "refresh-overlay" }).catch((failure) => {
                    if (current()) setError(String(failure));
                  });
              });
            });
          }, 120);
        })
        .catch((failure) => {
          if (
            live &&
            mounted.current &&
            lifecycle === starts.current &&
            currentRevision === revision
          )
            setError(String(failure));
        });
    });
    return () => {
      live = false;
      stop();
      cancelRefresh();
    };
  }, [settingsOwner, manualOwner]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const active = globalRequest.current;
    if (
      !busy &&
      active &&
      active.kind !== "text" &&
      !devices.some(
        (device) => device.id === bindings[active.seatId] && device.connected,
      )
    )
      cancelGlobal("The requesting controller disconnected");
  }, [busy, devices, bindings]); // eslint-disable-line react-hooks/exhaustive-deps

  const missing =
    stage === "play"
      ? seats.filter(
          (seat) =>
            !summary?.players.find((player) => player.id === seat.id)
              ?.retired &&
            !devices.some(
              (device) => device.id === bindings[seat.id] && device.connected,
            ),
        )
      : [];
  const globalOwner =
    textOwner ||
    settingsOwner ||
    manualOwner ||
    menuOwner ||
    exitOwner ||
    (summary?.complete
      ? (seats.find((seat) =>
          devices.some(
            (device) => device.id === bindings[seat.id] && device.connected,
          ),
        )?.id ?? "local-p1")
      : undefined) ||
    (recovery.length || invalidLayout || missing.length || sessionFault
      ? (seats.find((seat) =>
          devices.some(
            (device) => device.id === bindings[seat.id] && device.connected,
          ),
        )?.id ?? "local-p1")
      : undefined);
  useLayoutEffect(() => {
    overlayOwner.current = globalOwner;
  }, [globalOwner]);
  useEffect(() => {
    if (stage !== "play") return;
    if (!globalOwner) setBackdrop(undefined);
    coordinator.current?.setBlocker(
      "global-dialog",
      globalOwner ? "TV session dialog open" : null,
    );
    coordinator.current?.setInputGate("global-dialog", !!globalOwner);
    const leave = exitOwner ? globalRequest.current : undefined;
    let live = true;
    void request({
      kind: "overlay",
      seatId: globalOwner ?? null,
      shared: !!globalOwner && !textOwner && !exitOwner,
    })
      .then(() => {
        if (live && leave && globalRequest.current === leave)
          setRoutedExit(leave.id);
      })
      .catch((failure) => {
        if (!live) return;
        if (leave && globalRequest.current === leave)
          cancelGlobal("Could not route the save confirmation");
        setError(String(failure));
      });
    return () => {
      live = false;
    };
  }, [globalOwner, stage, textOwner, exitOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  const sharedGame = useMemo(
    () =>
      commonGame && { ...commonGame, date: summary?.date ?? commonGame.date },
    [commonGame, summary?.date],
  );
  const completedLocalMatch = summary?.complete ? summary : undefined;
  const localScenario = commonGame && activeScenario(commonGame);
  const localDifficulty = commonGame?.difficulty;
  useEffect(() => {
    if (
      !completedLocalMatch ||
      !localDifficulty ||
      !commonGame?.multiplayer?.standardSetup
    )
      return;
    const playerCount = completedLocalMatch.players.length;
    const board = coopScoreBoard(localScenario, localDifficulty, playerCount);
    const entry =
      board && winningScore(completedLocalMatch.results ?? [], playerCount);
    if (!board || !entry) return;
    try {
      saveLocalCoopScore(board, completedLocalMatch.matchId, entry);
      setScoreSaveFailure(undefined);
    } catch (_error) {
      setScoreSaveFailure(completedLocalMatch.matchId);
    }
  }, [
    completedLocalMatch,
    localScenario,
    localDifficulty,
    commonGame?.multiplayer?.standardSetup,
  ]);
  const sharedState = sharedGame && { ...store.getState(), game: sharedGame };
  const exitPending = !!exitOwner && routedExit !== globalRequest.current?.id;
  const keepPlaying = () => {
    if (busy || exitPending) return;
    cancelGlobal("Save & Quit cancelled");
  };
  const controlsOwner = menuOwner || settingsOwner || manualOwner;
  const controlsDevice = devices.find(
    (device) =>
      device.id === (controlsController ?? bindings[controlsOwner ?? ""]),
  );
  const controls = controlsOwner ? (
    <>
      <ControlsLegend glyphs={controlsDevice?.glyphs ?? {}} />
      {error && (
        <p className="couchMenuNotice" role="alert">
          {error}
        </p>
      )}
    </>
  ) : undefined;
  return (
    <CouchColors.Provider value={assignUtilityColors(seats)}>
      {stage === "play" && backdrop && backdrop.owner === globalOwner && (
        <CouchBackdrop backdrop={backdrop} onReady={acknowledgeBackdrop} />
      )}
      {stage === "play" && (
        <div ref={band} className="couchBand" data-couch-shell="true">
          {sharedGame && summary && (
            <CouchToolbar
              game={sharedGame}
              clockType={clockType}
              statusScale={nativeZoom}
              menuOpen={!!menuOwner}
              onMenuClose={() => cancelGlobal("Menu closed")}
              onSettings={() => menuAction("settings")}
              onManual={() => menuAction("manual")}
              onSaveQuit={() => menuAction("leave")}
              onEvidence={showEvidence}
              menuFooter={menuOwner ? controls : undefined}
              upcoming={sharedState && selectUpcomingStoryEvents(sharedState)}
              activeEvents={sharedState && selectActiveEventGroups(sharedState)}
            />
          )}
        </div>
      )}
      {freshSetup &&
        rosterSlot &&
        createPortal(
          <>
            {stage !== "library" && error && (
              <Typography role="alert" color="error">
                {error}
              </Typography>
            )}
            <JoinRoster
              seats={seats}
              joined={bindings}
              joining={joining}
              devices={devices}
              cursors={cursors}
              advancing={advancing}
              complete={setupReady}
              onPick={pickLogo}
              onColor={pickColor}
            />
          </>,
          rosterSlot,
        )}
      <Dialog
        open={
          (stage === "join" && !!saved) ||
          stage === "confirm" ||
          stage === "library"
        }
        fullWidth
        maxWidth="sm"
        aria-labelledby="couch-title"
        slotProps={stage === "library" ? undefined : confirmClaimsController}
        onClose={(_event, reason) => {
          if (reason !== "escapeKeyDown" || busy) return;
          if (stage === "library") {
            setStage(beforeLibrary.current);
            return;
          }
          void close();
        }}
      >
        <DialogTitle id="couch-title">
          {stage === "confirm"
            ? "Resume local co-op"
            : stage === "library"
              ? "Local saved games"
              : "Local Co-op"}
        </DialogTitle>
        <DialogContent className="couchJoinContent">
          {error && (
            <Typography role="alert" color="error">
              {error}
            </Typography>
          )}
          {stage !== "library" && saved && (
            <>
              <div className="couchRoster">
                {seats.map((seat) => (
                  <div key={seat.id}>
                    <CouchPlayerText seatId={seat.id}>
                      {seat.name}
                    </CouchPlayerText>
                    <Typography>
                      {saved.outcomes[seat.id]
                        ? "Retired"
                        : ready.includes(seat.id)
                          ? "Ready"
                          : bindings[seat.id] &&
                              devices.some(
                                (device) =>
                                  device.id === bindings[seat.id] &&
                                  device.connected,
                              )
                            ? "Controller joined"
                            : "Press Confirm on your controller"}
                    </Typography>
                  </div>
                ))}
              </div>
              {stage === "confirm" && (
                <Typography>Press Confirm when ready.</Typography>
              )}
            </>
          )}
          {stage === "library" && (
            <TransitionGroup
              component={null}
              childFactory={(
                child: React.ReactElement<
                  React.ComponentProps<typeof RemovalCollapse>
                >,
              ) =>
                cloneElement(child, {
                  animate: child.props.id === exitingCampaign.current,
                })
              }
            >
              {displayedLibrary.map((slot) => (
                <RemovalCollapse key={slot.id} id={slot.id}>
                  <div>
                    <Button
                      disabled={busy}
                      data-dialog-primary
                      onClick={() => void resumeSave(slot)}
                    >
                      Resume {slot.name} ·{" "}
                      {new Date(slot.updatedAt).toLocaleString()}
                    </Button>
                    <Button
                      disabled={busy}
                      aria-label={`Delete ${slot.name}`}
                      onClick={() => setDeleting(slot)}
                    >
                      Delete
                    </Button>
                  </div>
                </RemovalCollapse>
              ))}
            </TransitionGroup>
          )}
        </DialogContent>
        {stage === "library" && (
          <DialogActions>
            <Button
              disabled={busy}
              onClick={() => setStage(beforeLibrary.current)}
            >
              Back
            </Button>
          </DialogActions>
        )}
        {saved && (
          <DialogActions>
            <Button disabled={busy} onClick={() => void close()}>
              Back
            </Button>
            {stage === "join" ? (
              <Button
                variant="contained"
                disabled={busy || !allJoined}
                onClick={() => {
                  setReady([]);
                  setStage("confirm");
                }}
              >
                Review saved game
              </Button>
            ) : (
              <Button
                variant="contained"
                disabled={
                  busy ||
                  !allJoined ||
                  seats.some(
                    (seat) =>
                      !saved.outcomes[seat.id] && !ready.includes(seat.id),
                  )
                }
                onClick={() => void start()}
              >
                Start
              </Button>
            )}
          </DialogActions>
        )}
      </Dialog>
      <Dialog open={!!textOwner} fullWidth maxWidth="sm">
        <DialogTitle>
          <CouchPlayerText seatId={textOwner}>
            {seats.find((seat) => seat.id === textOwner)?.name}
          </CouchPlayerText>
          : entering text
        </DialogTitle>
        <DialogContent>
          Finish or cancel the Steam text dialog to return to all companies.
        </DialogContent>
      </Dialog>
      <CouchDialog
        open={!!settingsOwner}
        controls={settingsOwner ? controls : undefined}
        onClose={() => cancelGlobal("Settings closed")}
        fullWidth
        maxWidth="md"
        className="couchSettingsDialog"
        aria-label="Settings"
        slotProps={{ paper: { "aria-label": "Settings" } }}
      >
        <SettingsContainer onBack={() => cancelGlobal("Settings closed")} />
      </CouchDialog>
      <CouchDialog
        open={!!manualOwner}
        controls={manualOwner ? controls : undefined}
        onClose={() => cancelGlobal("Manual closed")}
        fullWidth
        maxWidth="md"
        aria-label="TV session manual"
      >
        <DialogTitle>Manual</DialogTitle>
        <DialogContent>
          <ManualContainer onBack={() => cancelGlobal("Manual closed")} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => cancelGlobal("Manual closed")}>
            Return to all companies
          </Button>
        </DialogActions>
      </CouchDialog>
      <Dialog
        open={!!summary?.complete && !exitOwner}
        fullWidth
        maxWidth="sm"
        aria-labelledby="coop-result-title"
        className="coopMatchDialog"
        slotProps={confirmClaimsController}
      >
        <MatchResultTitle results={summary?.results ?? []} />
        <DialogContent>
          {!seats.some((seat) =>
            devices.some(
              (device) => device.id === bindings[seat.id] && device.connected,
            ),
          ) && (
            <Typography>
              Press Confirm on a controller to operate these results as{" "}
              <CouchPlayerText seatId={seats[0].id}>
                {seats[0].name}
              </CouchPlayerText>
              . Company results keep their original identities.
            </Typography>
          )}
          <MatchResult
            results={summary?.results ?? []}
            scenario={localScenario}
            companyName={(company) => (
              <CouchPlayerText seatId={company.id}>
                {company.name}
              </CouchPlayerText>
            )}
          />
          {scoreSaveFailure && scoreSaveFailure === summary?.matchId && (
            <Typography role="alert" variant="body2" sx={{ mt: 2 }}>
              Couldn’t save the team score on this device.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            variant="contained"
            onClick={() => requestExit(globalOwner ?? "local-p1")}
          >
            Save & return to setup
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={!!exitOwner}
        fullWidth
        maxWidth="sm"
        onClose={(_event, reason) => {
          if (reason === "escapeKeyDown") keepPlaying();
        }}
      >
        <DialogTitle>
          {discarding
            ? "Exit without the newest progress?"
            : "Save & Quit for everyone?"}
        </DialogTitle>
        <DialogContent>
          <Typography>
            <CouchPlayerText seatId={exitOwner}>
              {seats.find((seat) => seat.id === exitOwner)?.name}
            </CouchPlayerText>{" "}
            wants to end this TV session. Save all companies together on this
            device.
          </Typography>
          {error && <Typography role="alert">{error}</Typography>}
          {discarding && (
            <Typography>
              The last successful local save is{" "}
              {saveTime ? new Date(saveTime).toLocaleString() : "unavailable"}.
              Changes since that save will be lost for every company.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy || exitPending} onClick={keepPlaying}>
            Keep playing
          </Button>
          {saveFailed && (
            <Button
              color="error"
              disabled={busy || exitPending}
              onClick={() => {
                if (discarding) void close();
                else setDiscarding(true);
              }}
            >
              {discarding
                ? "Confirm exit without newest progress"
                : "Exit without newest progress"}
            </Button>
          )}
          <Button
            disabled={busy || exitPending}
            onClick={() => {
              setBusy(true);
              setSaveFailed(false);
              void coordinator.current
                ?.save(true)
                .then(() =>
                  summary?.complete ? returnToSetup("join") : close(),
                )
                .catch((failure) => {
                  setError(String(failure));
                  setSaveFailed(true);
                })
                .finally(() => setBusy(false));
            }}
          >
            Save & Quit
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={!!deleting}
        fullWidth
        maxWidth="sm"
        slotProps={{ transition: { onExited: () => setRemoved(undefined) } }}
      >
        <DialogTitle>Delete {deleting?.name}?</DialogTitle>
        <DialogContent>
          This removes the complete local campaign for all its companies from
          this device.
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setDeleting(undefined)}>
            Keep save
          </Button>
          <Button
            disabled={busy}
            color="error"
            onClick={() => {
              if (!deleting) return;
              const id = deleting.id;
              setBusy(true);
              void request({ kind: "delete-save", id })
                .then(() => {
                  exitingCampaign.current = id;
                  setRemoved({
                    slot: deleting,
                    index: library.findIndex((slot) => slot.id === id),
                  });
                  setLibrary((slots) => slots.filter((slot) => slot.id !== id));
                  setDeleting(undefined);
                })
                .catch((failure) => setError(String(failure)))
                .finally(() => setBusy(false));
            }}
          >
            Delete local campaign
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={
          stage === "play" &&
          !exitOwner &&
          !settingsOwner &&
          !manualOwner &&
          !menuOwner &&
          !textOwner &&
          !!(recovery.length || missing.length || invalidLayout || sessionFault)
        }
        fullWidth
        maxWidth="sm"
        slotProps={
          missing.length && !recovery.length && !sessionFault
            ? confirmClaimsController
            : undefined
        }
      >
        <DialogTitle>TV session paused</DialogTitle>
        <DialogContent>
          {sessionFault && (
            <Typography role="alert">
              {sessionFaultMessage} Resume a complete saved checkpoint; progress
              after the last local save may be lost.
            </Typography>
          )}
          {invalidLayout && (
            <Typography>
              Increase the display area, reduce interface scale or screen-edge
              padding, or save and quit.
            </Typography>
          )}
          {missing.map((seat) => (
            <Typography key={seat.id}>
              <CouchPlayerText seatId={seat.id}>{seat.name}</CouchPlayerText>:
              controller disconnected. Reconnect its assigned controller.
            </Typography>
          ))}
          {!!missing.length && (
            <Typography>
              Press Confirm on an unused controller to claim{" "}
              <CouchPlayerText seatId={missing[0].id}>
                {missing[0].name}
              </CouchPlayerText>
              . The other companies keep their assignments.
            </Typography>
          )}
          {!!recovery.length && !sessionFault && error && (
            <Typography role="alert">{error}</Typography>
          )}
          <Typography sx={{ mb: recovery.length ? 1.5 : 0 }}>
            After recovery, each active player selects a running speed to
            resume.
          </Typography>
          {recovery.map((id, index) => (
            <Button
              key={id}
              data-dialog-primary={
                !sessionFault && index === 0 ? true : undefined
              }
              onClick={() => {
                setError("");
                void request({ kind: "reload-seat", seatId: id }).catch(
                  (failure) => setError(String(failure)),
                );
              }}
            >
              <span>
                Restore{" "}
                <CouchPlayerText seatId={id}>
                  {seats.find((seat) => seat.id === id)?.name}
                </CouchPlayerText>
              </span>
            </Button>
          ))}
        </DialogContent>
        <DialogActions>
          {invalidLayout && !sessionFault && globalOwner && (
            <Button onClick={() => openSettings(globalOwner)}>
              Display settings
            </Button>
          )}
          {sessionFault ? (
            <Button
              data-dialog-primary
              disabled={busy}
              onClick={() => void returnToSetup("library")}
            >
              Return to local saved games
            </Button>
          ) : (
            <Button onClick={() => requestExit(globalOwner ?? "local-p1")}>
              Save & Quit for everyone
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </CouchColors.Provider>
  );
}
