import { recordIntent } from "../../achievements/Progress";
import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore, createAction } from "@reduxjs/toolkit";
import type { StateProps } from "./CustomGame";
import { achievementJournal } from "../../achievements/Journal";
import { modScenario } from "../../mods/ModScenario";
import { DEFAULT_CUSTOM_SCENARIO } from "../../data/Scenarios";
import { getCustomScenario, recordCustomScenario } from "../../LocalStorage";
import { launchCustomScenario } from "../../reducers/Game";
import type {
  AppStateType,
  CoopSelectionType,
  ScenarioType,
} from "../../Types";
import { registerCoopControls } from "../../multiplayer/Registry";
import CustomGameContainer, {
  mapDispatchToProps,
  mapStateToProps,
} from "./CustomGameContainer";

const mockApp: {
  ui: { coop?: { role: "host" | "guest" } };
  game: { difficulty: string };
} = { ui: {}, game: { difficulty: "Manager" } };

jest.mock("./CustomGame", () => ({
  __esModule: true,
  default: ({ game, scenario, unlockedThrough }: StateProps) => (
    <>
      <p>{[game.difficulty, unlockedThrough].join("/")}</p>
      <p>{scenario.name}</p>
    </>
  ),
}));

jest.mock("./StartGame", () => ({
  startWithSaveGuard: (_dispatch: unknown, start: () => void) => start(),
}));
jest.mock("../../reducers/Game", () => ({ launchCustomScenario: jest.fn() }));
jest.mock("../../Store", () => ({
  store: { getState: () => mockApp },
}));

const setup: ScenarioType = {
  ...DEFAULT_CUSTOM_SCENARIO,
  name: "My setup",
  startingYear: 2030,
};
const modded = modScenario({
  schemaVersion: 1,
  gameApi: 1,
  id: "grid",
  title: "Community Grid",
  creator: "A",
  version: "1",
  description: "A community grid that must not seed custom setup.",
  seed: 42,
  baseScenarioId: 999,

  facilities: { Solar: { buildCost: 0.5 } },
});
const state = (customScenario?: ScenarioType) =>
  ({
    ui: {},
    game: { difficulty: "Manager", customScenario },
  }) as unknown as AppStateType;

beforeEach(() => {
  localStorage.clear();
  achievementJournal.refresh();
  delete mockApp.ui.coop;
  registerCoopControls(undefined);
});

test("a running mod never seeds or leaks into the custom game setup", () => {
  recordCustomScenario(setup);
  const props = mapStateToProps(state(modded));
  expect(props.scenario?.mod).toBeUndefined();
  expect(props.scenario).toHaveProperty("name", "My setup");
});

test("solo setup keeps the last settings but always starts with the regional blend", () => {
  const manual = {
    ...setup,
    startingFleetSource: "manual" as const,
    facilities: [],
  };
  recordCustomScenario(manual);
  for (const current of [manual, undefined]) {
    expect(mapStateToProps(state(current)).scenario).toMatchObject({
      name: setup.name,
      startingYear: setup.startingYear,
      startingFleetSource: "regional",
    });
  }
});

test("starting or remembering a custom game strips any mod effects", () => {
  const dispatch = jest.fn();
  mapDispatchToProps(dispatch).onStart(modded);
  const [, started, difficulty] = (launchCustomScenario as jest.Mock).mock
    .calls[0];
  expect(started.mod).toBeUndefined();
  expect(started.name).toBe("Community Grid");
  expect(difficulty).toBe("Intern");
  expect(getCustomScenario(DEFAULT_CUSTOM_SCENARIO).mod).toBeUndefined();
  // Stored mod snapshots are stripped from ordinary custom setup on read.
  localStorage.setItem("customGame", JSON.stringify(modded));
  expect(getCustomScenario(DEFAULT_CUSTOM_SCENARIO).mod).toBeUndefined();
});

it("updates the connected picker immediately when synced wins unlock another level", () => {
  const appStore = configureStore({ reducer: () => state() });
  render(
    <Provider store={appStore}>
      <CustomGameContainer />
    </Provider>,
  );
  expect(screen.getByText("Intern/Intern")).toBeInTheDocument();
  act(() => {
    achievementJournal.merge(
      recordIntent({
        earned: [],
        completion: { scenarioId: 100, difficulty: "Intern" },
      }),
    );
  });
  expect(screen.getByText("Employee/Employee")).toBeInTheDocument();
});

