import * as React from "react";
import { createNextState as produce } from "@reduxjs/toolkit";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createGame } from "../../testing/Simulator";
import { GameType } from "../../Types";
import OperationsPriorities from "./OperationsPriorities";

function fixture(change?: (game: GameType) => void) {
  return produce(createGame({ scenarioId: 111 }), (draft) => {
    change?.(draft as GameType);
  });
}

function props(game = fixture()) {
  return {
    game,
    upcoming: [],
    onHoldUpcoming: jest.fn(),
    onEvidence: jest.fn(),
  };
}

beforeEach(() => localStorage.clear());

test("a current shortage never replaces the two pinned requirements or repeats the grid status", () => {
  const game = fixture((draft) => {
    draft.timeline[0].supplyW = 1;
    draft.timeline[0].demandW = 2;
  });
  render(<OperationsPriorities {...props(game)} />);
  expect(screen.getByRole("heading", { name: "Goals" })).toBeVisible();
  expect(screen.getByRole("button", { name: /Stay solvent/ })).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: /Keep the power flowing/,
    }),
  ).toBeVisible();
  expect(screen.queryByText("Blackout")).not.toBeInTheDocument();
});

test("players can choose concurrent goals and their choices survive remount", async () => {
  const user = userEvent.setup();
  const passed = props(createGame({ scenarioId: 100 }));
  const view = render(<OperationsPriorities {...passed} />);
  await user.click(screen.getByRole("button", { name: "Choose pinned goals" }));
  await user.click(
    screen.getByRole("menuitemcheckbox", {
      name: /Retain the community/,
    }),
  );
  await user.keyboard("{Escape}");
  view.unmount();
  render(<OperationsPriorities {...passed} />);
  expect(
    screen.getByRole("button", { name: /Keep the power flowing/ }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: /Retain the community/,
    }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Stay solvent/ }));
  expect(passed.onEvidence).toHaveBeenCalledWith("finances");
});
