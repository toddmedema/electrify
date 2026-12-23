import { Provider } from "react-redux";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { store } from "../../Store";
import { regionalMapViews } from "../../helpers/RegionalMap";
import { createGame } from "../../testing/Simulator";
import cloneDeep from "lodash.clonedeep";
import { TICK_MINUTES, YEARS_PER_TICK } from "../../Constants";
import { tickState } from "../../engine/Tick";
import { currentTick } from "../../helpers/GameSelectors";
import gameReducer, {
  buildFacility,
  loaded,
  quit,
  resume,
  setSpeed,
} from "../../reducers/Game";
import { showFacilityCompletionPause } from "../../reducers/UI";
import GameNotification from "./GameNotification";
import FacilityCompletionNotice, {
  constructionYieldsToSnackbar,
} from "./FacilityCompletionNotice";
import { territoryTileLabel } from "./TerritoryMapLayout";

function showNotice() {
  const game = createGame({ scenarioId: 100, seed: 123 });
  store.dispatch(quit());
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(setSpeed("PAUSED"));
  const playing = store.getState().game;
  store.dispatch(
    showFacilityCompletionPause({
      facilityIds: [playing.facilities[0].id],
      minute: playing.date.minute,
      resumeSpeed: "NORMAL",
    }),
  );
}

afterEach(() => {
  store.dispatch(quit());
});

it("names a finished plant without its site", () => {
  const game = createGame({ scenarioId: 116, seed: 123 });
  const view = regionalMapViews(game).find(
    ({ operatingFacility }) => operatingFacility,
  );
  expect(view).toBeDefined();
  const facility = game.facilities.find(
    ({ id }) => id === view!.operatingFacility!.id,
  );
  expect(facility).toBeDefined();
  const site = territoryTileLabel(view!.tile);
  store.dispatch(quit());
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(setSpeed("PAUSED"));
  const playing = store.getState().game;
  store.dispatch(
    showFacilityCompletionPause({
      facilityIds: [facility!.id],
      minute: playing.date.minute,
      resumeSpeed: "NORMAL",
    }),
  );
  render(
    <Provider store={store}>
      <FacilityCompletionNotice />
    </Provider>,
  );
  const notice = screen.getByRole("region", { name: "Construction complete" });
  expect(notice).toHaveTextContent(facility!.name);
  expect(notice).not.toHaveTextContent(site);
});

it("lets construction cover routine news and yields to dialog feedback and a stopped clock", () => {
  const news = { open: true };
  expect(constructionYieldsToSnackbar(news)).toBe(false);
  expect(constructionYieldsToSnackbar({ ...news, overModal: true })).toBe(true);
  expect(constructionYieldsToSnackbar({ ...news, keepsSlot: true })).toBe(true);
  expect(constructionYieldsToSnackbar({ ...news, open: false })).toBe(false);
});

const completion = () =>
  screen.queryByRole("region", { name: "Construction complete" });
const resumeButton = () => screen.getByRole("button", { name: "Resume" });

it("cuts one ribbon per construction batch, even across interruptions", () => {
  showNotice();
  const stack = (interrupt = false) => (
    <Provider store={store}>
      <GameNotification
        game
        construction
        speedDisabled={false}
        snackbar={{
          open: interrupt,
          overModal: interrupt,
          message: "Copied",
          timeout: 500,
        }}
        closeSnackbar={jest.fn()}
        dismissSnackbar={jest.fn()}
      />
    </Provider>
  );
  const view = render(stack());
  // Decorative motion is deliberately absent from the accessibility tree.
  // eslint-disable-next-line testing-library/no-node-access
  const ribbon = () => completion()?.querySelector(".commissioningRibbon");
  const first = ribbon();
  expect(first).toHaveAttribute("aria-hidden", "true");
  view.rerender(stack());
  expect(ribbon()).toBe(first);
  view.rerender(stack(true));
  expect(completion()).not.toBeInTheDocument();
  view.rerender(stack());
  expect(completion()).toBeVisible();
  expect(ribbon()).toBeNull();

  const { facilities, date } = store.getState().game;
  act(() => {
    store.dispatch(
      showFacilityCompletionPause({
        facilityIds: facilities.slice(0, 2).map(({ id }) => id),
        minute: date.minute,
        resumeSpeed: "NORMAL",
      }),
    );
  });
  const next = ribbon();
  expect(next).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show projects" }));
  expect(next).toBeInTheDocument();
});