test("online host back and guest back both leave the lobby", () => {
  const back = jest.fn();
  registerCoopControls({
    start: jest.fn(),
    ready: jest.fn(),
    back,
    copyCode: jest.fn(),
    openSaves: jest.fn(),
  });
  mockApp.ui.coop = { role: "host" };
  mapDispatchToProps(jest.fn()).onBack();
  expect(back).toHaveBeenCalledTimes(1);

  mockApp.ui.coop = { role: "guest" };
  mapDispatchToProps(jest.fn()).onBack();
  expect(back).toHaveBeenCalledTimes(2);
});

test("a local host back uses the co-op control that returns to the join stage", () => {
  const back = jest.fn();
  registerCoopControls({
    start: jest.fn(),
    ready: jest.fn(),
    back,
    copyCode: jest.fn(),
    openSaves: jest.fn(),
  });
  mockApp.ui.coop = { role: "host" };
  mapDispatchToProps(jest.fn()).onBack();
  expect(back).toHaveBeenCalledTimes(1);
});

test("a guest waits for the host's replacement setup without showing its own", () => {
  const first = { ...DEFAULT_CUSTOM_SCENARIO, name: "Host setup" };
  const replacement = { ...first, name: "Resized host setup" };
  const guest: CoopSelectionType = {
    role: "guest",
    hostName: "Ada",
    players: [],
    ready: false,
    starting: false,
    custom: first,
  };
  const hostSetupChanged = createAction<ScenarioType | undefined>(
    "hostSetupChanged",
  );
  const app = state(setup);
  const initialState = { ...app, ui: { ...app.ui, coop: guest } };
  const appStore = configureStore({
    reducer: (app = initialState, action) =>
      hostSetupChanged.match(action)
        ? {
            ...app,
            ui: {
              ...app.ui,
              coop: {
                ...guest,
                custom: action.payload,
                receivingScenario: !action.payload,
              },
            },
          }
        : app,
  });
  render(
    <Provider store={appStore}>
      <CustomGameContainer />
    </Provider>,
  );
  expect(screen.getByText("Host setup")).toBeInTheDocument();

  act(() => {
    appStore.dispatch(hostSetupChanged(undefined));
  });
  expect(screen.queryByText("My setup")).not.toBeInTheDocument();
  expect(screen.getByText("Receiving scenario…")).toHaveAttribute(
    "role",
    "status",
  );
  expect(
    screen.queryByRole("button", { name: "I'm ready" }),
  ).not.toBeInTheDocument();

  act(() => {
    appStore.dispatch(hostSetupChanged(replacement));
  });
  expect(screen.getByText("Resized host setup")).toBeInTheDocument();
  expect(screen.queryByText("Receiving scenario…")).not.toBeInTheDocument();
});

test("a lobby can choose any difficulty, whatever its host has unlocked", () => {
  const start = jest.fn();
  registerCoopControls({
    start,
    ready: jest.fn(),
    back: jest.fn(),
    copyCode: jest.fn(),
    openSaves: jest.fn(),
  });
  const dispatch = jest.fn();
  // Nobody here has won anything: only Beginner is unlocked in single player.
  const alone = mapStateToProps(state());
  expect(alone.unlockedThrough).toBe("Intern");
  mapDispatchToProps(dispatch).onDelta({ difficulty: "CEO" });
  expect(dispatch).not.toHaveBeenCalled();

  mockApp.ui.coop = { role: "host" };
  mockApp.game.difficulty = "CEO";
  const hosting = mapStateToProps({
    ...state(),
    ui: { coop: { role: "host" } },
    game: { difficulty: "CEO" },
  } as unknown as AppStateType);
  expect(hosting.unlockedThrough).toBe("CEO");
  expect(hosting.game.difficulty).toBe("CEO");
  mapDispatchToProps(dispatch).onDelta({ difficulty: "VP" });
  expect(dispatch).toHaveBeenCalledTimes(1);
  mapDispatchToProps(dispatch).onStart(setup);
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({ difficulty: "CEO" }),
  );
  mockApp.game.difficulty = "Manager";
});
