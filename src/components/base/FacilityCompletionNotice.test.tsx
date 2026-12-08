import * as React from "react";
import { Dialog } from "@mui/material";
import { Provider } from "react-redux";
import { render, screen } from "@testing-library/react";
import { store } from "../../Store";
import { createGame } from "../../testing/Simulator";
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

it("stays announced inside an open modal, above every other layer", () => {
  showNotice();
  render(
    <Provider store={store}>
      <Dialog open>
        <span>Review purchase</span>
      </Dialog>
      <FacilityCompletionNotice />
    </Provider>,
  );
  const notice = screen.getByRole("region", { name: "Construction complete" });
  expect(notice).toBeVisible();
  expect(screen.getByRole("dialog")).toBeVisible();
  /* eslint-disable testing-library/no-node-access */
  const layer = notice.closest(".MuiSnackbar-root");
  expect(layer).not.toBeNull();
  expect(Number(getComputedStyle(layer!).zIndex)).toBeGreaterThan(1500);
  /* eslint-enable testing-library/no-node-access */
});
