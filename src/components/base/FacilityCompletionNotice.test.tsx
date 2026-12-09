import { Dialog, DialogTitle } from "@mui/material";
import { Provider } from "react-redux";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { store } from "../../Store";
import { createGame } from "../../testing/Simulator";
import { loaded, quit, resume, setSpeed } from "../../reducers/Game";
import { showFacilityCompletionPause } from "../../reducers/UI";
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
  store.dispatch(quit());
});

const completion = () =>
  screen.queryByRole("region", { name: "Construction complete" });
const resumeButton = () => screen.getByRole("button", { name: "Resume" });

it("keeps the pause at the clock and waits for a blocking dialog to close", async () => {
  showNotice();
  const tree = (open: boolean) => (
    <Provider store={store}>
      <FacilityCompletionNotice />
      <Dialog open={open} transitionDuration={0}>
        <DialogTitle>Sell this plant?</DialogTitle>
      </Dialog>
    </Provider>
  );
  const { rerender } = render(tree(false));
  expect(completion()).toBeVisible();
  expect(resumeButton()).toBeEnabled();
  rerender(tree(true));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(completion()).not.toBeInTheDocument();
  expect(store.getState().game.speed).toBe("PAUSED");
  rerender(tree(false));
  await waitFor(() => expect(resumeButton()).toBeEnabled());
  fireEvent.click(resumeButton());
  expect(store.getState().game.speed).toBe("NORMAL");
  expect(completion()).not.toBeInTheDocument();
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