it("resumes the clock at the speed from before the pause", () => {
  showNotice();
  render(
    <Provider store={store}>
      <FacilityCompletionNotice />
    </Provider>,
  );
  expect(completion()).toBeVisible();
  expect(resumeButton()).toBeEnabled();
  fireEvent.click(resumeButton());
  expect(store.getState().game.speed).toBe("NORMAL");
  expect(completion()).not.toBeInTheDocument();
});

it("lists projects that finish together without pausing or offering Resume", () => {
  const game = createGame({ scenarioId: 100, seed: 123 });
  store.dispatch(quit());
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(setSpeed("ULTRA"));
  const playing = store.getState().game;
  const ids = playing.facilities.slice(0, 2).map((facility) => facility.id);
  expect(ids).toHaveLength(2);
  store.dispatch(
    showFacilityCompletionPause({
      facilityIds: ids,
      minute: playing.date.minute,
      resumeSpeed: "ULTRA",
      holdsClock: false,
    }),
  );
  render(
    <Provider store={store}>
      <FacilityCompletionNotice />
    </Provider>,
  );
  const action = screen.getByRole("button", { name: "Show projects" });
  expect(action).toBeVisible();
  expect(action).toHaveAttribute("aria-haspopup", "menu");
  expect(action).toHaveAccessibleDescription("2 projects complete");
  expect(screen.queryByText("Show projects")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Resume$/ }),
  ).not.toBeInTheDocument();
  expect(store.getState().game.speed).toBe("ULTRA");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(completion()).not.toBeInTheDocument();
  expect(store.getState().game.speed).toBe("ULTRA");
  expect(store.getState().ui.facilityCompletionPause).toBeUndefined();
});

it("doesn't repeat a finished project's pause after changing speed and pausing before the next tick", () => {
  showNotice();
  render(
    <Provider store={store}>
      <FacilityCompletionNotice />
    </Provider>,
  );
  expect(completion()).toBeVisible();
  act(() => {
    store.dispatch(setSpeed("NORMAL"));
    store.dispatch(setSpeed("PAUSED"));
  });
  expect(completion()).not.toBeInTheDocument();
});

it("focuses the mapped Hydro project from its completion notice", () => {
  const starting = createGame({ scenarioId: 100, seed: 931 });
  currentTick(starting)!.cash = 1e12;
  const hydroSiteId = "edward-c-hyatt-us";
  const tileId = regionalMapViews(starting).find(
    ({ tile }) => tile.hydroSiteId === hydroSiteId,
  )!.tile.id;
  const game = cloneDeep(
    gameReducer(
      starting,
      buildFacility({
        facility: { name: "Hydro", fuel: "Hydro", peakW: 10e6, hydroSiteId },
        financed: false,
        tileId,
      }),
    ),
  );
  const facility = game.facilities.find((f) => f.hydroSiteId === hydroSiteId)!;
  const { connectionMinute } = game.regionalConnections!.find(
    (receipt) => receipt.tileId === tileId,
  )!;
  facility.yearsToBuildLeft = YEARS_PER_TICK / 2;
  tickState(game);
  expect(game.date.minute).toBeLessThan(connectionMinute);
  expect(facility.minuteOperational).toBeUndefined();
  expect(game.commissionedHydroSiteIds).not.toContain(hydroSiteId);
  for (
    let minute = game.date.minute;
    minute < connectionMinute;
    minute += TICK_MINUTES
  )
    tickState(game);
  expect(game.date.minute).toBe(connectionMinute);
  expect(facility.minuteOperational).toBe(connectionMinute);
  expect(facility.tileId).toBe(tileId);
  expect(game.commissionedHydroSiteIds).toContain(hydroSiteId);
  store.dispatch(quit());
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(setSpeed("PAUSED"));
  store.dispatch(
    showFacilityCompletionPause({
      facilityIds: [facility.id],
      minute: game.date.minute,
      resumeSpeed: "NORMAL",
    }),
  );
  render(
    <Provider store={store}>
      <FacilityCompletionNotice />
    </Provider>,
  );
  const action = screen.getByRole("button", {
    name: `Show ${facility.name} on map`,
  });
  expect(action).toHaveAccessibleDescription(`${facility.name} complete`);
  expect(screen.queryByText("Show on map")).not.toBeInTheDocument();
  const previousSelection = store.getState().ui.selectedFacilityId;
  fireEvent.click(action);
  expect(store.getState().card.name).toBe("FACILITIES");
  expect(store.getState().ui.selectedFacilityId).toBe(previousSelection);
  expect(store.getState().ui.mapFocus).toEqual({
    flashFacilityId: facility.id,
  });
});
