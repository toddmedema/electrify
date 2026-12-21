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
  expect(
    await screen.findByText(/first team to set a high score/),
  ).toBeVisible();
  act(notifyCoopScoreSaved);
  expect(
    await screen.findByRole("row", { name: "1 North · Bay 73" }),
  ).toBeVisible();
  act(notifyCoopScoreSaved);
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByText("73")).toBeVisible();
  fireEvent.click(retry);
  expect(await screen.findByText("90")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.getByText(/San Francisco.*2 players/)).toBeVisible();
});
