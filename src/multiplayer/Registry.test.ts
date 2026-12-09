import { configureStore } from "@reduxjs/toolkit";
import { store } from "../Store";
import { mapDispatchToProps } from "../components/CompositorContainer";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { loadSimData } from "../testing/SimData";
import type { Command } from "./Types";
import { applyCommand, createWorld, roomView } from "./World";
import gameReducer, { setSpeed, tick, buildFacility } from "../reducers/Game";
import cardReducer, { navigate } from "../reducers/Card";
import uiReducer, {
  BANKRUPTCY_NOTICE_GROUP,
  dialogOpen,
  snackbarOpen,
  snackbarClose,
  dialogClose,
  setFacilityDragActive,
} from "../reducers/UI";
import {
  multiplayerSnapshot,
  systemSuspend,
  pageHidden,
  pageVisible,
} from "../reducers/GameActions";
import {
  multiplayerMiddleware,
  registerLobbyOpener,
  registerMultiplayerRuntime,
  showMultiplayerLobby,
} from "./Registry";

afterEach(() => {
  registerLobbyOpener();
  registerMultiplayerRuntime(undefined);
  jest.clearAllTimers();
  jest.useRealTimers();
});

function fixture() {
  jest.useFakeTimers();
  const initial = store.getState();
  const local = configureStore({
    reducer: (state = initial, action) => ({
      ...state,
      game: gameReducer(state.game, action),
      card: cardReducer(state.card, action),
      ui: uiReducer(state.ui, action),
    }),
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false, immutableCheck: false }).concat(
        multiplayerMiddleware,
      ),
  });
  const runtime = {
    command: jest.fn(),
    submit: jest.fn(),
    activity: jest.fn(),
    leave: jest.fn(),
  };
  registerMultiplayerRuntime(runtime);
  local.dispatch(
    multiplayerSnapshot({
      ...initial.game,
      multiplayer: {
        seat: "self",
        clock: {
          activeSpeed: "SLOW",
          selectedSpeed: "ULTRA",
          players: [],
          reason: "",
          readyRequired: false,
          ready: false,
        },
      },
    }),
  );
  return { local, runtime };
}

test("opens the lobby once after an early Play online activation", () => {
  showMultiplayerLobby();
  showMultiplayerLobby();
  const open = jest.fn();
  registerLobbyOpener(open);
  expect(open).toHaveBeenCalledTimes(1);

  registerLobbyOpener();
  registerLobbyOpener(open);
  expect(open).toHaveBeenCalledTimes(1);

  showMultiplayerLobby();
  expect(open).toHaveBeenCalledTimes(2);
});

test("nested dialogs and reading cards keep the shared pause until every local blocker closes", () => {
  const { local, runtime } = fixture();
  local.dispatch(navigate("SETTINGS"));
  expect(runtime.activity).toHaveBeenLastCalledWith("Reading settings");
  local.dispatch(
    dialogOpen({ open: true, title: "Notice", message: "Read this" }),
  );
  expect(runtime.activity).toHaveBeenLastCalledWith("Reading notification");
  local.dispatch(dialogClose());
  expect(runtime.activity).toHaveBeenLastCalledWith("Reading settings");
  local.dispatch(navigate("FACILITIES"));
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
  expect(local.getState().game.multiplayer!.clock!.selectedSpeed).toBe("ULTRA");
});

test("holds the shared clock until the bankruptcy card is dismissed", () => {
  const { local, runtime } = fixture();
  local.dispatch(
    snackbarOpen({
      group: BANKRUPTCY_NOTICE_GROUP,
      message: "Bankruptcy imminent",
      open: true,
      timeout: null,
    }),
  );
  expect(runtime.activity).toHaveBeenLastCalledWith("Bankruptcy imminent");
  local.dispatch(snackbarClose());
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
});

