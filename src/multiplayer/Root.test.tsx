import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import * as simulationData from "../data/SimulationData";
import { LOCATIONS } from "../Constants";
import * as globals from "../Globals";
import * as desktop from "../Desktop";
import { useDesktopState } from "../DesktopState";
import { startDesktopSaves } from "../DesktopSaves";
import { sessionChanged } from "../SaveLibrary";
import { saveRepository } from "../SaveSession";
import { store } from "../Store";
import { loaded, quit, resume } from "../reducers/GameActions";
import { createGame } from "../testing/Simulator";
import { MultiplayerSession, SessionState } from "./Session";
import { showMultiplayerLobby } from "./Registry";
import MultiplayerRoot from "./Root";
import { CrossplayApiError } from "./CrossplayApi";
import { clearDesktopUpdateInvite } from "./CrossplayInvite";
import * as publishedVersion from "./PublishedVersion";
import type { RoomView } from "./Types";
import { slotClaim } from "./Slots";

jest.mock("../AppVersion", () => ({
  get APP_VERSION() {
    return process.env.REACT_APP_VERSION || "dev";
  },
}));
jest.mock("../DesktopState", () => ({ useDesktopState: jest.fn() }));
jest.mock("./WorkerClient", () => ({}));
jest.mock("./Session", () => ({
  ...jest.requireActual("./Session"),
  MultiplayerSession: jest.fn(),
}));
jest.mock("../couch/Root", () => ({ onClose }: { onClose: () => void }) => (
  <button onClick={onClose}>Leave couch setup</button>
));
jest.mock("../helpers/WaitForLoad", () => ({
  waitForLoad: () => Promise.resolve(),
}));
jest.mock("../SaveSession", () => ({
  ...jest.requireActual("../SaveSession"),
  runSaveTransition: async (enter: () => void) => {
    enter();
    return true;
  },
}));

const desktopBuild = process.env.REACT_APP_DESKTOP;

afterEach(() => {
  if (desktopBuild === undefined) delete process.env.REACT_APP_DESKTOP;
  else process.env.REACT_APP_DESKTOP = desktopBuild;
  sessionStorage.clear();
  clearDesktopUpdateInvite();
  jest.mocked(useDesktopState).mockReset();
  jest.restoreAllMocks();
  store.dispatch(quit());
});

function renderRoot(
  initialize: MultiplayerSession["initialize"] = async () => {},
) {
  const listeners = new Set<() => void>();
  let snapshot: SessionState = {
    lobby: { available: true, selfId: "host", members: [], connected: [] },
    pending: false,
    busy: false,
    waitingForHost: false,
    loadingSaves: false,
  };
  const session = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    initialize,
    onlineCampaigns: true,
    canLeaveInterruption: jest.fn(() => false),
    isWaitingForHostToResume: jest.fn(() => false),
    hasStoppedReplica: () => false,
    dispose: () => {},
    save: jest.fn().mockResolvedValue(undefined),
    setActivity: () => {},
    join: jest.fn().mockResolvedValue(undefined),
    resumeBlocker: () => undefined,
    claimSlot: jest.fn().mockResolvedValue(undefined),
  };
  jest
    .mocked(MultiplayerSession)
    .mockImplementation(() => session as unknown as MultiplayerSession);
  const { unmount } = render(
    <Provider store={store}>
      <MultiplayerRoot />
    </Provider>,
  );
  const notify = async (update: Partial<SessionState>) => {
    await act(async () => {
      snapshot = { ...snapshot, ...update };
      listeners.forEach((listener) => listener());
    });
  };
  return { session, notify, unmount };
}

const pausedView: RoomView = {
  matchId: "match",
  epoch: "epoch",
  revision: 1,
  speed: "PAUSED",
  reason: "Paused",
  readyRequired: true,
  ready: [],
  disconnected: [],
  lastSequence: 0,
  grids: [],
};

