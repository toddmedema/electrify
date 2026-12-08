import { Button } from "@mui/material";
import { Tooltip, TooltipGroup } from "./components/base/ThemedTooltip";
import { ThemeProvider } from "@mui/material/styles";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createAppTheme } from "./Theme";

it.each(["light", "dark"] as const)(
  "%s tooltips are labels that never intercept the pointer",
  async (mode) => {
    render(
      <ThemeProvider theme={createAppTheme(mode)}>
        <Tooltip title="All requirements" open>
          <Button>Info</Button>
        </Tooltip>
      </ThemeProvider>,
    );
    const tooltip = await screen.findByRole("tooltip");
    fireEvent.mouseOver(tooltip);
    // A non-interactive popper has pointer-events: none, so clicks reach what lies beneath.
    expect(tooltip).not.toHaveClass("MuiTooltip-popperInteractive");
  },
);

it("keeps descriptive tooltips out of the browser title attribute", async () => {
  render(
    <Tooltip title="Already active" describeChild enterDelay={0}>
      <Button>Info</Button>
    </Tooltip>,
  );
  const button = screen.getByRole("button", { name: "Info" });
  expect(button).not.toHaveAttribute("title");
  expect(button).toHaveAttribute("aria-description", "Already active");
  fireEvent.mouseOver(button);
  const tip = await screen.findByRole("tooltip");
  expect(tip).toHaveTextContent("Already active");
  expect(button).toHaveAttribute("aria-describedby", tip.id);
});

it("shares one tooltip across a group and preserves anchor descriptions", () => {
  render(
    <TooltipGroup>
      <div>
        <button aria-describedby="existing" data-themed-tooltip="First detail">
          First
        </button>
        <button data-themed-tooltip="Second detail">Second</button>
        <span id="existing">Existing detail</span>
      </div>
    </TooltipGroup>,
  );
  const first = screen.getByRole("button", { name: "First" });
  const second = screen.getByRole("button", { name: "Second" });
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

  act(() => first.focus());
  const tip = screen.getByRole("tooltip");
  expect(tip).toHaveTextContent("First detail");
  expect(first).toHaveAccessibleDescription("Existing detail First detail");

  fireEvent(
    first,
    new MouseEvent("pointerout", { bubbles: true, relatedTarget: second }),
  );
  expect(screen.getByRole("tooltip")).toBe(tip);
  expect(tip).toHaveTextContent("Second detail");
  expect(first).toHaveAccessibleDescription("Existing detail");

  fireEvent(
    second,
    new MouseEvent("pointerout", {
      bubbles: true,
      relatedTarget: document.body,
    }),
  );
  expect(screen.getByRole("tooltip")).toBe(tip);
  expect(tip).toHaveTextContent("First detail");
  expect(second).not.toHaveAttribute("aria-describedby");

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(first).toHaveAccessibleDescription("Existing detail");
});