test("waits for the authoritative pause before dismissing a bankruptcy warning", async () => {
  const { local, runtime } = fixture();
  loadSimData("SF");
  const world = createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch");
  const send = (command: Command, seat = "0") =>
    applyCommand(world, seat, {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: (world.sequences[seat] || 0) + 1,
      command,
    });
  expect(send({ kind: "speed", speed: "NORMAL" })).toBeUndefined();
  expect(send({ kind: "speed", speed: "NORMAL" }, "1")).toBeUndefined();
  expect(world.speed).toBe("NORMAL");
  runtime.command.mockImplementation((command: Command) => send(command));
  runtime.activity.mockImplementation((reason: string | null) =>
    send({ kind: "activity", reason }),
  );
  local.dispatch(multiplayerSnapshot(roomView(world, "0").game!));
  local.dispatch(
    snackbarOpen({
      group: BANKRUPTCY_NOTICE_GROUP,
      message: "Bankruptcy imminent",
      open: true,
      timeout: null,
    }),
  );
  expect(world.speed).toBe("PAUSED");
  expect(world.selectedSpeeds["0"]).toBe("NORMAL");

  let confirm!: () => void;
  const receipt = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  runtime.submit.mockImplementation(async (command: Command) => {
    await receipt;
    const error = send(command);
    if (error) throw new Error(error);
  });
  const id = local.getState().ui.snackbar.id;
  mapDispatchToProps(local.dispatch).dismissSnackbar(id);
  expect(local.getState().ui.snackbar.id).toBe(id);
  expect(world.activities["0"]).toBe("Bankruptcy imminent");
  expect(world.selectedSpeeds["0"]).toBe("NORMAL");

  local.dispatch(setSpeed("FAST"));
  expect(runtime.command).not.toHaveBeenCalled();
  expect(world.selectedSpeeds["0"]).toBe("NORMAL");

  confirm();
  await receipt;
  await Promise.resolve();
  expect(local.getState().ui.snackbar.open).toBe(false);
  expect(world.activities["0"]).toBeUndefined();
  expect(world.selectedSpeeds["0"]).toBe("PAUSED");
  expect(world.speed).toBe("PAUSED");
  local.dispatch(setSpeed("NORMAL"));
  expect(world.speed).toBe("NORMAL");
});

test("opening the build menu does not pause the shared clock for anyone", () => {
  const { local, runtime } = fixture();
  for (const card of [
    "BUILD_GENERATORS",
    "BUILD_STORAGE",
    "BUILD_INTERTIES",
  ] as const) {
    local.dispatch(navigate(card));
    expect(runtime.activity).toHaveBeenLastCalledWith(null);
    // The catalog shows the clock the world is running, never a local pause.
    expect(local.getState().game.speed).toBe("SLOW");
  }
  local.dispatch(navigate("FACILITIES"));
  expect(local.getState().game.speed).toBe("SLOW");
  // Leaving a reading card for the build menu hands the clock back too.
  local.dispatch(navigate("SETTINGS"));
  expect(runtime.activity).toHaveBeenLastCalledWith("Reading settings");
  local.dispatch(navigate("BUILD_GENERATORS"));
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
  expect(local.getState().game.speed).toBe("SLOW");
  expect(
    runtime.command.mock.calls.filter(([command]) => command.kind === "speed"),
  ).toEqual([]);
});

test("a window sent to the background does not pause the shared clock", () => {
  const { local, runtime } = fixture();
  local.dispatch(pageHidden());
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
  expect(local.getState().game.speed).toBe("SLOW");
  local.dispatch(navigate("BUILD_GENERATORS"));
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
  local.dispatch(pageVisible());
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
  expect(local.getState().game.speed).toBe("SLOW");
});

test("ordinary economic actions reach the host, and renderer ticks never advance a shared grid", () => {
  const { local, runtime } = fixture();
  const before = local.getState().game;
  local.dispatch(
    buildFacility({ facility: { name: "Wind" }, financed: true } as Parameters<
      typeof buildFacility
    >[0]),
  );
  expect(runtime.command).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: "action", name: "buildFacility" }),
  );
  expect(local.getState().game).toBe(before);
  local.dispatch(tick());
  expect(local.getState().game.date).toEqual(before.date);
  local.dispatch(setSpeed("NORMAL"));
  expect(runtime.command).toHaveBeenLastCalledWith({
    kind: "speed",
    speed: "NORMAL",
  });
  local.dispatch(setFacilityDragActive(true));
  expect(runtime.activity).toHaveBeenLastCalledWith("Reordering facilities");
  const commands = runtime.command.mock.calls.length;
  local.dispatch(setSpeed("PAUSED"));
  expect(runtime.command).toHaveBeenCalledTimes(commands);
  local.dispatch(setFacilityDragActive(false));
  expect(runtime.activity).toHaveBeenLastCalledWith(null);
});

test("system sleep submits a persistent shared pause instead of an automatic background pause", () => {
  const { local, runtime } = fixture();
  local.dispatch(systemSuspend());
  expect(runtime.command).toHaveBeenLastCalledWith({
    kind: "speed",
    speed: "PAUSED",
  });
});
