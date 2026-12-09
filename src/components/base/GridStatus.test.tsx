import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { configureStore } from "@reduxjs/toolkit";
import { Provider, useSelector } from "react-redux";
import type { AppDispatch } from "../../Store";
import type { AppStateType } from "../../Types";
import { createAppTheme } from "../../Theme";
import { createGame } from "../../testing/Simulator";
import gameReducer from "../../reducers/Game";
import cardReducer, { navigate } from "../../reducers/Card";
import uiReducer from "../../reducers/UI";
import { openEvidence } from "../../helpers/Evidence";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { selectProjection } from "../../helpers/Projection";
import Facilities from "../views/FacilitiesContainer";
import GridStatus from "./GridStatus";
import {
  projectionReady,
  readProjection,
  requestProjection,
} from "./DeferredProjection";

jest.mock("./DeferredProjection", () => ({
  projectionReady: jest.fn(() => false),
  readProjection: jest.fn(),
  requestProjection: jest.fn(),
  subscribeProjection: () => () => undefined,
}));

function setup(scenarioId = 116) {
  const game = createGame({ scenarioId });
  const now = game.timeline[0];
  const onEvidence = jest.fn();
  const onNavigate = jest.fn();
  const onReserveHelp = jest.fn();
  const props = { game, now, onEvidence, onNavigate, onReserveHelp };
  return {
    props,
    ...render(
      <ThemeProvider theme={createAppTheme("light")}>
        <GridStatus {...props} />
      </ThemeProvider>,
    ),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(projectionReady).mockReturnValue(false);
});

it("keeps current facts visible while requesting the shared forecast, never reading stale projection", () => {
  const { props } = setup();
  expect(
    screen.getByRole("button", { name: /^Current grid status: NOW/ }),
  ).toBeVisible();
  expect(requestProjection).toHaveBeenCalledWith(
    props.game,
    props.now,
    "top-bar",
  );
  expect(readProjection).not.toHaveBeenCalled();
  props.game.timeline = [props.now];
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  expect(screen.getByRole("dialog", { name: "Grid status" })).toHaveTextContent(
    "Updating forecast…",
  );
});

it("closes before navigating from the diagnosis", () => {
  const { props } = setup();
  const status = screen.getByRole("button", { name: /^Current grid status/ });
  for (const [name, target] of [
    ["Manage fleet", "FLEET"],
    ["Open Trade", "AGREEMENTS"],
  ]) {
    props.onNavigate.mockImplementation(() =>
      expect(
        screen.queryByRole("dialog", { name: "Grid status" }),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(status);
    const dialog = screen.getByRole("dialog", { name: "Grid status" });
    fireEvent.click(within(dialog).getByRole("button", { name }));
    expect(props.onNavigate).toHaveBeenLastCalledWith(target);
  }
  fireEvent.click(status);
  fireEvent.click(
    screen.getByRole("button", { name: "View reserve forecast" }),
  );
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
  });
});

it("shows the size and time of a forecast shortfall until a shortage begins", () => {
  const { props, rerender } = setup();
  const minute = 18 * 60 + 15;
  props.game.date = getDateFromMinute(minute, props.game.startingYear);
  props.game.timeline = [
    { ...props.now, minute, demandW: 100e6, supplyW: 100e6 },
    { ...props.now, minute: minute + 30, demandW: 100e6, supplyW: 50e6 },
  ];
  rerender(
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} now={props.game.timeline[0]} />
    </ThemeProvider>,
  );
  expect(screen.getByText("Short at 6:45 PM")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  const dialog = screen.getByRole("dialog", { name: "Grid status" });
  expect(dialog).toHaveTextContent("50MW short at 6:45 PM this month");
  expect(dialog).not.toHaveTextContent("Updating forecast…");
  const now = { ...props.game.timeline[0], supplyW: 80e6 };
  rerender(
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} now={now} />
    </ThemeProvider>,
  );
  expect(dialog).toHaveTextContent("Now · Shortage");
  expect(dialog).toHaveTextContent("20MW short");
  expect(dialog).not.toHaveTextContent("6:45 PM");
});

it("shows the unmet energy and sampled peak in the first month below the reliability threshold", () => {
  const { props, rerender } = setup();
  const { game, now } = props;
  game.timeline = [now];
  const projection = selectProjection(game, now, undefined, "top-bar");
  const july = 6 * MINUTES_PER_MONTH;
  const shortfall = (minute: number, watts: number) => ({
    ...now,
    minute,
    demandW: 100e6,
    supplyW: 100e6 - watts,
  });
  jest.mocked(projectionReady).mockReturnValue(true);
  jest.mocked(readProjection).mockReturnValue({
    ...projection,
    forecast: [
      shortfall(july - 60, 60e6),
      shortfall(july + 12 * 60, 10e6),
      shortfall(july + 18 * 60, 30e6),
      shortfall(july + MINUTES_PER_MONTH, 80e6),
    ],
    financeProjected: [
      {
        ...projection.financeProjected[0],
        year: game.startingYear,
        month: 7,
        demandWh: 70e9,
        supplyWh: 65e9,
      },
    ],
  });
  rerender(
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} />
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  const dialog = screen.getByRole("dialog", { name: "Grid status" });
  expect(readProjection).toHaveBeenCalledWith(game, now, "top-bar");
  expect(dialog).toHaveTextContent(
    `Projected reliability risk in Jul ${game.startingYear}`,
  );
  expect(dialog).toHaveTextContent("About 5GWh unmet");
  expect(dialog).toHaveTextContent("30MW peak shortfall at 6 PM");
  expect(dialog).not.toHaveTextContent(
    /short at .+ this month|Updating forecast/,
  );
});