async function renderDesktopHost(offlineSteamId?: string) {
  const onBeforeQuit = jest.fn((_callback: () => void) => () => {});
  const onPowerStateChanged = jest.fn(
    (_callback: (power: desktop.DesktopPowerState) => void) => () => {},
  );
  const readyToQuit = jest.fn();
  const writeSaveLibrary = jest
    .fn()
    .mockResolvedValue({ cloudState: "disabled" });
  const bridge: Pick<
    desktop.DesktopBridge,
    | "apiVersion"
    | "getState"
    | "onStateChanged"
    | "onBeforeQuit"
    | "onPowerStateChanged"
    | "readyToQuit"
    | "writeSaveLibrary"
  > = {
    apiVersion: 1,
    getState: async () => ({
      display: { width: 1280, height: 720, fullscreen: false, resolutions: [] },
      steam: {
        available: true,
        online: !offlineSteamId,
        cloudEnabled: !!offlineSteamId,
        steamId: offlineSteamId,
      },
    }),
    onStateChanged: () => () => {},
    onBeforeQuit,
    onPowerStateChanged,
    readyToQuit,
    writeSaveLibrary,
  };
  process.env.REACT_APP_DESKTOP = "true";
  jest
    .spyOn(desktop, "getDesktop")
    .mockReturnValue(bridge as desktop.DesktopBridge);
  jest.spyOn(saveRepository, "list").mockResolvedValue([]);
  jest.spyOn(saveRepository, "pendingCloudDeletes").mockResolvedValue([]);
  jest.spyOn(saveRepository, "backup").mockResolvedValue({
    version: 1,
    saves: [],
    payloads: [],
    sync: [],
  });
  const { session, notify } = renderRoot();
  await notify({
    view: pausedView,
    lobby: { ...session.getSnapshot().lobby, hostId: "host" },
  });
  const dispatch = jest.fn();
  const stop = startDesktopSaves({ ...store, dispatch });
  return {
    save: session.save,
    readyToQuit,
    writeSaveLibrary,
    dispatch,
    quit: onBeforeQuit.mock.calls[0][0],
    powerChanged: onPowerStateChanged.mock.calls[0][0],
    stop,
  };
}

test("quitting before Steam history loads writes one local checkpoint", async () => {
  const { readyToQuit, writeSaveLibrary, quit, stop } =
    await renderDesktopHost("76561198000000001");
  try {
    quit();
    await waitFor(() => expect(readyToQuit).toHaveBeenCalledWith(true));
    expect(writeSaveLibrary.mock.calls).toEqual([
      [expect.objectContaining({ version: 1 }), false],
    ]);
  } finally {
    stop();
  }
});

test("a failed host checkpoint returns the failed native quit result and can be retried", async () => {
  const { save, readyToQuit, writeSaveLibrary, quit, stop } =
    await renderDesktopHost();
  save.mockRejectedValueOnce(new Error("Host checkpoint failed"));
  try {
    quit();
    await waitFor(() => expect(readyToQuit).toHaveBeenCalledWith(false));
    expect(save).toHaveBeenCalledWith(true, false);
    expect(writeSaveLibrary).toHaveBeenCalled();
    quit();
    await waitFor(() => expect(readyToQuit).toHaveBeenLastCalledWith(true));
    expect(save).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});

test("a failed host checkpoint during system sleep reports the renderer save error", async () => {
  const { save, dispatch, writeSaveLibrary, powerChanged, stop } =
    await renderDesktopHost();
  save.mockRejectedValueOnce(new Error("Host checkpoint failed"));
  try {
    powerChanged({ phase: "suspended", generation: 1 });
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith({
        type: sessionChanged.type,
        payload: { saveState: "failed", saveError: expect.any(String) },
      }),
    );
    expect(save).toHaveBeenCalledWith(true, true);
    expect(writeSaveLibrary).toHaveBeenCalled();
  } finally {
    stop();
  }
});

const invitation = "abcdefghijklmnopqrstuv";
const newerInvitation = "zyxwvutsrqponmlkjihgfe";

function renderWithSteamInvites(online = true) {
  jest.mocked(useDesktopState).mockReturnValue({
    display: { width: 1280, height: 720, fullscreen: false, resolutions: [] },
    steam: { available: true, online, cloudEnabled: false },
  });
  let receive: (() => void) | undefined;
  let token: string | undefined;
  const bridge: Pick<
    desktop.DesktopBridge,
    | "apiVersion"
    | "couchRequest"
    | "steamEdition"
    | "crossplayRequest"
    | "onCrossplayInvite"
    | "takeCrossplayInvite"
    | "quit"
  > = {
    apiVersion: 1,
    steamEdition: true,
    crossplayRequest: jest.fn(),
    couchRequest: jest.fn(),
    onCrossplayInvite: (callback) => {
      receive = callback;
      return () => {};
    },
    quit: jest.fn().mockResolvedValue(undefined),
    takeCrossplayInvite: async () => {
      const pending = token;
      token = undefined;
      return pending;
    },
  };
  process.env.REACT_APP_DESKTOP = "true";
  jest
    .spyOn(desktop, "getDesktop")
    .mockReturnValue(bridge as desktop.DesktopBridge);
  const { session, unmount } = renderRoot();
  const invite = async (value: string) => {
    token = value;
    await act(async () => receive?.());
  };
  return { join: session.join, invite, quit: bridge.quit, unmount };
}

