import * as React from "react";
import { render, screen } from "@testing-library/react";
import ScreenPage from "./ScreenPage";

beforeEach(() => {
  document.documentElement.dataset.controllerInput = "true";
});
afterEach(() => {
  delete document.documentElement.dataset.controllerInput;
});

const page = (content: React.ReactNode) => (
  <>
    <ScreenPage title="Saved games">{content}</ScreenPage>
    <button>Notice action</button>
  </>
);

it("focuses a primary action that arrives after the screen mounts", () => {
  const { rerender } = render(page(<p>Loading</p>));
  rerender(page(<button data-dialog-primary>Load</button>));
  expect(screen.getByRole("button", { name: "Load" })).toHaveFocus();
});

it("leaves focus where the player moved it when the screen renders again", () => {
  const content = <button data-dialog-primary>Load</button>;
  const { rerender } = render(page(content));
  expect(screen.getByRole("button", { name: "Load" })).toHaveFocus();

  const outside = screen.getByRole("button", { name: "Notice action" });
  outside.focus();
  rerender(page(content));
  expect(outside).toHaveFocus();
});
