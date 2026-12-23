import { DIFFICULTY_IDS } from "../Constants";
import {
  EXPANSION_BALANCE_CASES,
  expansionBalanceActions,
} from "./UtilityExpansionBalanceFixtures";
import { expectNoViolations } from "./SimulationTestHelpers";
import {
  createGame,
  runSimulation,
  type ScheduledSimActionType,
} from "./Simulator";
import { regionalConnectionQuotes } from "../helpers/RegionalConnections";
import { regionalMapViews } from "../helpers/RegionalMap";

jest.setTimeout(180000);

it.each(DIFFICULTY_IDS)(
  "supports developing new wind land alongside a prepared acquisition at %s",
  (difficulty) => {
    const fixture = EXPANSION_BALANCE_CASES.find(
      ({ id }) => id === "valley-electric-firm-loan",
    )!;
    const opening = createGame({ scenarioId: 116, seed: 12345, difficulty });
    const prepared = expansionBalanceActions(fixture, 12345);
    const routed = new Set(
      prepared.flatMap((action) =>
        action.type === "tile" ? [action.tileId] : [],
      ),
    );
    // Rivers carry connections but take no plant, so develop dry land off the route.
    const dry = new Set(
      regionalMapViews(opening).flatMap(({ tile }) =>
        ["river", "lake", "ocean"].includes(tile.terrain) ? [] : [tile.id],
      ),
    );
    const [site] = [...regionalConnectionQuotes(opening).values()]
      .filter(({ tileId }) => dry.has(tileId) && !routed.has(tileId))
      .sort((a, b) => a.price - b.price);
    // Connect first, so the opening plant isn't sited on this land the same month.
    const actions: ScheduledSimActionType[] = [
      { month: 0, type: "tile", tileId: site.tileId },
      ...prepared,
      {
        month: 48,
        type: "build",
        build: {
          name: "Wind",
          peakW: 100e6,
          financed: true,
          tileId: site.tileId,
        },
      },
    ];
    actions.sort((left, right) => left.month - right.month);
    const result = runSimulation({
      scenarioId: 116,
      seed: 12345,
      difficulty,
      scheduledActions: actions,
    });
    expectNoViolations(result);
    expect(result.outcome).toBe("completed");
    expect(result.months).toHaveLength(240);
    expect(result.builds).toHaveLength(
      actions.filter((action) => action.type === "build").length,
    );
    // Valley Electric and the two towns.
    expect(result.finalUtilityExpansion!.acquisitions).toHaveLength(3);
    const wind = result.finalFacilities.find(
      (facility) => facility.tileId === site.tileId,
    );
    expect(wind).toMatchObject({
      fuel: "Wind",
      peakW: 100e6,
      yearsToBuildLeft: 0,
    });
    expect(wind!.lifetimeWh).toBeGreaterThan(0);
    expect(
      result.finalTransmissionLines.map((line) => line.corridorId),
    ).toEqual(["vt-champlain-regional"]);
  },
);