test("an incoming Steam link opens a join prompt without exposing its token", async () => {
  const login = jest.spyOn(globals, "login");
  const { join, invite } = renderWithSteamInvites();
  await invite(invitation);
  expect(join).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog", { name: "Play online" });
  expect(
    screen.queryByRole("textbox", { name: "Invite code" }),
  ).not.toBeInTheDocument();
  expect(dialog.outerHTML).not.toContain(invitation);
  await userEvent.click(screen.getByRole("button", { name: "Join" }));
  expect(join).toHaveBeenCalledWith(invitation);
  expect(login).not.toHaveBeenCalled();
  expect(screen.queryByRole("group", { name: "Sign in" })).toBeNull();
});

test.each(["apple", "google"] as const)(
  "a signed-out invite retries the same link with %s after cancellation",
  async (provider) => {
    globals.firebaseAppAuth!.confirmSignedOut();
    let cancel!: (success: boolean) => void;
    const login = jest
      .spyOn(globals, "login")
      .mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          cancel = resolve;
        }),
      )
      .mockResolvedValueOnce(true);
    window.history.replaceState(null, "", `/#invite=${invitation}`);
    const { session } = renderRoot();
    const prompt = await screen.findByRole("button", {
      name: provider === "apple" ? "Sign in with Apple" : "Sign in with Google",
    });
    expect(login).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Sign in with Google" }),
      ).toHaveFocus(),
    );
    await userEvent.click(prompt);
    expect(login).toHaveBeenCalledWith({ provider, mailingList: false });
    expect(prompt).toBeDisabled();
    prompt.blur();
    await act(async () => cancel(false));
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
    expect(session.join).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Enter another code" }),
    ).toBeNull();
    await userEvent.click(prompt);
    await waitFor(() => expect(session.join).toHaveBeenCalledWith(invitation));
    expect(session.join).toHaveBeenCalledTimes(1);
  },
);

test("web players can sign in with Apple before hosting or entering a code", async () => {
  globals.firebaseAppAuth!.confirmSignedOut();
  const login = jest.spyOn(globals, "login").mockResolvedValue(false);
  renderRoot();
  act(showMultiplayerLobby);
  await userEvent.click(
    await screen.findByRole("button", { name: "Sign in with Apple" }),
  );
  expect(login).toHaveBeenCalledWith({ provider: "apple", mailingList: false });
});

test("a web invite can open in Steam while the browser requires an update", async () => {
  const build = process.env.REACT_APP_VERSION;
  const app = process.env.REACT_APP_STEAM_APP_ID;
  process.env.REACT_APP_VERSION = "01jan26-0000";
  process.env.REACT_APP_STEAM_APP_ID = "123456";
  jest
    .spyOn(publishedVersion, "multiplayerUpdateRequired")
    .mockResolvedValue(true);
  try {
    window.history.replaceState(null, "", `/#invite=${invitation}`);
    renderRoot();
    expect(
      await screen.findByRole("dialog", { name: "Update required" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Open in Steam" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Refresh to update" }),
    ).toBeEnabled();
  } finally {
    if (build === undefined) delete process.env.REACT_APP_VERSION;
    else process.env.REACT_APP_VERSION = build;
    if (app === undefined) delete process.env.REACT_APP_STEAM_APP_ID;
    else process.env.REACT_APP_STEAM_APP_ID = app;
  }
});

