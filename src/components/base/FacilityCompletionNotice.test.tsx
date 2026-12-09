import * as React from "react";
import { Dialog } from "@mui/material";
import { Provider } from "react-redux";
import { render, screen, waitFor } from "@testing-library/react";
import { store } from "../../Store";
import { getFacilityTile } from "../../helpers/TerritoryTiles";
import { createGame } from "../../testing/Simulator";
import { territoryTileLabel } from "./TerritoryMapLayout";
import { loaded, quit, resume, setSpeed } from "../../reducers/Game";
import {
  dialogClose,
  dialogOpen,
  showFacilityCompletionPause,
} from "../../reducers/UI";
import FacilityCompletionNotice from "./FacilityCompletionNotice";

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
  store.dispatch(dialogClose());
  store.dispatch(quit());
});

it("names a finished plant without its site", () => {
  const game = createGame({ scenarioId: 116, seed: 123 });
  const facility = game.facilities.find((entry) => getFacilityTile(entry));
  expect(facility).toBeDefined();
  const site = territoryTileLabel(getFacilityTile(facility!)!);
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

it("shows construction complete over an open prompt and a selected tile", () => {
  showNotice();
  store.dispatch(
    dialogOpen({ open: true, title: "Review", message: "Look at this site" }),
  );
  render(
    <Provider store={store}>
      <section role="dialog" aria-label="Selected tile">
        Site
      </section>
      <FacilityCompletionNotice />
    </Provider>,
  );
  expect(
    screen.getByRole("region", { name: "Construction complete" }),
  ).toBeVisible();
});

const completion = () =>
  screen.queryByRole("region", { name: "Construction complete" });
const resumeButton = () => screen.getByRole("button", { name: "Resume" });

it("stays announced over an open modal, under the modal's own feedback", async () => {
  showNotice();
  render(
    <Provider store={store}>
      <Dialog open>
        <span>Review purchase</span>
      </Dialog>
      <FacilityCompletionNotice />
    </Provider>,
  );
  // It leaves the app frame the dialog hid from screen readers, then answers to its role again
  const notice = await screen.findByRole("region", {
    name: "Construction complete",
  });
  expect(notice).toBeVisible();
  expect(screen.getByRole("dialog")).toBeVisible();
  /* eslint-disable testing-library/no-node-access */
  const layer = notice.closest(".MuiSnackbar-root");
  expect(layer).not.toBeNull();
  const zIndex = Number(getComputedStyle(layer!).zIndex);
  /* eslint-enable testing-library/no-node-access */
  expect(zIndex).toBeGreaterThan(1300);
  expect(zIndex).toBeLessThan(1400);
});

it("stays announced and holds Resume while a dialog that opens later is up", async () => {
  showNotice();
  const tree = (open: boolean) => (
    <Provider store={store}>
      <FacilityCompletionNotice />
      <Dialog open={open} transitionDuration={0}>
        <span>Sell this plant?</span>
      </Dialog>
    </Provider>
  );
  const { container, rerender } = render(tree(false));
  // In the app frame, where controller focus can reach it
  expect(container).toContainElement(completion());
  expect(resumeButton()).toBeEnabled();

  rerender(tree(true));
  await waitFor(() => expect(resumeButton()).toBeDisabled());
  // The role query skips anything the dialog hid from screen readers
  expect(completion()).toBeVisible();
  expect(container).not.toContainElement(completion());

  rerender(tree(false));
  await waitFor(() => expect(resumeButton()).toBeEnabled());
  expect(container).toContainElement(completion());
});

it("leaves Resume usable beside a selected tile", () => {
  showNotice();
  render(
    <Provider store={store}>
      <section role="dialog" aria-label="Selected tile">
        Site
      </section>
      <FacilityCompletionNotice />
    </Provider>,
  );
  expect(resumeButton()).toBeEnabled();
});
