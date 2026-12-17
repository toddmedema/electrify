import { fireEvent, render, screen, within } from "@testing-library/react";
import { CUSTOM_SCENARIO_ID, SCENARIOS } from "../../data/Scenarios";
import { GameType } from "../../Types";
import NewGame, { Props } from "./NewGame";
import { isLegacyCampaignScenario } from "../../data/LegacyCampaign";

function props(overrides: Partial<Props> = {}): Props {
  return {
    game: {} as GameType,
    onBack: jest.fn(),
    onCustomGame: jest.fn(),
    onCampaign: jest.fn(),
    onDetails: jest.fn(),
    ...overrides,
  };
}

function recordPlayed(...scenarioIds: number[]) {
  localStorage.setItem(
    "plays",
    JSON.stringify({
      plays: scenarioIds.map((scenarioId) => ({
        scenarioId,
        timesPlayed: 1,
        date: "2026-08-27",
      })),
    }),
  );
}

function challengeRows(): HTMLElement[] {
  return within(screen.getByTestId("challenge-list")).getAllByTestId(
    /^mission-row-/,
  );
}

describe("NewGame", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("opens the campaign between the menu and the challenges, without listing its generations as challenges", () => {
    const onCampaign = jest.fn();
    render(<NewGame {...props({ onCampaign })} />);

    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Campaign", "Challenges", "Custom game"]);
    fireEvent.click(
      screen.getByRole("button", { name: "View legacy campaign" }),
    );
    expect(onCampaign).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));
    expect(
      challengeRows().every(
        (row) =>
          !isLegacyCampaignScenario(
            Number(row.dataset.testid!.replace("mission-row-", "")),
          ),
      ),
    ).toBe(true);
  });

  it("keeps the single-player campaign out of a co-op lobby", () => {
    render(
      <NewGame
        {...props({
          coop: { role: "host", players: [] } as unknown as Props["coop"],
        })}
      />,
    );
    expect(
      screen.queryByTestId("legacy-campaign-entry"),
    ).not.toBeInTheDocument();
  });

  it("enters a co-op challenge row rather than its sort or filter buttons", () => {
    document.documentElement.setAttribute("data-controller-input", "");
    try {
      render(
        <NewGame
          {...props({
            coop: { role: "host", players: [] } as unknown as Props["coop"],
          })}
        />,
      );
      expect(within(challengeRows()[0]).getByRole("button")).toHaveFocus();
    } finally {
      document.documentElement.removeAttribute("data-controller-input");
    }
  });
  it("starts with three varied challenge recommendations", () => {
    render(<NewGame {...props()} />);

    expect(challengeRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Deep Freeze"),
      expect.stringContaining("Data Center Boom"),
      expect.stringContaining("Carbon Fee"),
    ]);
    expect(screen.getByTestId("mission-row-107")).toHaveTextContent(
      "Austin, TX · 2017–2023",
    );
    expect(screen.getByTestId("mission-row-106")).toHaveTextContent(
      "Manassas, VA · 2020–2035",
    );
    expect(
      screen.getByRole("button", { name: "Top 3 unplayed" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Deep Freeze themes")).toBeNull();
    expect(
      screen.getByTestId(`mission-row-${CUSTOM_SCENARIO_ID}`),
    ).toHaveTextContent("Custom Game");
  });

  it("offers community scenarios when supported, including for a co-op host", () => {
    const onCommunityScenarios = jest.fn();
    const { unmount } = render(<NewGame {...props()} />);
    expect(screen.queryByTestId("community-scenarios")).toBeNull();
    unmount();
    const view = render(<NewGame {...props({ onCommunityScenarios })} />);
    fireEvent.click(screen.getByLabelText("Open community scenarios"));
    expect(onCommunityScenarios).toHaveBeenCalledTimes(1);
    view.unmount();
    const utils = render(
      <NewGame
        {...props({
          onCommunityScenarios,
          coop: { role: "host", players: [] } as unknown as Props["coop"],
        })}
      />,
    );
    fireEvent.click(screen.getByLabelText("Open community scenarios"));
    expect(onCommunityScenarios).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));
    expect(screen.queryByTestId("mission-row-116")).toBeNull();
    expect(screen.getByTestId("mission-row-107")).toBeInTheDocument();
    utils.unmount();
    render(
      <NewGame
        {...props({
          onCommunityScenarios,
          coop: { role: "guest", players: [] } as unknown as Props["coop"],
        })}
      />,
    );
    expect(screen.queryByTestId("community-scenarios")).toBeNull();
  });

  it("shows all challenges by latest timeframe", () => {
    render(<NewGame {...props()} />);

    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));
    const scenariosNewestFirst = SCENARIOS.filter(
      (scenario) =>
        !scenario.tutorialSteps && !isLegacyCampaignScenario(scenario.id),
    ).sort(
      (a, b) =>
        b.startingYear - a.startingYear ||
        b.startingYear +
          Math.ceil(b.durationMonths / 12) -
          1 -
          (a.startingYear + Math.ceil(a.durationMonths / 12) - 1),
    );
    const rows = challengeRows();
    expect(rows).toHaveLength(scenariosNewestFirst.length);
    scenariosNewestFirst.forEach((scenario, index) =>
      expect(rows[index]).toHaveTextContent(scenario.name),
    );
    expect(screen.getByLabelText("Deep Freeze themes")).toHaveTextContent(
      "Extreme weather",
    );
  });

  it("describes each challenge with the one sentence its details screen shows", () => {
    render(<NewGame {...props()} />);

    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));
    SCENARIOS.filter((scenario) => !scenario.tutorialSteps).forEach(
      (scenario) => {
        expect([
          scenario.name,
          screen.getByTestId(`mission-row-${scenario.id}`).textContent,
        ]).toEqual([scenario.name, expect.stringContaining(scenario.summary!)]);
      },
    );
  });

  it("filters the full challenge catalog by player-facing themes", () => {
    render(<NewGame {...props()} />);

    fireEvent.click(screen.getByRole("button", { name: "Extreme weather" }));
    expect(challengeRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Heatwave + Drought"),
      expect.stringContaining("Wildfire Emergency"),
      expect.stringContaining("Delhi Summer"),
      expect.stringContaining("Deep Freeze"),
      expect.stringContaining("The River Runs Dry"),
      expect.stringContaining("Hurricane Season"),
    ]);
    expect(screen.queryByLabelText("Deep Freeze themes")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Energy transition" }));
    expect(screen.getByTestId("mission-row-105")).toHaveTextContent("Paradise");
    expect(screen.queryByTestId("mission-row-104")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Top 3 unplayed" }));
    expect(challengeRows()).toHaveLength(3);
    expect(screen.queryByLabelText("Deep Freeze themes")).toBeNull();
  });

  it("sorts challenges by play history, timeframe, and duration", () => {
    const wildfire = SCENARIOS.find(
      (scenario) => scenario.name === "Wildfire Emergency",
    )!;
    recordPlayed(wildfire.id);
    render(<NewGame {...props()} />);

    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));
    fireEvent.click(screen.getByRole("button", { name: "Newest first" }));
    expect(screen.getByRole("menu", { name: "Sort challenges" })).toBeVisible();

    fireEvent.click(screen.getByRole("menuitem", { name: "Unplayed first" }));
    expect(challengeRows().at(-1)).toHaveTextContent("Wildfire Emergency");

    fireEvent.click(screen.getByRole("button", { name: "Unplayed first" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Newest first" }));
    expect(challengeRows()[0]).toHaveTextContent("Sudden Nuclear Shutdown");

    fireEvent.click(screen.getByRole("button", { name: "Newest first" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Shortest first" }));
    const shortestDuration = Math.min(
      ...SCENARIOS.filter(
        (scenario) =>
          !scenario.tutorialSteps && !isLegacyCampaignScenario(scenario.id),
      ).map((scenario) => scenario.durationMonths),
    );
    const firstScenarioId = Number(
      challengeRows()[0].dataset.testid!.replace("mission-row-", ""),
    );
    expect(
      SCENARIOS.find((scenario) => scenario.id === firstScenarioId),
    ).toMatchObject({ durationMonths: shortestDuration });

    fireEvent.click(screen.getByRole("button", { name: "Shortest first" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Oldest first" }));
    expect(challengeRows()[0]).toHaveTextContent("The End of an Era");
  });

  it("moves completed recommendations behind unplayed challenges", () => {
    recordPlayed(107);
    render(<NewGame {...props()} />);

    expect(challengeRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Data Center Boom"),
      expect.stringContaining("Carbon Fee"),
      expect.stringContaining("Sudden Nuclear Shutdown"),
    ]);
    expect(screen.queryByText(/most-played challenges/i)).toBeNull();
  });

  it("fills fewer than three unplayed recommendations with the most-played challenge", () => {
    const challenges = SCENARIOS.filter((scenario) => !scenario.tutorialSteps);
    const unplayedNames = new Set(["Deep Freeze", "Data Center Boom"]);
    const playedIds = challenges
      .filter((scenario) => !unplayedNames.has(scenario.name))
      .map((scenario) => scenario.id);
    const paradiseId = challenges.find(
      (scenario) => scenario.name === "Paradise",
    )!.id;
    recordPlayed(...playedIds, paradiseId, paradiseId, paradiseId);

    render(<NewGame {...props()} />);

    expect(challengeRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Deep Freeze"),
      expect.stringContaining("Data Center Boom"),
      expect.stringContaining("Paradise"),
    ]);
    expect(screen.getByText(/most-played challenges/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));
    expect(screen.queryByText(/most-played challenges/i)).toBeNull();
  });

  it("recommends the most-played challenges after every challenge has been played", () => {
    const challenges = SCENARIOS.filter((scenario) => !scenario.tutorialSteps);
    const dataCenterId = challenges.find(
      (scenario) => scenario.name === "Data Center Boom",
    )!.id;
    const deepFreezeId = challenges.find(
      (scenario) => scenario.name === "Deep Freeze",
    )!.id;
    recordPlayed(
      ...challenges.map((scenario) => scenario.id),
      dataCenterId,
      dataCenterId,
      deepFreezeId,
    );

    render(<NewGame {...props()} />);

    expect(challengeRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Data Center Boom"),
      expect.stringContaining("Deep Freeze"),
      expect.stringContaining("Carbon Fee"),
    ]);
    expect(screen.getByText(/most-played challenges/i)).toBeVisible();
  });

  it("marks a played challenge with a solid contrast-colour check", () => {
    recordPlayed(107);
    render(<NewGame {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "All challenges" }));

    const badge = screen.getByTestId("mission-complete-107");
    // eslint-disable-next-line testing-library/no-node-access -- Verify the badge's paint order and colours.
    const [backing, disc] = badge.querySelectorAll("circle, path");
    expect(backing).toHaveAttribute("fill", "var(--interactive-contrast)");
    expect(disc).not.toHaveAttribute("fill");
    expect(disc).toHaveAttribute("d");
  });

  it("opens challenge and custom details from the catalog rows", () => {
    const onDetails = jest.fn();
    const onCustomGame = jest.fn();
    render(<NewGame {...props({ onDetails, onCustomGame })} />);

    fireEvent.click(
      within(screen.getByTestId("mission-row-107")).getByRole("button"),
    );
    expect(onDetails).toHaveBeenCalledWith({ scenarioId: 107 });

    fireEvent.click(
      within(screen.getByTestId(`mission-row-${CUSTOM_SCENARIO_ID}`)).getByRole(
        "button",
      ),
    );
    expect(onCustomGame).toHaveBeenCalled();
  });
});