it.each([
  [120e6, 20e6, "Stable", "20MW reserve"],
  [105e6, 5e6, "Low reserve", "5MW reserve"],
  [100e6, 0, "At limit", "0MW reserve"],
  [70e6, 0, "Shortage", "30MW short"],
])(
  "keeps the same actions for a %s W supply with %s W of reserve",
  (supplyW, reserveW, label, metric) => {
    const { props, rerender } = setup();
    const now = { ...props.now, demandW: 100e6, supplyW, reserveW };
    rerender(
      <ThemeProvider theme={createAppTheme("light")}>
        <GridStatus {...props} now={now} />
      </ThemeProvider>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Current grid status/ }),
    );
    const dialog = screen.getByRole("dialog", { name: "Grid status" });
    expect(
      within(dialog).getByRole("heading", { name: `Now · ${label}` }),
    ).toBeVisible();
    expect(dialog).toHaveTextContent(metric);
    const controls = within(dialog);
    const forecast = controls.getByRole("button", {
      name: "View reserve forecast",
    });
    const actions = [
      controls.getByRole("button", { name: "Close grid status" }),
      controls.getByRole("button", { name: "About reserve" }),
      forecast,
    ];
    if (label === "Shortage") {
      actions.push(controls.getByRole("button", { name: "View blackouts" }));
    }
    actions.push(
      controls.getByRole("button", { name: "Manage fleet" }),
      controls.getByRole("button", { name: "Open Trade" }),
    );
    expect(controls.getAllByRole("button")).toEqual(actions);
    expect(forecast).toHaveClass("MuiButton-contained");
  },
);

it("offers blackout history once the grid has recovered", () => {
  const { props, rerender } = setup();
  const status = () =>
    screen.getByRole("button", { name: /^Current grid status/ });
  expect(status()).not.toHaveAccessibleName(/Blackout history/);
  fireEvent.click(status());
  expect(
    screen.queryByRole("button", { name: "View blackouts" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close grid status" }));
  rerender(
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} hasBlackoutHistory />
    </ThemeProvider>,
  );
  expect(status()).toHaveAccessibleName(/Blackout history available/);
  fireEvent.click(status());
  const blackouts = screen.getByRole("button", { name: "View blackouts" });
  // Its own row: the fleet and trade pair stays a two-column grid.
  // eslint-disable-next-line testing-library/no-node-access
  expect(blackouts.closest(".gridStatusSecondaryActions")).toBeNull();
  fireEvent.click(blackouts);
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "EVENTS",
    history: "BLACKOUTS",
  });
});

it("returns focus to the status trigger after closing", async () => {
  setup(101);
  const status = screen.getByRole("button", { name: /^Current grid status/ });
  fireEvent.click(status);
  fireEvent.click(screen.getByRole("button", { name: "Close grid status" }));
  await waitFor(() => expect(status).toHaveFocus());
});

it("leaves import accounting out of the diagnosis even during a shortage", () => {
  const { props } = setup();
  Object.assign(props.now, {
    importedW: 100e6,
    demandW: 200e6,
    supplyW: 100e6,
  });
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  expect(
    screen.getByRole("dialog", { name: "Grid status" }),
  ).not.toHaveTextContent(/imported for customers/i);
});

it.each([101, 105])(
  "offers no agreement management without existing external controls (scenario %s)",
  (scenarioId) => {
    setup(scenarioId);
    fireEvent.click(
      screen.getByRole("button", { name: /^Current grid status/ }),
    );
    expect(
      screen.queryByRole("button", {
        name: /Open Trade|Manage interties/,
      }),
    ).not.toBeInTheDocument();
  },
);

it("repeatedly opens and focuses the legacy trading controls, which still update the real buying rule", async () => {
  const game = createGame({ scenarioId: 111, seed: 61 });
  game.inGame = true;
  const store = configureStore({
    reducer: { game: gameReducer, card: cardReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const dispatch = store.dispatch as AppDispatch;
  dispatch(navigate("INSIGHTS"));
  function Fleet() {
    const card = useSelector((state: AppStateType) => state.card.name);
    return card === "FLEET" ? <Facilities territoryView="FLEET" /> : null;
  }
  render(
    <Provider store={store}>
      <ThemeProvider theme={createAppTheme("light")}>
        <GridStatus
          game={game}
          now={game.timeline[0]}
          onEvidence={(target) => dispatch(openEvidence(target))}
          onNavigate={(card) => dispatch(navigate(card))}
        />
        <Fleet />
      </ThemeProvider>
    </Provider>,
  );
  for (const [label, rule] of [
    ["None", "NONE"],
    ["Shortages only", "SHORTAGES"],
  ]) {
    fireEvent.click(
      screen.getByRole("button", { name: /^Current grid status/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Manage interties" }));
    const controls = screen.getByRole("region", {
      name: "Intertie management",
    });
    await waitFor(() => expect(controls).toHaveFocus());
    expect(controls).toBeVisible();
    const buying = within(controls).getByRole("combobox", { name: "Buying" });
    fireEvent.mouseDown(buying);
    fireEvent.click(screen.getByRole("option", { name: label }));
    expect(store.getState().game.transmission!.buyingRule).toBe(rule);
  }
});

it("retains tutorial facts while allowing only revealed navigation", () => {
  const { props, rerender } = setup(0);
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  expect(screen.getByRole("heading", { name: /^Now ·/ })).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: /Manage fleet|Open Trade|Manage interties|View reserve forecast/,
    }),
  ).not.toBeInTheDocument();
  rerender(
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} tutorialActions={["INSIGHTS"]} />
    </ThemeProvider>,
  );
  expect(
    screen.getByRole("button", { name: "View reserve forecast" }),
  ).toBeVisible();
});
