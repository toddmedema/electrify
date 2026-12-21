import { act, fireEvent, render, screen } from "@testing-library/react";
import UtilityLogoPicker from "./UtilityLogoPicker";
import { playerColor } from "./PlayerColor";
import { UTILITY_COLORS, type UtilityLogoId } from "../../data/UtilityLogos";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("supports name typeahead and spatial navigation without selecting taken logos", () => {
  const onChange = jest.fn<void, [UtilityLogoId | null]>();
  render(
    <UtilityLogoPicker
      onChange={onChange}
      taken={new Map([["sunburst", { name: "Alice", color: "#32766a" }]])}
    />,
  );
  const picker = screen.getByRole("combobox", {
    name: "Logo: Random",
  });

  // Keep both typed prefixes within the typeahead window under any runner load.
  fireEvent.keyDown(picker, { key: "p" });
  act(() => jest.advanceTimersByTime(100));
  fireEvent.keyDown(picker, { key: "y" });
  expect(onChange).toHaveBeenNthCalledWith(1, "riven-peak");
  expect(onChange).toHaveBeenNthCalledWith(2, "grid-pylon");
  onChange.mockClear();

  fireEvent.mouseDown(picker);
  const option = (name: string | RegExp) =>
    screen.getByRole("option", { name });
  const focusOption = (name: string) => {
    const item = option(name);
    act(() => item.focus());
    return item;
  };
  focusOption("Random");
  fireEvent.keyDown(option("Random"), { key: "ArrowDown" });
  expect(option("Bolt")).toHaveFocus();
  fireEvent.keyDown(option("Bolt"), { key: "ArrowRight" });
  expect(option("Flywheel")).toHaveFocus();
  fireEvent.keyDown(option("Flywheel"), { key: "ArrowDown" });
  expect(option("Pinesward")).toHaveFocus();
  fireEvent.keyDown(option("Pinesward"), { key: "ArrowUp" });
  expect(option("Flywheel")).toHaveFocus();
  fireEvent.keyDown(option("Flywheel"), { key: "ArrowUp" });
  expect(option("Random")).toHaveFocus();

  focusOption("Pinesward");
  fireEvent.keyDown(option("Pinesward"), { key: "p" });
  act(() => jest.advanceTimersByTime(100));
  fireEvent.keyDown(option("Plume"), { key: "y" });
  expect(option("Pylon")).toHaveFocus();

  focusOption("Starharbor");
  fireEvent.keyDown(option("Starharbor"), { key: "ArrowRight" });
  const taken = option(/Sunburst · Taken by Alice/);
  expect(taken).toHaveFocus();
  expect(taken).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(taken);
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.click(option("Pylon"));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith("grid-pylon");
});

test.each([
  [undefined, "Random"],
  ["Blue", "Electric"],
  ["Teal", "Ocean"],
  ["Rose", "Sunset"],
  ["Gold", "Copper"],
  ["Frost", "Frost"],
  ["Lime", "Uranium"],
  ["Violet", "Plasma"],
  ["Ember", "Ember"],
] as const)(
  "collapsed player color names %s beside the swatch",
  (color, name) => {
    render(
      <UtilityLogoPicker
        utilityColor={color}
        onColor={jest.fn()}
        onChange={jest.fn()}
      />,
    );
    const picker = screen.getByRole("combobox", {
      name: "Color: " + name,
    });
    expect(picker.querySelector(".utilityColorSwatch") !== null).toBe(!!color);
    expect(picker.querySelector(".utilityLogoIcon") !== null).toBe(!color);
    expect(picker).toHaveAttribute("title", name);
    expect(picker).toHaveTextContent(name);
  },
);

test("offers eight distinct player colors and selects from the second row", () => {
  const onColor = jest.fn();
  render(<UtilityLogoPicker onChange={jest.fn()} onColor={onColor} />);
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Color: Random" }));
  expect(screen.getAllByRole("option")).toHaveLength(9);
  expect(
    new Set(UTILITY_COLORS.map((choice) => playerColor(0, undefined, choice)))
      .size,
  ).toBe(8);
  const electric = screen.getByRole("option", { name: "Electric" });
  fireEvent.keyDown(electric, { key: "ArrowDown" });
  const frost = screen.getByRole("option", { name: "Frost" });
  expect(frost).toHaveFocus();
  fireEvent.click(frost);
  expect(onColor).toHaveBeenCalledWith("Frost");
});
