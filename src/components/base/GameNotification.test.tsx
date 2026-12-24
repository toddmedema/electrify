import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useReducer } from "react";
import type { PresentedSnackbar } from "../../Types";
import reducer, {
  initialUI,
  snackbarClose,
  snackbarDismiss,
  snackbarOpen,
} from "../../reducers/UI";
import GameNotification from "./GameNotification";

beforeEach(() => jest.spyOn(document, "hasFocus").mockReturnValue(true));
afterEach(() => jest.restoreAllMocks());

function NoticeStack({ notices }: { notices: PresentedSnackbar[] }) {
  const [ui, dispatch] = useReducer(reducer, initialUI, (initial) =>
    notices.reduce(
      (state, notice) => reducer(state, snackbarOpen(notice)),
      initial,
    ),
  );
  return (
    <>
      <button type="button">Map control</button>
      <button
        type="button"
        onClick={() =>
          dispatch(
            snackbarOpen({
              open: true,
              message: "Copied",
              timeout: 500,
              overModal: true,
            }),
          )
        }
      >
        Interrupt
      </button>
      <GameNotification
        game={true}
        pending={ui.snackbarQueue}
        snackbar={ui.snackbar}
        closeSnackbar={(id) => dispatch(snackbarClose(id))}
        dismissSnackbar={(id) =>
          id !== undefined && dispatch(snackbarDismiss(id))
        }
        speedDisabled={false}
      />
    </>
  );
}

const notices = ["Wind", "Solar", "Coal", "Nuclear"].map((name) => ({
  open: true,
  message: `Event for ${name}`,
  actionLabel: name === "Nuclear" ? undefined : "View events",
  actionPlacement: "view" as const,
  timeout: 6000,
  group: name,
}));

it("announces and focuses only the front notice, then advances from keyboard Back", () => {
  const { container } = render(<NoticeStack notices={notices} />);
  // Each edge is visual evidence of a waiting notice and carries no accessible content.
  const edges = () =>
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    Array.from(container.querySelectorAll("[data-notification-edge]"));
  expect(edges()).toHaveLength(2);
  for (const edge of edges())
    expect(edge).toHaveAttribute("aria-hidden", "true");
  expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
  expect(screen.queryByText("Event for Solar")).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "View events" })).toHaveLength(
    1,
  );

  const map = screen.getByRole("button", { name: "Map control" });
  const dismiss = () =>
    screen.getByRole("button", { name: "Dismiss notification" });
  expect(dismiss()).toHaveAccessibleDescription("3 more notifications");
  act(() => map.focus());
  // Escape goes to the tool/map while the notification has no focus.
  expect(fireEvent.keyDown(map, { key: "Escape" })).toBe(true);
  expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
  act(() => dismiss().focus());
  expect(fireEvent.keyDown(dismiss(), { key: "Escape" })).toBe(false);
  expect(screen.getByRole("alert")).toHaveTextContent("Event for Solar");
  expect(dismiss()).toHaveFocus();
  expect(edges()).toHaveLength(2);

  fireEvent.click(dismiss());
  expect(screen.getByRole("alert")).toHaveTextContent("Event for Coal");
  expect(edges()).toHaveLength(1);
  fireEvent.click(dismiss());
  expect(screen.getByRole("alert")).toHaveTextContent("Event for Nuclear");
  expect(edges()).toHaveLength(0);
  fireEvent.click(dismiss());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(map).toHaveFocus();
});

