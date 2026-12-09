import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import ConfirmDialog from "./ConfirmDialog";
import DecisionDialog from "./DecisionDialog";
import InfoDialog from "./InfoDialog";

function clickBackdrop(dialog: HTMLElement) {
  // eslint-disable-next-line testing-library/no-node-access -- MUI's backdrop click target is the unlabeled dialog container.
  const container = dialog.parentElement!;
  fireEvent.mouseDown(container);
  fireEvent.click(container);
}

describe("ConfirmDialog", () => {
  it("cancels and confirms through its two buttons", () => {
    const onCancel = jest.fn();
    const onConfirm = jest.fn();
    render(
      <ConfirmDialog
        open
        title="Sell it?"
        confirmLabel="Sell"
        onCancel={onCancel}
        onConfirm={onConfirm}
      >
        You will receive $1M.
      </ConfirmDialog>,
    );
    expect(screen.getByText("You will receive $1M.")).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Sell it?" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
    const confirm = screen.getByText("Sell");
    expect(confirm).toHaveFocus();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("keeps its clicks from reaching a clickable row behind it", () => {
    const onRowClick = jest.fn();
    render(
      <div onClick={onRowClick}>
        <ConfirmDialog
          open
          isolateClicks
          title="Sell it?"
          cancelLabel="Never mind"
          confirmLabel="Sell"
          onCancel={() => undefined}
          onConfirm={() => undefined}
        />
      </div>,
    );
    fireEvent.click(screen.getByText("Never mind"));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("disables the confirm action on request", () => {
    render(
      <ConfirmDialog
        open
        title="Retrofit?"
        confirmLabel="Pay $5M"
        confirmDisabled
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(screen.getByText("Pay $5M")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("keeps a pending confirmation open until dismissal is available again", () => {
    const onCancel = jest.fn();
    const onConfirm = jest.fn();
    const confirmation = (pending: boolean) => (
      <ConfirmDialog
        open
        pending={pending}
        title="Sell it?"
        confirmLabel="Sell"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
    const { rerender } = render(confirmation(true));
    const dialog = screen.getByRole("dialog", { name: "Sell it?" });
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sell" })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    clickBackdrop(dialog);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    rerender(confirmation(false));
    clickBackdrop(dialog);
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("focuses the safe action for a destructive decision", () => {
    render(
      <ConfirmDialog
        open
        destructive
        title="Delete run?"
        confirmLabel="Delete"
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });
});

describe("DecisionDialog", () => {
  it("requires its explicit action when the prompt has no Cancel handler", () => {
    const next = jest.fn();
    render(
      <DecisionDialog
        open
        closable
        title="Chapter complete"
        actions={<button onClick={next}>Next</button>}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Chapter complete" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(fireEvent.keyDown(dialog, { key: "Escape" })).toBe(false);
    clickBackdrop(dialog);
    expect(dialog).toBeInTheDocument();
    expect(next).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("InfoDialog", () => {
  it("defaults to a single Close button", () => {
    const onClose = jest.fn();
    render(
      <InfoDialog open title="Carbon fee" onClose={onClose}>
        A fee on emissions.
      </InfoDialog>,
    );
    expect(screen.getByText("Carbon fee")).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Carbon fee" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("replaces the Close button with custom actions", () => {
    render(
      <InfoDialog
        open
        title="Install"
        onClose={() => undefined}
        actions={<button type="button">Got it</button>}
      >
        Steps.
      </InfoDialog>,
    );
    expect(screen.queryByText("Close")).not.toBeInTheDocument();
    expect(screen.getByText("Got it")).toBeInTheDocument();
  });
});
