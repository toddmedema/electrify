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

it("keeps the notice focused when Load arrives", () => {
  const { rerender } = render(page(<p>Loading</p>));
  const notice = screen.getByRole("button", { name: "Notice action" });
  notice.focus();
  rerender(page(<button data-dialog-primary>Load</button>));
  expect(notice).toHaveFocus();
});

it("cancels pending entry even if the chosen notice goes away", () => {
  const { rerender } = render(page(<p>Loading</p>));
  const notice = screen.getByRole("button", { name: "Notice action" });
  notice.focus();
  notice.blur();
  rerender(page(<button data-dialog-primary>Load</button>));
  expect(document.body).toHaveFocus();
});

it("enters the incoming page from an inert outgoing card", () => {
  render(
    <main>
      <button>Play</button>
    </main>,
  );
  screen.getByRole("button", { name: "Play" }).focus();
  screen.getByRole("main").setAttribute("inert", "");
  render(
    <ScreenPage title="Choose a game" controllerEntry=".mission">
      <button className="mission">View game</button>
    </ScreenPage>,
  );
  expect(screen.getByRole("button", { name: "View game" })).toHaveFocus();
});

it("defers entry while a modal owns focus", () => {
  const { unmount } = render(
    <div role="menu">
      <button>Option</button>
    </div>,
  );
  const option = screen.getByRole("button", { name: "Option" });
  option.focus();
  const content = <button data-dialog-primary>Load</button>;
  const { rerender } = render(page(content));
  expect(option).toHaveFocus();
  unmount();
  rerender(page(content));
  expect(screen.getByRole("button", { name: "Load" })).toHaveFocus();
});

it("leaves a choice on the page alone while loading", () => {
  const content = (loaded: boolean) =>
    page(
      <>
        <button>Search</button>
        {loaded && <button data-dialog-primary>Load</button>}
      </>,
    );
  const { rerender } = render(content(false));
  const search = screen.getByRole("button", { name: "Search" });
  search.focus();
  rerender(content(true));
  expect(search).toHaveFocus();
});
