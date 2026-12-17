import { act, render, screen, waitFor } from "@testing-library/react";
import { Dialog } from "@mui/material";
import DeferredSnackbar from "./DeferredSnackbar";
import TileWorkspaceSurface from "./TileWorkspaceSurface";

const dialog = (
  <Dialog open>
    <span>Review</span>
  </Dialog>
);

function Toast({
  overModal,
  onClose,
  message = "Paused Coal",
  allowWorkspaceDialog,
}: {
  overModal?: boolean;
  allowWorkspaceDialog?: boolean;
  onClose?: () => void;
  message?: string;
}) {
  return (
    <DeferredSnackbar
      open={!!message}
      overModal={overModal}
      allowWorkspaceDialog={allowWorkspaceDialog}
      message={message}
      autoHideDuration={1000}
      onClose={onClose}
    />
  );
}

function TileFeedback({
  tileOpen,
  message = "",
  onClose,
}: {
  tileOpen: boolean;
  message?: string;
  onClose?: () => void;
}) {
  return (
    <>
      <main>
        {tileOpen && (
          <TileWorkspaceSurface
            title="Natural Gas CC"
            focusKey="gas-cc"
            onClose={() => {}}
          >
            <button type="button">Resume</button>
            <button type="button">Sell</button>
          </TileWorkspaceSurface>
        )}
      </main>
      <Toast message={message} onClose={onClose} />
    </>
  );
}

