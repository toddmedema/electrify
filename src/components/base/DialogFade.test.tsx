import * as React from "react";
import { Dialog, DialogTitle, ThemeProvider } from "@mui/material";
import { act, render, screen } from "@testing-library/react";
import { createAppTheme } from "../../Theme";

const EXIT_MS = 195;

let showText: (open: boolean) => void;
/** Two dialogs that hand over to each other, like the TV session's text and pause prompts. */
function Handover() {
  const [text, setText] = React.useState(true);
  showText = setText;
  return (
    <>
      <Dialog open={text}>
        <DialogTitle>Entering text</DialogTitle>
      </Dialog>
      <Dialog open={!text}>
        <DialogTitle>Session paused</DialogTitle>
      </Dialog>
    </>
  );
}

afterEach(() => jest.useRealTimers());

it("keeps a dialog exposed after the one before it reopens just as its fade ends", () => {
  jest.useFakeTimers();
  const advance = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
  render(
    <ThemeProvider theme={createAppTheme("light")}>
      <Handover />
    </ThemeProvider>,
  );
  advance(1000);
  act(() => showText(false));
  // The exit fade ends, and the dialog is wanted again before React renders that.
  act(() => {
    jest.advanceTimersByTime(EXIT_MS);
    showText(true);
  });
  advance(50);
  act(() => showText(false));
  advance(1000);

  expect(
    screen.getByRole("heading", { name: "Session paused" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Entering text", hidden: true }),
  ).not.toBeInTheDocument();
});
