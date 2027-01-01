import { login } from "../../Globals";
import { captureRunIdentity } from "../../helpers/RunIdentity";
import { SCENARIOS } from "../../data/Scenarios";
import * as React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import VictoryDialog, { Props } from "./VictoryDialog";
import { VictoryType } from "../../Types";

jest.mock("../../Globals", () => ({
  ...jest.requireActual("../../Globals"),
  login: jest.fn(async () => true),
}));

const mockFetchGlobalRank = jest.fn();
jest.mock("./ResultLeaderboard", () => ({
  __esModule: true,
  default: (props: {
    scenarioId: number;
    difficulty: string;
    currentScore: number;
    displayName?: string;
  }) => (
    <section aria-label="Result leaderboard">
      {props.scenarioId} · {props.difficulty} · {props.displayName} ·{" "}
      {props.currentScore}
    </section>
  ),
}));
jest.mock("../../reducers/User", () => ({
  fetchGlobalRank: (...args: unknown[]) => mockFetchGlobalRank(...args),
}));

const mockShareText = jest.fn();
jest.mock("../../helpers/Share", () => ({
  buildScoreShareContent: () => ({
    title: "score",
    text: "I scored 812 ...",
    url: "https://electrifygame.com",
  }),
  canShare: () => true,
  shareText: (...args: unknown[]) => mockShareText(...args),
}));

function aVictory(overrides: Partial<VictoryType> = {}): VictoryType {
  return {
    scenarioId: 101,
    scenarioName: "Deregulation",
    difficulty: "CEO",
    score: 812,
    scoreVersion: 3,
    breakdown: { supply: 800, emissions: 30, blackouts: -18 },
    ranked: true,
    outcome: "completed",
    ...overrides,
  };
}

function renderDialog(overrides: Partial<Props> = {}) {
  const props: Props = {
    victory: aVictory(),
    loggedIn: true,
    onClose: () => undefined,
    onQuit: () => undefined,
    onRetry: () => undefined,
    onShared: () => undefined,
    ...overrides,
  };
  render(<VictoryDialog {...props} />);
}

beforeEach(() => {
  jest.clearAllMocks();
  // A rank that never resolves, so the synchronous half of the dialog can be asserted on its own
  mockFetchGlobalRank.mockReturnValue(new Promise(() => undefined));
  mockShareText.mockResolvedValue("share");
});

