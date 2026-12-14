import type { ReactElement } from "react";
import { act, render, screen } from "@testing-library/react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
} from "@mui/material";
import { ThemeProvider } from "@mui/material/styles";
import { createAppTheme } from "../../Theme";
import { focusInitialDialogAction } from "./dialogFocus";

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

function show(ui: ReactElement) {
  render(<ThemeProvider theme={createAppTheme("light")}>{ui}</ThemeProvider>);
}

test("an opened dialog focuses its first action and leaves the title untabbable", () => {
  show(
    <Dialog open aria-labelledby="plant-title">
      <DialogTitle id="plant-title">Build a plant?</DialogTitle>
      <DialogContent>Coal is available.</DialogContent>
      <DialogActions>
        <Button>Cancel</Button>
        <Button variant="contained">Build</Button>
      </DialogActions>
    </Dialog>,
  );
  const title = screen.getByRole("heading", { name: "Build a plant?" });
  expect(title).not.toHaveAttribute("tabindex");
  expect(screen.getByRole("dialog")).toHaveFocus();
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByRole("button", { name: "Build" })).toHaveFocus();
  expect(title).not.toHaveFocus();
});

test("navigation during the open animation keeps its target", () => {
  show(
    <Dialog open aria-labelledby="plant-title">
      <DialogTitle id="plant-title">Build a plant?</DialogTitle>
      <DialogActions>
        <Button>Cancel</Button>
        <Button variant="contained">Build</Button>
      </DialogActions>
    </Dialog>,
  );
  const cancel = screen.getByRole("button", { name: "Cancel" });
  act(() => {
    cancel.focus();
  });
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(cancel).toHaveFocus();
});

test("an enabled back control wins when every other action is disabled", () => {
  show(
    <Dialog open aria-labelledby="lobby-title">
      <DialogTitle id="lobby-title">
        <IconButton aria-label="Back">Back</IconButton>
        Play online
      </DialogTitle>
      <DialogActions>
        <Button disabled variant="contained">
          Host a game
        </Button>
      </DialogActions>
    </Dialog>,
  );
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByRole("button", { name: "Back" })).toHaveFocus();
});

test("an explicit autofocus action wins over the first contained button", () => {
  show(
    <Dialog open aria-labelledby="delete-title">
      <DialogTitle id="delete-title">Delete run?</DialogTitle>
      <DialogActions>
        <Button autoFocus>Cancel</Button>
        <Button variant="contained">Delete</Button>
      </DialogActions>
    </Dialog>,
  );
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
});

test("focusing the first action after the open animation keeps a scrolled dialog in place", () => {
  show(
    <Dialog open aria-label="Settings">
      <DialogContent>
        <Button>System</Button>
        <Button>Credits and licenses</Button>
      </DialogContent>
    </Dialog>,
  );
  const first = screen.getByRole("button", { name: "System" });
  const focus = jest.spyOn(first, "focus");
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(first).toHaveFocus();
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

test("explicit autofocus wins over a marked primary action, then unavailable controls are skipped", () => {
  show(
    <div role="dialog">
      <div aria-hidden="true">
        <button data-dialog-primary>Hidden</button>
      </div>
      <button data-dialog-primary disabled>
        Unavailable
      </button>
      <button data-dialog-primary>Load</button>
      <button>Cancel</button>
    </div>,
  );
  const dialog = screen.getByRole("dialog");
  const cancel = screen.getByRole("button", { name: "Cancel" });
  cancel.autofocus = true;
  focusInitialDialogAction(dialog);
  expect(cancel).toHaveFocus();
  cancel.setAttribute("disabled", "");
  focusInitialDialogAction(dialog, { force: true });
  expect(screen.getByRole("button", { name: "Load" })).toHaveFocus();
});