test("quit to update reopens the consumed Steam invitation and joining clears it", async () => {
  const build = process.env.REACT_APP_VERSION;
  process.env.REACT_APP_VERSION = "01jan26-0000";
  const check = jest
    .spyOn(publishedVersion, "multiplayerUpdateRequired")
    .mockResolvedValue(true);
  const user = userEvent.setup();
  try {
    const { invite, quit, unmount } = renderWithSteamInvites();
    await invite(invitation);
    await user.click(
      await screen.findByRole("button", { name: "Quit to update" }),
    );
    expect(quit).toHaveBeenCalledTimes(1);
    unmount();
    sessionStorage.clear();
    check.mockResolvedValue(false);
    const { join, unmount: unmountUpdated } = renderWithSteamInvites();
    await user.click(await screen.findByRole("button", { name: "Join" }));
    await waitFor(() => expect(join).toHaveBeenCalledWith(invitation));
    unmountUpdated();
    renderWithSteamInvites();
    expect(
      screen.queryByRole("dialog", { name: "Play with friends" }),
    ).not.toBeInTheDocument();
  } finally {
    if (build === undefined) delete process.env.REACT_APP_VERSION;
    else process.env.REACT_APP_VERSION = build;
  }
});

test("the campaign assignment identifies a saved company that I take over", async () => {
  const { notify, session } = renderRoot();
  const saved = { id: "saved-player", name: "Ada" };
  const entrant = { id: "host", name: "Bea" };
  const campaign = {
    id: "campaign",
    name: "Co-op save",
    players: [saved],
    requiredPlayerIds: [saved.id],
  };
  const lobby = {
    available: true,
    lobbyId: "room",
    hostId: entrant.id,
    selfId: entrant.id,
    members: [entrant],
    connected: [],
  };
  await notify({ lobby, pendingCampaign: campaign });
  const company = screen.getByRole("listitem", { name: "Ada's company" });
  await userEvent.click(
    within(company).getByRole("button", { name: "Take Ada's company" }),
  );
  expect(session.claimSlot).toHaveBeenCalledWith(saved.id);
  await notify({
    lobby: {
      ...lobby,
      members: [{ ...entrant, slot: slotClaim(campaign.id, saved.id) }],
    },
  });
  expect(within(company).getByText("You", { exact: true })).toBeVisible();
});