describe("VictoryDialog", () => {
  it.each([
    [108, 3],
    [111, 2],
    [115, 2],
  ])(
    "keeps historical scenario %i scores visible without current standings",
    (scenarioId, scoreVersion) => {
      renderDialog({ victory: aVictory({ scenarioId, scoreVersion }) });
      expect(screen.getByLabelText("Final score 812 points")).toBeVisible();
      expect(
        screen.queryByRole("region", { name: "Result leaderboard" }),
      ).toBeNull();
      expect(screen.queryByText(/personal best/i)).toBeNull();
    },
  );

  it("shows guests a current v4 board", () => {
    renderDialog({
      loggedIn: false,
      victory: aVictory({ scenarioId: 108, scoreVersion: 4, ranked: false }),
    });
    expect(
      screen.getByRole("region", { name: "Result leaderboard" }),
    ).toHaveTextContent("108 · CEO");
  });
  it("shows the completed campaign's leaderboard and personal best", () => {
    renderDialog({
      victory: aVictory({
        scenarioId: 117,
        scoreVersion: 4,
        scenarioName: "Legacy campaign",
      }),
    });
    expect(
      screen.getByRole("region", { name: "Result leaderboard" }),
    ).toHaveTextContent("117 · CEO");
    expect(screen.getByText("New personal best")).toBeVisible();
  });

  it("does not rank historical unranked campaign results", () => {
    renderDialog({ victory: aVictory({ scenarioId: 125, ranked: false }) });
    expect(
      screen.queryByRole("region", { name: "Result leaderboard" }),
    ).not.toBeInTheDocument();
  });

  it("makes a campaign restart explicit and keeps it outside the leaderboard", async () => {
    const onRetry = jest.fn();
    const victory = aVictory({
      scenarioId: 122,
      scenarioName: "The Price of Power",
      outcome: "bankrupt",
    });
    renderDialog({ victory, onRetry });
    expect(
      screen.getByText("Restarting begins a new campaign in 1882."),
    ).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Result leaderboard" }),
    ).not.toBeInTheDocument();
    expect(mockFetchGlobalRank).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Restart campaign" }),
    );
    expect(onRetry).toHaveBeenCalledWith(victory);
  });
  it.each([
    ["completed", true],
    ["bankrupt", false],
    ["fired", false],
    [undefined, false],
  ] as const)(
    "only offers result sharing after a win (%s)",
    (outcome, shareExpected) => {
      renderDialog({ victory: aVictory({ outcome }) });
      const share = screen.queryByRole("button", {
        name: /Share result|Challenge a friend/,
      });
      expect(share !== null).toBe(shareExpected);
    },
  );

  it.each([false, true])(
    "passes mailing-list choice %s from the result invitation",
    async (mailingList) => {
      const onLogin = login as jest.Mock;
      renderDialog({ loggedIn: false });
      const checkbox = screen.getByRole("checkbox", {
        name: "Join the Electrify mailing list",
      });
      expect(checkbox).not.toBeChecked();
      if (mailingList) await userEvent.click(checkbox);
      await userEvent.click(
        screen.getByRole("button", { name: "Sign in with Google" }),
      );
      expect(onLogin).toHaveBeenCalledWith({ provider: "google", mailingList });
    },
  );

  it("shows the played scenario and difficulty's board to guests after completion", () => {
    renderDialog({ loggedIn: false, victory: aVictory({ ranked: false }) });
    expect(
      screen.getByRole("region", { name: "Result leaderboard" }),
    ).toHaveTextContent("101 · CEO");
  });

  it.each([
    { outcome: "fired" as const },
    { outcome: "bankrupt" as const },
    { modded: true },
    { scenarioId: 999 },
    { scoreVersion: 1 },
    { scoreVersion: undefined },
  ])("does not offer a competitive board for %j", (overrides) => {
    renderDialog({ victory: aVictory(overrides) });
    expect(
      screen.queryByRole("region", { name: "Result leaderboard" }),
    ).toBeNull();
  });
  it("says a modded run is unranked instead of showing standings", () => {
    renderDialog({ victory: aVictory({ ranked: false, modded: true }) });
    expect(
      screen.getByText("Modded run · not ranked and no achievements."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/personal best/i)).toBeNull();
  });

  it("renders nothing until a run has ended", () => {
    renderDialog({ victory: null });
    expect(screen.queryByText(/final score/)).not.toBeInTheDocument();
  });

  /**
   * The whole point of moving this out of the reducer: the score the player earned is on screen
   * immediately, and the parts that come over the network fill themselves in afterwards. A
   * Firestore hiccup must never cost someone their score screen.
   */
  it("shows the breakdown before any of the async data lands", () => {
    renderDialog();
    expect(screen.getByLabelText("Final score 812 points")).toBeInTheDocument();
    const terms = screen.getAllByRole("term");
    const values = screen.getAllByRole("definition");
    [
      ["electricity supplied", "+800"],
      ["emissions", "+30"],
      ["blackouts", "-18"],
    ].forEach(([category, points], index) => {
      expect(terms[index]).toHaveTextContent(category);
      expect(values[index]).toHaveTextContent(points);
    });
  });

  it("summarizes mission results", () => {
    renderDialog({
      victory: aVictory({
        debrief: {
          startingFleet: [
            { fuel: "Coal", watts: 300000000 },
            { fuel: "Natural Gas", watts: 200000000 },
          ],
          finalFleet: [
            { fuel: "Sun", watts: 400000000 },
            { fuel: "Natural Gas", watts: 200000000 },
          ],
          startingCash: 330000000,
          finalCash: 510000000,
          finalCustomers: 1200000,
          reliability: 0.998,
          unservedWh: 1000000000,
          kgco2e: 2000000000,
          scenarioMetrics: [
            { label: "final net worth", value: "$700M", concept: "money" },
            { label: "Net income", value: "-$255k", concept: "money" },
            { label: "Demand served", value: "99.8%", concept: "goal" },
            {
              label: "Demand not met during Winter Storm Uri",
              value: "12GWh",
              concept: "blackout",
            },
          ],
          highlights: [
            {
              kind: "CONSTRUCTION",
              label: "Jan 2028",
              message: "Construction complete: Solar",
            },
          ],
        },
      }),
    });

    expect(
      screen.getByRole("region", { name: "Mission results" }),
    ).toBeVisible();
    const metrics = screen.getByRole("region", { name: "Mission results" });
    expect(within(metrics).getAllByRole("strong")).toHaveLength(4);
    expect(screen.queryByText("99.8%")).not.toBeInTheDocument();
    expect(screen.queryByText("$510M")).not.toBeInTheDocument();
    expect(screen.queryByText("Net income")).not.toBeInTheDocument();
    expect(screen.queryByText("Demand served")).not.toBeInTheDocument();
    expect(screen.getByText("customers")).toBeVisible();
    expect(within(metrics).getByText("emissions")).toBeVisible();
    expect(screen.getByText("$700M")).toBeVisible();
    expect(screen.getByLabelText("Money")).toBeVisible();
    expect(screen.queryByText("$330M")).not.toBeInTheDocument();
    expect(
      screen.getByText("Demand not met during Winter Storm Uri"),
    ).toBeInTheDocument();
    expect(screen.getByText("12GWh")).toBeInTheDocument();
    expect(screen.queryByText("Construction complete: Solar")).toBeNull();
  });

  it.each([undefined, 640, 900])(
    "keeps the personal-best line free of global rank (previous best: %s)",
    (previousBest) => {
      mockFetchGlobalRank.mockResolvedValue(1);
      renderDialog({ victory: aVictory({ previousBest }) });
      expect(
        screen.getByText(
          previousBest === 900 ? "Personal best 900" : "New personal best",
          { exact: true },
        ),
      ).toBeVisible();
      expect(screen.queryByText(/across all levels|globally|#1/)).toBeNull();
      expect(mockFetchGlobalRank).not.toHaveBeenCalled();
    },
  );

  // previousBest is read when the run ends, before the score write, so it is the run before this
  // one rather than the one just finished
  it("celebrates a personal best against the previous one", () => {
    renderDialog({ victory: aVictory({ previousBest: 640 }) });
    expect(screen.getByText(/New personal best/)).toBeInTheDocument();
  });

  it("reports the best that still stands when the run didn't beat it", () => {
    renderDialog({ victory: aVictory({ score: 500, previousBest: 640 }) });
    expect(screen.getByText(/Personal best 640/)).toBeInTheDocument();
    expect(screen.queryByText(/New personal best/)).not.toBeInTheDocument();
  });

  // Nothing is known about a logged-out player's history, so claiming anything about it would be
  // a guess - the prompt to log in is what belongs there instead
  it("offers a login rather than a personal best when logged out", () => {
    renderDialog({ loggedIn: false });
    expect(screen.queryByText(/personal best/)).not.toBeInTheDocument();
    expect(screen.getByText(/join the leaderboard/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign in with Google" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Sign in with Apple" }),
    ).toBeVisible();
  });

  // Custom games share a scenario id, so their scores are not comparable on the board.
  it("leaves out the rank and the best for an unranked run", () => {
    renderDialog({ victory: aVictory({ ranked: false }) });
    expect(mockFetchGlobalRank).not.toHaveBeenCalled();
    expect(screen.queryByText(/personal best/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Final score 810 points")).toBeInTheDocument();
  });

  it("keeps the ways out of a finished run", async () => {
    const onClose = jest.fn();
    const onQuit = jest.fn();
    const onRetry = jest.fn();
    const victory = aVictory();
    renderDialog({ victory, onClose, onQuit, onRetry });

    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "New game" })).toHaveClass(
      "MuiButton-contained",
    );
    await userEvent.click(screen.getByText("Keep playing"));
    expect(onClose).toHaveBeenCalled();
    await userEvent.click(screen.getByText("New game"));
    expect(onQuit).toHaveBeenCalled();
    const playAgain = screen.getByRole("button", { name: "Play again" });
    expect(playAgain).toHaveClass("MuiButton-outlined");
    await userEvent.click(playAgain);
    expect(onRetry).toHaveBeenCalledWith(victory);
  });

  it("shows terminal scores without letting either run resume", async () => {
    for (const [outcome, title] of [
      ["bankrupt", "Bankrupt!"],
      ["fired", "Fired!"],
    ] as const) {
      const onClose = jest.fn();
      const onRetry = jest.fn();
      const victory = aVictory({ outcome });
      renderDialog({ victory, onClose, onRetry });

      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.queryByText("How you scored")).not.toBeInTheDocument();
      expect(
        screen.getByLabelText("Final score 812 points"),
      ).toBeInTheDocument();
      expect(screen.queryByText("Keep playing")).not.toBeInTheDocument();
      expect(mockFetchGlobalRank).not.toHaveBeenCalled();
      expect(screen.queryByText(/New personal best/)).not.toBeInTheDocument();
      expect(
        screen.getByText("Complete the mission to join the leaderboard."),
      ).toBeInTheDocument();
      const retry = screen.getByRole("button", { name: "Try again" });
      expect(retry).toHaveClass("MuiButton-contained");
      expect(screen.getByRole("button", { name: "New game" })).toHaveClass(
        "MuiButton-text",
      );
      await userEvent.click(retry);
      expect(onRetry).toHaveBeenCalledWith(victory);
      await userEvent.keyboard("{Escape}");
      expect(onClose).not.toHaveBeenCalled();
      cleanup();
    }
  });

  // The stylesheet picks gold or red result lighting from this attribute.
  it.each([
    ["completed", "Mission complete", "won"],
    ["bankrupt", "Bankrupt!", "lost"],
    ["fired", "Fired!", "lost"],
  ] as const)(
    "marks a %s result for its lighting",
    (outcome, title, marker) => {
      renderDialog({ victory: aVictory({ outcome }) });
      expect(screen.getByRole("heading", { name: title })).toHaveAttribute(
        "data-outcome",
        marker,
      );
    },
  );

  it("leaves the challenge preview on the standard dialog finish", async () => {
    const scenario = SCENARIOS.find((s) => s.id === 101)!;
    renderDialog({
      victory: aVictory({
        ranked: false,
        runIdentity: captureRunIdentity(scenario, 42, "CEO"),
      }),
      loggedIn: false,
    });
    expect(
      screen.getByRole("heading", { name: "Mission complete" }),
    ).toHaveAttribute("data-outcome", "won");
    await userEvent.click(
      screen.getByRole("button", { name: "Challenge a friend" }),
    );
    expect(
      screen.getByRole("heading", { name: "Challenge a friend" }),
    ).not.toHaveAttribute("data-outcome");
  });

  it("uses the scenario's own ending when it has one", () => {
    renderDialog({
      victory: aVictory({
        endTitle: "The lights stayed on",
        endMessage: "Your city never noticed.",
      }),
    });
    expect(screen.getByText("The lights stayed on")).toBeInTheDocument();
    expect(screen.getByText("Your city never noticed.")).toBeInTheDocument();
    // The compact breakdown remains: the override replaces the flavour text, not the score.
    expect(screen.getAllByRole("term")[0]).toHaveTextContent(
      "electricity supplied",
    );
    expect(screen.getAllByRole("definition")[0]).toHaveTextContent("+800");
  });
});

