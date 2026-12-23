import { act, fireEvent, render, screen } from "@testing-library/react";
import CoopLeaderboard from "./LeaderboardTable";
import { notifyCoopScoreSaved } from "./Leaderboard";
import { coopControls } from "./Registry";

jest.mock("./Registry", () => ({ coopControls: jest.fn() }));

test("setup refreshes its board if a team score finishes saving after the result closes", async () => {
  const readScores = jest
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ score: 73, companies: ["North", "Bay"] }])
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce([{ score: 90, companies: ["North", "Bay"] }]);
  jest.mocked(coopControls).mockReturnValue({
    readScores,
    start: jest.fn(),
    ready: jest.fn(),
    back: jest.fn(),
    copyCode: jest.fn(),
    openSaves: jest.fn(),
  });
  // Settle the mocked reads inside act instead of polling for their rows: findBy gives up
  // after one second, which a slow runner's first role query can use up on its own.
  const settleReads = () =>
    act(async () => {
      await Promise.allSettled(
        readScores.mock.results.map((read) => read.value),
      );
    });
  render(
    <CoopLeaderboard
      board={{
        mode: "standard",
        locationId: "SF",
        difficulty: "Manager",
        playerCount: 2,
        ownership: "Public",
        durationMonths: 60,
      }}
      locationName="San Francisco"
    />,
  );
  await settleReads();
  expect(screen.getByText(/first team to set a high score/)).toBeVisible();
  act(notifyCoopScoreSaved);
  await settleReads();
  expect(screen.getByRole("row", { name: "1 North · Bay 73" })).toBeVisible();
  act(notifyCoopScoreSaved);
  await settleReads();
  const retry = screen.getByRole("button", { name: "Try again" });
  expect(screen.getByText("73")).toBeVisible();
  fireEvent.click(retry);
  await settleReads();
  expect(screen.getByText("90")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.getByText(/San Francisco.*2 players/)).toBeVisible();
});