test("an invalid link can be replaced with a manual code", async () => {
  const { join, invite } = renderWithSteamInvites();
  const user = userEvent.setup();
  join.mockRejectedValueOnce(new CrossplayApiError("invalid_invite"));
  await invite(invitation);
  await user.click(screen.getByRole("button", { name: "Join" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This invitation is no longer available.",
  );
  await user.click(screen.getByRole("button", { name: "Enter another code" }));
  const code = screen.getByRole("textbox", { name: "Invite code" });
  expect(code).toHaveValue("");
  await user.type(code, "A1Z2Q3");
  await user.click(screen.getByRole("button", { name: "Join" }));
  expect(join).toHaveBeenLastCalledWith("a1z2q3");
});

test("the unified lobby accepts a pasted link and a code", async () => {
  const { join } = renderWithSteamInvites();
  const user = userEvent.setup();
  act(showMultiplayerLobby);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Host a game" })).toHaveFocus(),
  );
  const code = screen.getByRole("textbox", { name: "Invite code" });
  await user.type(
    code,
    "https://electrifygame.com/invite/#invite=" + invitation,
  );
  await user.click(screen.getByRole("button", { name: "Join" }));
  expect(join).toHaveBeenCalledWith(invitation);
  await user.clear(code);
  await user.type(code, "AA1B2Z");
  await user.click(screen.getByRole("button", { name: "Join" }));
  expect(join).toHaveBeenLastCalledWith("aa1b2z");
});

test("Steam Offline Mode disables online play", async () => {
  const { join } = renderWithSteamInvites(false);
  act(showMultiplayerLobby);
  expect(screen.getByRole("button", { name: "Host a game" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Multiplayer saves" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Local Co-op" }),
  ).not.toBeInTheDocument();
  expect(join).not.toHaveBeenCalled();
});

test("a couch session keeps the latest invitation until local play closes", async () => {
  const { join, invite } = renderWithSteamInvites();
  const user = userEvent.setup();
  act(() => {
    showMultiplayerLobby("local");
    showMultiplayerLobby("online");
  });
  const leave = await screen.findByRole("button", {
    name: "Leave couch setup",
  });
  await invite(invitation);
  await invite(newerInvitation);
  expect(join).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("dialog", { name: "Play online" }),
  ).not.toBeInTheDocument();
  await user.click(leave);
  expect(leave).not.toBeInTheDocument();
  expect(join).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("textbox", { name: "Invite code" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("dialog", { name: "Play online" }).outerHTML,
  ).not.toContain(newerInvitation);
  await user.click(screen.getByRole("button", { name: "Join" }));
  expect(join).toHaveBeenCalledWith(newerInvitation);
});

test("leaving a shared game during its data load keeps the current solo screen", async () => {
  let finish!: () => void;
  jest.spyOn(simulationData, "loadSimulationData").mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const { notify } = renderRoot();
  const game = createGame({ scenarioId: 101 });
  store.dispatch(resume(game));
  store.dispatch(loaded());
  const before = store.getState().game;
  await notify({
    view: { ...pausedView, game: { ...game, multiplayer: { seat: "guest" } } },
  });
  await notify({ view: undefined });
  await act(async () => finish());
  expect(store.getState().game).toBe(before);
});

test("a replacement match waits for its own city when the first download is still pending", async () => {
  let fail!: (error: Error) => void;
  const load = jest
    .spyOn(simulationData, "loadSimulationData")
    .mockReturnValueOnce(
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
    )
    .mockResolvedValueOnce(undefined);
  const { notify } = renderRoot();
  const game = createGame({ scenarioId: 101 });
  game.multiplayer = { seat: "guest" };
  await notify({ view: { ...pausedView, game } });
  const replacement = { ...game, location: LOCATIONS.LA };
  await notify({
    view: { ...pausedView, game: replacement, matchId: "other" },
  });
  expect(load).toHaveBeenLastCalledWith(replacement.location);
  expect(store.getState().game.location).toEqual(replacement.location);
  await act(async () => fail(new Error("Old location unavailable")));
  expect(store.getState().ui.dialog.open).toBe(false);
});

test("session status notifications do not replay a grid before sending the player's command", async () => {
  const { session, notify, unmount } = renderRoot();
  const game = createGame({ scenarioId: 101, seed: 12345 });
  game.multiplayer = { seat: "host" };
  await notify({
    view: {
      game,
      matchId: "match",
      epoch: "epoch",
      revision: 1,
      speed: "PAUSED",
      reason: "Paused",
      readyRequired: true,
      ready: [],
      disconnected: [],
      lastSequence: 0,
      grids: [],
    },
  });
  const applied = store.getState().game;
  expect(applied.multiplayer?.seat).toBe("host");
  await notify({ pending: true });
  expect(store.getState().game).toBe(applied);
  await notify({
    lobby: { ...session.getSnapshot().lobby, connected: ["guest"] },
  });
  expect(store.getState().game).toBe(applied);
  await notify({
    view: {
      ...session.getSnapshot().view!,
      game: { ...game, dollarsPerkWh: 0.15 },
    },
  });
  expect(store.getState().game.dollarsPerkWh).toBe(0.15);
  unmount();
});

test.each(["This multiplayer room is no longer available.", "The host left."])(
  "an unavailable guest room offers only the main menu (%s)",
  async (error) => {
    const { session, notify } = renderRoot();
    session.canLeaveInterruption.mockReturnValue(true);
    await notify({
      view: pausedView,
      lobby: {
        available: true,
        members: [],
        connected: [],
        error,
      },
    });
    const dialog = screen.getByRole("dialog", {
      name: "This match isn't open",
    });
    expect(dialog).toHaveAccessibleDescription("This match isn't open.");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Return to main menu" }),
    ).toBeVisible();
  },
);

test.each([
  [41, "Wait for the host to continue it."],
  [
    42,
    "Wait for the host to continue it. Progress since the last confirmed save will be lost.",
  ],
])(
  "an expired match compares the guest's displayed revision %i with the confirmed save",
  async (revision, description) => {
    const { session, notify } = renderRoot();
    session.isWaitingForHostToResume.mockReturnValue(true);
    await notify({
      view: { ...pausedView, revision },
      lobby: {
        ...session.getSnapshot().lobby,
        hostId: "original-host",
        hostLeaseOpen: false,
        campaignLocked: true,
        confirmedRevision: 41,
      },
    });
    expect(
      screen.getByRole("dialog", { name: "This match isn't open" }),
    ).toHaveAccessibleDescription(description);
  },
);