it("holds feedback for a nested tile dialog opened after the snackbar mounts", async () => {
  const view = render(<TileFeedback tileOpen={false} />);
  // Measure the Grow exit on waitFor's clock even when the test worker is busy.
  jest.useFakeTimers();
  try {
    view.rerender(<TileFeedback tileOpen message="Paused Natural Gas CC" />);
    await waitFor(() => {
      expect(
        screen.queryByText("Paused Natural Gas CC"),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Sell" })).toBeEnabled();
    view.rerender(
      <TileFeedback tileOpen={false} message="Paused Natural Gas CC" />,
    );
    expect(
      await screen.findByText("Paused Natural Gas CC"),
    ).toBeInTheDocument();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

it("keeps the latest tile feedback pending with a full timer after the dialog closes", async () => {
  jest.useFakeTimers();
  try {
    const onClose = jest.fn();
    const view = render(
      <TileFeedback
        tileOpen
        message="Paused Natural Gas CC"
        onClose={onClose}
      />,
    );
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(
      <TileFeedback
        tileOpen
        message="Resumed Natural Gas CC"
        onClose={onClose}
      />,
    );
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.queryByText("Resumed Natural Gas CC"),
    ).not.toBeInTheDocument();
    view.rerender(
      <TileFeedback
        tileOpen={false}
        message="Resumed Natural Gas CC"
        onClose={onClose}
      />,
    );
    await act(async () => {
      jest.advanceTimersByTime(0);
    });
    expect(screen.getByText("Resumed Natural Gas CC")).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(999);
    });
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Paused Natural Gas CC")).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it("holds a toast while a dialog is open and shows it afterwards", async () => {
  const view = render(dialog);
  view.rerender(
    <>
      {dialog}
      <Toast />
    </>,
  );
  expect(screen.queryByText("Paused Coal")).not.toBeInTheDocument();
  view.rerender(<Toast />);
  expect(await screen.findByText("Paused Coal")).toBeInTheDocument();
});

it("shows the latest pending feedback after a MUI dialog closes and accepts new feedback", async () => {
  const feedback = (dialogOpen: boolean, message: string) => (
    <>
      {dialogOpen && dialog}
      <Toast message={message} />
    </>
  );
  const view = render(feedback(true, "Paused Coal"));
  await waitFor(() => {
    expect(screen.queryByText("Paused Coal")).not.toBeInTheDocument();
  });
  view.rerender(feedback(true, "Resumed Coal"));
  expect(screen.queryByText("Resumed Coal")).not.toBeInTheDocument();
  view.rerender(feedback(false, "Resumed Coal"));
  expect(await screen.findByText("Resumed Coal")).toBeInTheDocument();
  expect(screen.queryByText("Paused Coal")).not.toBeInTheDocument();
  view.rerender(feedback(false, "Sold Coal"));
  expect(screen.getByText("Sold Coal")).toBeInTheDocument();
  expect(screen.queryByText("Resumed Coal")).not.toBeInTheDocument();
});

it("starts the timer only once the toast shows", () => {
  jest.useFakeTimers();
  try {
    const onClose = jest.fn();
    const view = render(dialog);
    view.rerender(
      <>
        {dialog}
        <Toast onClose={onClose} />
      </>,
    );
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(<Toast onClose={onClose} />);
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(onClose).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it("shows the dialog's own feedback straight away, clear of its actions", () => {
  const view = render(dialog);
  view.rerender(
    <>
      {dialog}
      <Toast overModal />
    </>,
  );
  const toast = screen.getByText("Paused Coal");
  // eslint-disable-next-line testing-library/no-node-access
  expect(toast.closest(".MuiSnackbar-root")).toHaveClass(
    "MuiSnackbar-anchorOriginTopCenter",
  );
});

it("sits below open menus and popovers unless it is a dialog's own feedback", () => {
  /* eslint-disable testing-library/no-node-access */
  const view = render(<Toast />);
  const layer = () =>
    getComputedStyle(
      screen.getByText("Paused Coal").closest(".MuiSnackbar-root")!,
    ).zIndex;
  expect(layer()).toBe("1260");
  view.rerender(<Toast overModal />);
  expect(layer()).toBe("1400");
  /* eslint-enable testing-library/no-node-access */
});

it("keeps a clock notice available beside a tile and yields to a blocking dialog", async () => {
  const tree = (blocking: boolean) => (
    <>
      <main>
        <TileWorkspaceSurface
          title="Natural Gas CC"
          focusKey="gas-cc"
          onClose={() => {}}
        >
          <button type="button">Sell</button>
        </TileWorkspaceSurface>
      </main>
      {blocking && dialog}
      <Toast allowWorkspaceDialog message="Construction complete" />
    </>
  );
  // Drive Grow and waitFor on the same clock, including the initial enter.
  jest.useFakeTimers();
  const view = render(tree(false));
  try {
    expect(screen.getByText("Construction complete")).toBeVisible();
    view.rerender(tree(true));
    await waitFor(() =>
      expect(
        screen.queryByText("Construction complete"),
      ).not.toBeInTheDocument(),
    );
    view.rerender(tree(false));
    expect(await screen.findByText("Construction complete")).toBeVisible();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

it.each(["mount", "enable"])(
  "keeps the full visible budget after %s in an unfocused window",
  (mode) => {
    jest.useFakeTimers();
    const focus = jest
      .spyOn(document, "hasFocus")
      .mockReturnValue(mode === "enable");
    const budget = { remaining: () => 500, save: jest.fn(), expire: jest.fn() };
    const toast = (timed: boolean) => (
      <DeferredSnackbar
        open
        message="Completed"
        displayTime={timed ? budget : undefined}
      />
    );
    const view = render(toast(mode === "mount"));
    try {
      if (mode === "enable") {
        focus.mockReturnValue(false);
        act(() => {
          window.dispatchEvent(new Event("blur"));
        });
        view.rerender(toast(true));
      }
      act(() => jest.advanceTimersByTime(2000));
      expect(budget.expire).not.toHaveBeenCalled();
      expect(budget.save).not.toHaveBeenCalled();
      focus.mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      act(() => jest.advanceTimersByTime(499));
      expect(budget.expire).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(1));
      expect(budget.expire).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      focus.mockRestore();
      jest.useRealTimers();
    }
  },
);