it("previews a guest challenge, preserves native cancellation and announces successful copy", async () => {
  const scenario = SCENARIOS.find((s) => s.id === 101)!;
  const onShared = jest.fn();
  renderDialog({
    victory: aVictory({
      ranked: false,
      runIdentity: captureRunIdentity(scenario, 42, "CEO"),
    }),
    loggedIn: false,
    onShared,
  });
  const result = screen.getByRole("dialog", { name: "Mission complete" });
  const trigger = within(result).getByRole("button", {
    name: "Challenge a friend",
  });
  await userEvent.click(trigger);
  const preview = screen.getByRole("dialog", { name: "Challenge a friend" });
  expect(preview).toBe(result);
  expect(preview).toHaveAccessibleDescription(/Can you beat it/);
  expect(
    within(preview).queryByRole("button", { name: "Keep playing" }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Share" })).toHaveFocus();
  expect(mockShareText).not.toHaveBeenCalled();
  mockShareText.mockResolvedValueOnce("cancelled");
  await userEvent.click(screen.getByRole("button", { name: "Share" }));
  expect(preview).toBeInTheDocument();
  expect(onShared).not.toHaveBeenCalled();
  mockShareText.mockResolvedValueOnce("clipboard");
  await userEvent.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(() =>
    expect(onShared).toHaveBeenCalledWith(expect.anything(), "clipboard"),
  );
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAccessibleDescription(/Copied!/);
  expect(
    within(result).getByText("Copied! Paste it wherever you like."),
  ).toBeVisible();
});

it("keeps pending and failed shares inside the same result and lets Back return to it", async () => {
  const onShared = jest.fn();
  const onClose = jest.fn();
  renderDialog({ onShared, onClose });
  const result = screen.getByRole("dialog", { name: "Mission complete" });
  const trigger = within(result).getByRole("button", { name: "Share result" });
  await userEvent.click(trigger);
  let finish!: (method: "unavailable") => void;
  mockShareText.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const submit = within(result).getByRole("button", { name: "Share" });
  fireEvent.click(submit);
  fireEvent.click(submit);
  await userEvent.keyboard("{Escape}");
  expect(result).toHaveAccessibleName("Share result");
  expect(submit).toBeDisabled();
  expect(mockShareText).toHaveBeenCalledTimes(1);
  finish("unavailable");
  expect(await within(result).findByRole("alert")).toHaveTextContent(
    "Couldn't share",
  );
  expect(submit).toHaveFocus();

  await userEvent.keyboard("{Escape}");
  expect(result).toHaveAccessibleName("Mission complete");
  expect(trigger).toHaveFocus();
  expect(onShared).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("passes the completed run and current player's name to the leaderboard", () => {
  renderDialog({ displayName: "Daniel McEntee", uid: "me" });
  expect(
    screen.getByRole("region", { name: "Result leaderboard" }),
  ).toHaveTextContent("Daniel McEntee · 812");
});
