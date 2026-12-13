import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import { MapProjectPanel } from "./MapPanelWindow";
import { GameToolMemoryContext, ToolScrollMemory } from "./GameToolMemory";
import { revealControl } from "./RevealControl";

jest.mock("./RevealControl");
const reveal = jest.mocked(revealControl);

const panel = (focusKey: string) => (
  <MapProjectPanel
    title="Build"
    catalogue
    focusKey={focusKey}
    onClose={() => undefined}
  >
    <p>Project</p>
  </MapProjectPanel>
);

const menu = (
  <ul role="menu" aria-label="Game menu">
    <li role="menuitem" tabIndex={-1}>
      Settings
    </li>
  </ul>
);

it("takes focus when a project opens and when it changes", () => {
  const { rerender } = render(panel("true:sites"));
  const heading = screen.getByRole("heading", { name: "Build" });
  expect(heading).toHaveFocus();
  heading.blur();
  rerender(panel("false:tile"));
  expect(heading).toHaveFocus();
});

it("leaves focus with a menu that opened above it", () => {
  const { rerender } = render(
    <>
      {panel("true:sites")}
      {menu}
    </>,
  );
  const item = screen.getByRole("menuitem", { name: "Settings" });
  item.focus();
  rerender(
    <>
      {panel("false:tile")}
      {menu}
    </>,
  );
  expect(item).toHaveFocus();
});

it("takes focus again once the menu has closed", () => {
  const { rerender } = render(
    <>
      {panel("true:sites")}
      {menu}
    </>,
  );
  rerender(
    <>
      {panel("false:tile")}
      <ul role="menu" aria-label="Game menu" hidden />
    </>,
  );
  expect(screen.getByRole("heading", { name: "Build" })).toHaveFocus();
});

it("still takes focus when an overlay inside the panel is visible", () => {
  const withPreview = (focusKey: string) => (
    <MapProjectPanel
      title="Build"
      catalogue
      focusKey={focusKey}
      onClose={() => undefined}
    >
      <section data-escape-overlay="true">Technology preview</section>
    </MapProjectPanel>
  );
  const { rerender } = render(withPreview("true:sites"));
  const heading = screen.getByRole("heading", { name: "Build" });
  expect(heading).toHaveFocus();
  heading.blur();
  rerender(withPreview("false:tile"));
  expect(heading).toHaveFocus();
});

it("still takes focus when a lighter overlay outside the panel is visible", () => {
  const { rerender } = render(
    <>
      {panel("true:sites")}
      <section data-escape-overlay="true">Size popover</section>
    </>,
  );
  const heading = screen.getByRole("heading", { name: "Build" });
  heading.blur();
  rerender(
    <>
      {panel("false:tile")}
      <section data-escape-overlay="true">Size popover</section>
    </>,
  );
  expect(heading).toHaveFocus();
});

it.each([
  { disabled: false, focus: "first Review", position: 0 },
  { disabled: true, focus: "title", position: 100 },
])(
  "hands focus to the $focus while a nested saved offset cannot fit",
  ({ disabled, position }) => {
    const catalogueKey = "project.catalogue.scroll";
    const memory = new Map([
      ["workspace.BUILD_GENERATORS.scroll", 180],
      [catalogueKey, 180],
    ]);
    const list = React.createRef<HTMLDivElement>();
    const positions = new Map<HTMLElement, number>();
    const scroll = jest.spyOn(HTMLElement.prototype, "scrollTop", "set");
    const read = jest.spyOn(HTMLElement.prototype, "scrollTop", "get");
    scroll.mockImplementation(function (this: HTMLElement, value: number) {
      positions.set(this, Math.min(value, 100));
    });
    read.mockImplementation(function (this: HTMLElement) {
      return positions.get(this) ?? 0;
    });
    reveal.mockImplementation(() => {
      for (const scroller of positions.keys()) scroller.scrollTop = 0;
    });
    jest.useFakeTimers();
    document.documentElement.dataset.controllerInput = "true";
    try {
      render(
        <GameToolMemoryContext.Provider value={memory}>
          <MapProjectPanel
            title="Build"
            catalogue
            focusKey="sites"
            onClose={() => undefined}
          >
            <div className="buildFacilities">
              <div className="cardList" ref={list}>
                <button className="buy-button" disabled={disabled}>
                  Review Solar
                </button>
              </div>
              <ToolScrollMemory id={catalogueKey} scrollRef={list} />
            </div>
          </MapProjectPanel>
        </GameToolMemoryContext.Provider>,
      );
      const review = screen.getByRole("button", { name: "Review Solar" });
      const heading = screen.getByRole("heading", { name: "Build" });
      expect(disabled ? heading : review).toHaveFocus();
      expect(reveal.mock.calls).toEqual(disabled ? [] : [[review]]);
      expect(list.current!.scrollTop).toBe(position);
      act(() => jest.advanceTimersByTime(48));
      expect(list.current!.scrollTop).toBe(position);
    } finally {
      delete document.documentElement.dataset.controllerInput;
      jest.useRealTimers();
      scroll.mockRestore();
      read.mockRestore();
      reveal.mockReset();
    }
  },
);