it("starts the next notice's own timeout as it reaches the front", () => {
  jest.useFakeTimers();
  const view = render(<NoticeStack notices={notices.slice(0, 2)} />);
  try {
    act(() => jest.advanceTimersByTime(5999));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Solar");
    act(() => jest.advanceTimersByTime(5999));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Solar");
    act(() => jest.advanceTimersByTime(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

it("uses only the remaining display time after a notice is interrupted", () => {
  jest.useFakeTimers();
  const view = render(<NoticeStack notices={notices.slice(0, 2)} />);
  try {
    act(() => jest.advanceTimersByTime(5000));
    fireEvent.click(screen.getByRole("button", { name: "Interrupt" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Copied");
    act(() => jest.advanceTimersByTime(500));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
    act(() => jest.advanceTimersByTime(999));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Solar");
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

it.each(["hover", "focus"])(
  "preserves time paused by %s when an interruption replaces the front notice",
  (interaction) => {
    jest.useFakeTimers();
    const view = render(<NoticeStack notices={notices.slice(0, 2)} />);
    try {
      act(() => jest.advanceTimersByTime(1000));
      const front = screen.getByRole("alert");
      if (interaction === "hover") fireEvent.mouseEnter(front);
      else
        act(() => screen.getByRole("button", { name: "View events" }).focus());
      act(() => jest.advanceTimersByTime(10_000));
      expect(front).toHaveTextContent("Event for Wind");

      const interrupt = screen.getByRole("button", { name: "Interrupt" });
      fireEvent.click(interrupt);
      expect(screen.getByRole("alert")).toHaveTextContent("Copied");
      act(() => interrupt.focus());
      act(() => jest.advanceTimersByTime(500));
      expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
      act(() => jest.advanceTimersByTime(4999));
      expect(screen.getByRole("alert")).toHaveTextContent("Event for Wind");
      act(() => jest.advanceTimersByTime(1));
      expect(screen.getByRole("alert")).toHaveTextContent("Event for Solar");
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  },
);

it("completes an accepted swipe even when the next card interrupts its animation", () => {
  jest.useFakeTimers();
  const view = render(<NoticeStack notices={notices.slice(0, 2)} />);
  try {
    const front = screen.getByRole("alert");
    const pointer = (type: string, clientX: number) =>
      Object.assign(new Event(type, { bubbles: true }), {
        pointerId: 1,
        button: 0,
        clientX,
        clientY: 8,
      });
    fireEvent(front, pointer("pointerdown", 8));
    fireEvent(front, pointer("pointerup", 70));
    expect(front).toHaveStyle({ opacity: "0" });
    fireEvent.click(screen.getByRole("button", { name: "Interrupt" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Copied");
    act(() => jest.advanceTimersByTime(500));
    expect(screen.getByRole("alert")).toHaveTextContent("Event for Solar");
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

it("announces routine guidance politely", () => {
  render(<NoticeStack notices={[{ ...notices[0], routine: true }]} />);
  expect(screen.getByRole("status")).toHaveTextContent("Event for Wind");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
  "Show on map",
  "View event",
  "View blackouts",
  "View events",
  "Events",
  "Show in Fleet",
])("shows an eye for %s", (actionLabel) => {
  const view = render(
    <NoticeStack
      notices={[
        {
          open: true,
          message: "Event for Wind",
          actionLabel,
          actionPlacement: "view",
          timeout: 6000,
          group: "wind",
        },
      ]}
    />,
  );
  try {
    const link = screen.getByRole("button", { name: actionLabel });
    expect(link).toHaveAccessibleDescription("Event for Wind");
    expect(screen.queryByText(actionLabel)).toBeNull();
    const glyph = within(link).getByText("", {
      selector: 'svg[aria-hidden="true"]',
    });
    expect(glyph).toBeVisible();
    render(<EyeIcon data-testid="reference-eye" />);
    expect(glyph.innerHTML).toBe(screen.getByTestId("reference-eye").innerHTML);
    fireEvent.click(screen.getByText("Event for Wind"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    view.unmount();
  }
});

it("keeps other action labels as visible text", () => {
  const view = render(
    <NoticeStack
      notices={[
        { ...notices[0], actionLabel: "Retry", actionPlacement: undefined },
      ]}
    />,
  );
  try {
    const link = screen.getByRole("button", { name: "Retry" });
    expect(within(link).getByText("Retry")).toBeVisible();
  } finally {
    view.unmount();
  }
});

it("keeps a decision in the front card until it is dismissed", () => {
  jest.useFakeTimers();
  const view = render(
    <NoticeStack
      notices={[
        {
          message: "Bankruptcy imminent",
          detail: "New rate 5.04¢/kWh",
          open: true,
          group: "bankruptcy",
          timeout: null,
          actionLabel: "Raise rates 26%",
          actionPlacement: "secondary",
          keepsSlot: true,
        },
        notices[0],
      ]}
    />,
  );
  try {
    act(() => jest.advanceTimersByTime(30_000));
    expect(screen.getByRole("alert")).toHaveTextContent("Bankruptcy imminent");
    expect(
      screen.getByRole("button", { name: "Raise rates 26%" }),
    ).toHaveAccessibleDescription("New rate 5.04¢/kWh");
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(notices[0].message);
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});
