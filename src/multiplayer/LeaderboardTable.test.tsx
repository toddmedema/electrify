import { act, fireEvent, render, screen } from "@testing-library/react";
import CoopLeaderboard from "./LeaderboardTable";
import { notifyCoopScoreSaved } from "./Leaderboard";
import { coopControls } from "./Registry";

jest.mock("./Registry", () => ({ coopControls: jest.fn() }));

test("setup refreshes its board if a team score finishes saving after the result closes", async () => {
  const readScores = jest
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ score: 73, companies: ["North", "Bay"] }]);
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
      board={{ locationId: "SF", difficulty: "Manager", playerCount: 2 }}
      locationName="San Francisco"
      local={false}
    />,
  );
  expect(await screen.findByText(/set the first high score/)).toBeVisible();
  act(notifyCoopScoreSaved);
  expect(
    await screen.findByRole("row", { name: "1 North · Bay 73" }),
  ).toBeVisible();
  readScores
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce([{ score: 92, companies: ["North", "Bay"] }]);
  act(notifyCoopScoreSaved);
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("row", { name: "1 North · Bay 73" })).toBeVisible();
  fireEvent.click(retry);
  expect(
    await screen.findByRole("row", { name: "1 North · Bay 92" }),
  ).toBeVisible();
  expect(screen.queryByText(/Couldn’t load/)).toBeNull();
});
