import { act, fireEvent, render, screen } from "@testing-library/react";
import { useReducer } from "react";
import type { PresentedSnackbar } from "../../Types";
import reducer, {
  initialUI,
  snackbarClose,
  snackbarOpen,
} from "../../reducers/UI";
import GameNotification from "./GameNotification";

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
      <GameNotification
        game={true}
        pendingCount={ui.snackbarQueue?.length ?? 0}
        snackbar={ui.snackbar}
        closeSnackbar={(id) => dispatch(snackbarClose(id))}
        speedDisabled={false}
      />
    </>
  );
}

const notices = ["Wind", "Solar", "Coal", "Nuclear"].map((name) => ({
  open: true,
  message: `Paused ${name}`,
  actionLabel: "Undo",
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
  expect(screen.getByRole("alert")).toHaveTextContent("Paused Wind");
  expect(screen.queryByText("Paused Solar")).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);

  const map = screen.getByRole("button", { name: "Map control" });
  const dismiss = () =>
    screen.getByRole("button", { name: "Dismiss notification" });
  expect(dismiss()).toHaveAccessibleDescription("3 more notifications");
  act(() => map.focus());
  // Escape goes to the tool/map while the notification has no focus.
  expect(fireEvent.keyDown(map, { key: "Escape" })).toBe(true);
  expect(screen.getByRole("alert")).toHaveTextContent("Paused Wind");
  act(() => dismiss().focus());
  expect(fireEvent.keyDown(dismiss(), { key: "Escape" })).toBe(false);
  expect(screen.getByRole("alert")).toHaveTextContent("Paused Solar");
  expect(dismiss()).toHaveFocus();
  expect(edges()).toHaveLength(2);

  fireEvent.click(dismiss());
  expect(screen.getByRole("alert")).toHaveTextContent("Paused Coal");
  expect(edges()).toHaveLength(1);
  fireEvent.click(dismiss());
  expect(screen.getByRole("alert")).toHaveTextContent("Paused Nuclear");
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
    expect(screen.getByRole("alert")).toHaveTextContent("Paused Wind");
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Paused Solar");
    act(() => jest.advanceTimersByTime(5999));
    expect(screen.getByRole("alert")).toHaveTextContent("Paused Solar");
    act(() => jest.advanceTimersByTime(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});
