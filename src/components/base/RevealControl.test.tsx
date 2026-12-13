import { render, screen } from "@testing-library/react";
import { revealControl } from "./RevealControl";

it("scrolls intentional surfaces without moving hidden shell tracks in any layout", () => {
  render(
    <div data-testid="shell" style={{ overflowY: "hidden" }}>
      <div data-testid="pane" style={{ overflowY: "auto" }}>
        <button>Purchase</button>
      </div>
    </div>,
  );
  const shell = screen.getByTestId("shell");
  const pane = screen.getByTestId("pane");
  const control = screen.getByRole("button");
  Object.defineProperty(pane, "clientHeight", { value: 200 });
  jest
    .spyOn(pane, "getBoundingClientRect")
    .mockReturnValue({ top: 20 } as DOMRect);
  jest
    .spyOn(control, "getBoundingClientRect")
    .mockReturnValue({ top: 260, bottom: 300 } as DOMRect);
  revealControl(control);
  expect(pane.scrollTop).toBe(80);
  expect(shell.scrollTop).toBe(0);
  jest.restoreAllMocks();
});

it("leaves the room a control asks for under a pinned bar", () => {
  render(
    <div data-testid="pane" style={{ overflowY: "auto" }}>
      <button style={{ scrollMarginTop: "64px" }}>Chart help</button>
    </div>,
  );
  const pane = screen.getByTestId("pane");
  const control = screen.getByRole("button");
  Object.defineProperty(pane, "clientHeight", { value: 200 });
  pane.scrollTop = 300;
  jest
    .spyOn(pane, "getBoundingClientRect")
    .mockReturnValue({ top: 20 } as DOMRect);
  // On screen, but behind the bar at the top of the pane
  jest
    .spyOn(control, "getBoundingClientRect")
    .mockReturnValue({ top: 30, bottom: 70 } as DOMRect);
  revealControl(control);
  expect(pane.scrollTop).toBe(246);
  jest.restoreAllMocks();
});

it("shows the top of a target taller than its pane", () => {
  render(
    <div data-testid="pane" style={{ overflowY: "auto" }}>
      <button style={{ scrollMarginTop: "64px" }}>Tall chart</button>
    </div>,
  );
  const pane = screen.getByTestId("pane");
  const chart = screen.getByRole("button");
  Object.defineProperty(pane, "clientHeight", { value: 200 });
  jest
    .spyOn(pane, "getBoundingClientRect")
    .mockReturnValue({ top: 20 } as DOMRect);
  jest
    .spyOn(chart, "getBoundingClientRect")
    .mockReturnValue({ top: 150, bottom: 450 } as DOMRect);
  revealControl(chart);
  expect(pane.scrollTop).toBe(66);
  jest.restoreAllMocks();
});

it("leaves room below a focused control at the pane edge", () => {
  render(
    <div data-testid="pane" style={{ overflowY: "auto" }}>
      <button style={{ scrollMarginBottom: "12px" }}>Monthly output</button>
    </div>,
  );
  const pane = screen.getByTestId("pane");
  const control = screen.getByRole("button");
  Object.defineProperty(pane, "clientHeight", { value: 200 });
  jest
    .spyOn(pane, "getBoundingClientRect")
    .mockReturnValue({ top: 20 } as DOMRect);
  jest
    .spyOn(control, "getBoundingClientRect")
    .mockReturnValue({ top: 178, bottom: 218 } as DOMRect);
  revealControl(control);
  expect(pane.scrollTop).toBe(10);
  jest.restoreAllMocks();
});
