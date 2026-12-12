import { render, screen } from "@testing-library/react";
import { openPauseMenuFromEscape } from "./openPauseMenu";

function escapeOn(target: EventTarget = document.body, repeat = false) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    repeat,
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  jest
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => {
  jest.restoreAllMocks();
});

it("opens the pause menu from Escape when nothing is selected", () => {
  const open = jest.fn();
  render(
    <main className="base_main">
      <button className="gameMenuButton" onClick={open}>
        menu
      </button>
    </main>,
  );
  const event = escapeOn();
  expect(openPauseMenuFromEscape(event)).toBe(true);
  expect(event.defaultPrevented).toBe(true);
  expect(open).toHaveBeenCalledTimes(1);
});

it("leaves Escape to a text field and to an overlay", () => {
  const open = jest.fn();
  const view = render(
    <main className="base_main">
      <button className="gameMenuButton" onClick={open}>
        menu
      </button>
      <input aria-label="Name" />
    </main>,
  );
  expect(openPauseMenuFromEscape(escapeOn(screen.getByLabelText("Name")))).toBe(
    false,
  );
  expect(open).not.toHaveBeenCalled();
  view.rerender(
    <>
      <main className="base_main">
        <button className="gameMenuButton" onClick={open}>
          menu
        </button>
      </main>
      <div className="MuiModal-root">Already open</div>
    </>,
  );
  expect(openPauseMenuFromEscape(escapeOn())).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it("still opens from a slider, and skips a hidden or repeating trigger", () => {
  const open = jest.fn();
  const view = render(
    <main className="base_main">
      <button className="gameMenuButton" hidden onClick={open}>
        menu
      </button>
      <input type="range" aria-label="Capacity" />
    </main>,
  );
  expect(
    openPauseMenuFromEscape(escapeOn(screen.getByLabelText("Capacity"))),
  ).toBe(false);
  view.rerender(
    <main className="base_main">
      <button className="gameMenuButton" onClick={open}>
        menu
      </button>
      <input type="range" aria-label="Capacity" />
    </main>,
  );
  expect(openPauseMenuFromEscape(escapeOn(document.body, true))).toBe(false);
  expect(
    openPauseMenuFromEscape(escapeOn(screen.getByLabelText("Capacity"))),
  ).toBe(true);
  expect(open).toHaveBeenCalledTimes(1);
});
