import { act, render, screen } from "@testing-library/react";
import ShellGame from "./ShellGame";
import { setCouchShellPlaying } from "./ShellPlay";

afterEach(() => setCouchShellPlaying(false));

it("removes the setup screen while local co-op company views are open", () => {
  render(
    <ShellGame>
      <p>Sizing the starting grid to local demand…</p>
    </ShellGame>,
  );
  expect(
    screen.getByText("Sizing the starting grid to local demand…"),
  ).toBeVisible();

  act(() => setCouchShellPlaying(true));

  expect(
    screen.queryByText("Sizing the starting grid to local demand…"),
  ).not.toBeInTheDocument();
});
