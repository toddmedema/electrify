import * as React from "react";
import { render, screen } from "@testing-library/react";
import { MapProjectPanel } from "./MapPanelWindow";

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
