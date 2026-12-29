import { DIFFICULTY_IDS } from "../Constants";
import type {
  DifficultyType,
  StoryActionTargetType,
  StoryAttributeValueType,
} from "../Types";
import { buildLeadTimeHint } from "../helpers/BuildLeadTime";
import type { RuleEvent, RuleNumber } from "./ScenarioRules";
import type { OfficialScenarioRuleDefinition } from "./OfficialScenarioRules";

export interface HurricaneBalanceType {
  severity: string;
  targetCapacityShare: number;
  outputMultiplier: number;
  durationMonths: number;
  oilMultiplier: number;
}

export const HURRICANE_BALANCE: Record<DifficultyType, HurricaneBalanceType> = {
  Intern: {
    severity: "Limited",
    targetCapacityShare: 0.15,
    outputMultiplier: 0.8,
    durationMonths: 2,
    oilMultiplier: 1.15,
  },
  Employee: {
    severity: "Moderate",
    targetCapacityShare: 0.2,
    outputMultiplier: 0.7,
    durationMonths: 3,
    oilMultiplier: 1.25,
  },
  Manager: {
    severity: "Major",
    targetCapacityShare: 0.3,
    outputMultiplier: 0.6,
    durationMonths: 4,
    oilMultiplier: 1.4,
  },
  VP: {
    severity: "Severe",
    targetCapacityShare: 0.4,
    outputMultiplier: 0.5,
    durationMonths: 5,
    oilMultiplier: 1.5,
  },
  CEO: {
    severity: "Extreme",
    targetCapacityShare: 0.6,
    outputMultiplier: 0.1,
    durationMonths: 6,
    oilMultiplier: 1.6,
  },
};

export interface EndOfEraBalanceType {
  oldCoalOutput: number;
  coalOM: number;
  complianceCoalOutput: number;
}

export const END_OF_ERA_BALANCE: Record<DifficultyType, EndOfEraBalanceType> = {
  Intern: { oldCoalOutput: 0.9, coalOM: 1.1, complianceCoalOutput: 1 },
  Employee: {
    oldCoalOutput: 0.875,
    coalOM: 1.15,
    complianceCoalOutput: 0.9,
  },
  Manager: {
    oldCoalOutput: 0.85,
    coalOM: 1.2,
    complianceCoalOutput: 0.75,
  },
  VP: { oldCoalOutput: 0.825, coalOM: 1.25, complianceCoalOutput: 0.5 },
  CEO: { oldCoalOutput: 0.8, coalOM: 1.3, complianceCoalOutput: 0.001 },
};

const FLEET_TARGET: StoryActionTargetType = {
  card: "FACILITIES",
  view: "FLEET",
};
const GENERATOR_TARGET: StoryActionTargetType = {
  card: "FACILITIES",
  view: "BUILD_GENERATORS",
};
const SUPPLY_DEMAND_TARGET: StoryActionTargetType = {
  card: "INSIGHTS",
  layer: "SUPPLY_DEMAND",
};

const byDifficulty = <T>(
  values: Record<DifficultyType, T>,
  read: (value: T, difficulty: DifficultyType) => number,
): RuleNumber => ({
  byDifficulty: Object.fromEntries(
    Object.entries(values).map(([difficulty, value]) => [
      difficulty,
      read(value, difficulty as DifficultyType),
    ]),
  ) as Record<DifficultyType, number>,
});
const copyByDifficulty = <T>(
  values: Record<DifficultyType, T>,
  read: (value: T, difficulty: DifficultyType) => string,
): Record<DifficultyType, string> =>
  Object.fromEntries(
    Object.entries(values).map(([difficulty, value]) => [
      difficulty,
      read(value, difficulty as DifficultyType),
    ]),
  ) as Record<DifficultyType, string>;
const attributesByDifficulty = <T>(
  values: Record<DifficultyType, T>,
  read: (value: T) => Record<string, StoryAttributeValueType>,
): Record<DifficultyType, Record<string, StoryAttributeValueType>> =>
  Object.fromEntries(
    Object.entries(values).map(([difficulty, value]) => [
      difficulty,
      read(value),
    ]),
  ) as Record<DifficultyType, Record<string, StoryAttributeValueType>>;
const percent = (value: number) =>
  `${(value * 100).toFixed(value >= 0.1 ? 0 : 1)}%`;

/** All operating old coal plants are selected at onset, rather than a fixed count of units. */
export const END_OF_ERA_RULES: OfficialScenarioRuleDefinition = {
  scenarioId: 102,
  arcId: "coal-transition",
  definitions: {
    events: [
      {
        id: "aging-warning",
        title: "Aging coal warning",
        message:
          "In two years, coal plants at least 30 years old will face a temporary output limit.",
        startMonth: 49,
        visibility: "forecast",
      },
      {
        id: "aging-derate",
        title: "Aging coal slowdown",
        message:
          "Operating coal plants at least 30 years old temporarily produce less power.",
        startMonth: 73,
        durationMonths: 24,
        preview: "Aging coal plants will produce less power.",
        effects: {
          outputMultipliersBySelector: [
            {
              target: {
                selector: "operatingAtLeastAge",
                fuel: "Coal",
                minAgeYears: 30,
              },
              outputMultiplier: byDifficulty(
                END_OF_ERA_BALANCE,
                (balance) => balance.oldCoalOutput,
              ),
            },
          ],
        },
        report: {
          id: "aging-derate-affected",
          kind: "affectedFacilities",
          eventId: "aging-derate",
        },
      },
      {
        id: "compliance-warning",
        title: "New coal rules announced",
        message: "Coal running costs will rise.",
        startMonth: 131,
        visibility: "forecast",
      },
      {
        id: "aging-restoration",
        title: "Aging slowdown ends",
        message: "Older coal plants return to full output.",
        startMonth: 97,
        preview: "Temporary limits on older coal plants will lift.",
      },
      {
        id: "compliance",
        title: "New coal rules begin",
        message: "Coal running costs rise and output is limited.",
        startMonth: 181,
        durationMonths: 60,
        preview: "Coal plants will cost more to run and produce less power.",
        effects: {
          operatingCostMultipliersByFuel: {
            Coal: byDifficulty(END_OF_ERA_BALANCE, (balance) => balance.coalOM),
          },
          outputMultipliersByFuel: {
            Coal: byDifficulty(
              END_OF_ERA_BALANCE,
              (balance) => balance.complianceCoalOutput,
            ),
          },
        },
      },
      {
        id: "successor-review",
        title: "New-grid check-in",
        message:
          "Review the grid's recorded results for the previous twelve months.",
        startMonth: 217,
        preview: "The move away from coal will be assessed.",
      },
    ],
    objectives: [
      {
        id: "retention",
        label: "Retain the community",
        metric: "customerRetention",
        deadlineMonth: 240,
        minRetainedShare: 0.8,
      },
    ],
  },
  presentation: {
    "aging-warning": {
      nativeReview: "agingWarning",
      hidePreview: true,
      source: {
        kind: "WORLD_EVENT",
        concept: "generator",
        importance: "NOTABLE",
        actionTarget: FLEET_TARGET,
      },
    },
    "aging-derate": {
      nativeReview: "agingDerate",
      previewTitle: "Older coal output falling",
      attributesByDifficulty: Object.fromEntries(
        Object.entries(END_OF_ERA_BALANCE).map(([difficulty, balance]) => [
          difficulty,
          { outputMultiplier: balance.oldCoalOutput },
        ]),
      ) as Record<DifficultyType, { outputMultiplier: number }>,
      source: {
        kind: "WORLD_EVENT",
        concept: "generator",
        importance: "NOTABLE",
        actionTarget: FLEET_TARGET,
      },
    },
    "compliance-warning": {
      hidePreview: true,
      messageByDifficulty: copyByDifficulty(
        END_OF_ERA_BALANCE,
        (balance) =>
          `Coal running costs will rise ${Math.round((balance.coalOM - 1) * 100)}% in January 1995.`,
      ),
      source: {
        kind: "WORLD_EVENT",
        concept: "danger",
        importance: "NOTABLE",
        actionTarget: GENERATOR_TARGET,
      },
    },
    "aging-restoration": {
      previewTitle: "Older coal output recovering",
      source: {
        kind: "WORLD_EVENT",
        concept: "supply",
        importance: "ROUTINE",
        actionTarget: FLEET_TARGET,
      },
    },
    compliance: {
      previewTitle: "Coal rules tightening",
      messageByDifficulty: copyByDifficulty(
        END_OF_ERA_BALANCE,
        ({ coalOM, complianceCoalOutput }) =>
          `Coal running costs rise ${Math.round((coalOM - 1) * 100)}%; output is limited to ${percent(complianceCoalOutput)}.`,
      ),
      attributesByDifficulty: Object.fromEntries(
        Object.entries(END_OF_ERA_BALANCE).map(([difficulty, balance]) => [
          difficulty,
          {
            coalOM: balance.coalOM,
            complianceCoalOutput: balance.complianceCoalOutput,
          },
        ]),
      ) as Record<
        DifficultyType,
        { coalOM: number; complianceCoalOutput: number }
      >,
      source: {
        kind: "WORLD_EVENT",
        concept: "danger",
        importance: "CRITICAL",
        actionTarget: GENERATOR_TARGET,
        turningPointPriority: 100,
      },
    },
    "successor-review": {
      nativeReview: "coalTransitionReview",
      reports: [
        {
          id: "arc-102-successor-review-fuel-mix",
          kind: "fuelMix",
          fromMonth: 205,
          throughMonth: 216,
          fuels: ["Coal"],
          basis: "customerDemand",
        },
        {
          id: "arc-102-successor-review-reliability",
          kind: "reliability",
          fromMonth: 205,
          throughMonth: 216,
          minDemandServedShare: 0.999,
        },
        {
          id: "arc-102-successor-review-profit-loss",
          kind: "profitLoss",
          fromMonth: 205,
          throughMonth: 216,
        },
        {
          id: "arc-102-successor-review-firm-coverage",
          kind: "firmCoverage",
          fromMonth: 205,
          throughMonth: 216,
        },
      ],
      previewTitle: "Transition review ahead",
      source: {
        kind: "WORLD_EVENT",
        concept: "goal",
        importance: "ROUTINE",
        actionTarget: FLEET_TARGET,
        turningPointPriority: 95,
      },
    },
  },
};

const SECOND_HURRICANE_BALANCE: Record<DifficultyType, HurricaneBalanceType> = {
  Intern: {
    severity: "Moderate",
    targetCapacityShare: 0.25,
    outputMultiplier: 0.65,
    durationMonths: 4,
    oilMultiplier: 1.3,
  },
  Employee: {
    severity: "Major",
    targetCapacityShare: 0.35,
    outputMultiplier: 0.55,
    durationMonths: 5,
    oilMultiplier: 1.45,
  },
  Manager: {
    severity: "Severe",
    targetCapacityShare: 0.45,
    outputMultiplier: 0.45,
    durationMonths: 6,
    oilMultiplier: 1.6,
  },
  VP: {
    severity: "Extreme",
    targetCapacityShare: 0.55,
    outputMultiplier: 0.35,
    durationMonths: 7,
    oilMultiplier: 1.75,
  },
  CEO: {
    severity: "Extreme",
    targetCapacityShare: 0.65,
    outputMultiplier: 0.08,
    durationMonths: 8,
    oilMultiplier: 1.9,
  },
};

/** Landfall and repairs share one month draw per season. */
function hurricaneSeason(
  year: 2008 | 2018,
  balances: typeof HURRICANE_BALANCE,
): {
  events: RuleEvent[];
  presentation: OfficialScenarioRuleDefinition["presentation"];
} {
  // Preserve the original season's saved keys and seeded draws.
  const suffix = year === 2008 ? "" : `-${year}`;
  const outlook = `outlook${suffix}`;
  const landfall = `landfall${suffix}`;
  const restoration = `restoration${suffix}`;
  const january = (year - 2000) * 12 + 1;
  const landfallWindow = { from: january + 5, to: january + 10 };
  return {
    events: [
      {
        id: outlook,
        title: `${year} hurricane outlook`,
        message: "A hurricane may cut plant output and raise oil prices.",
        startMonth: january - 36,
        visibility: "forecast",
      },
      {
        id: landfall,
        title: "Hurricane hits",
        message:
          "Storm damage reduces affected generator output and raises oil prices.",
        startMonth: landfallWindow,
        durationMonths: byDifficulty(
          balances,
          (balance) => balance.durationMonths,
        ),
        preview: "Storm damage may reduce plant output and raise oil prices.",
        effects: {
          fuelPriceMultipliers: {
            Oil: byDifficulty(balances, (balance) => balance.oilMultiplier),
          },
          outputMultipliersBySelector: [
            {
              target: {
                selector: "seededOperatingCapacityShare",
                targetCapacityShare: byDifficulty(
                  balances,
                  (balance) => balance.targetCapacityShare,
                ),
              },
              outputMultiplier: byDifficulty(
                balances,
                (balance) => balance.outputMultiplier,
              ),
            },
          ],
        },
        report: {
          id: `${landfall}-affected`,
          kind: "affectedFacilities",
          eventId: landfall,
        },
      },
      {
        id: restoration,
        title: "Storm repairs complete",
        message:
          "Storm repairs finish. Affected generator output and oil prices return to normal.",
        startMonth: landfallWindow,
        preview: "Plant output and oil prices will return to normal.",
        report: {
          id: `${restoration}-affected`,
          kind: "affectedFacilities",
          eventId: landfall,
        },
      },
    ],

    presentation: {
      [outlook]: {
        nativeReview: "hurricaneOutlook",
        hidePreview: true,
        messageByDifficulty: copyByDifficulty(
          balances,
          (balance, difficulty) =>
            year === 2018
              ? `A stronger storm could hit from June to November 2018. It will hit whole plants, even paused ones, covering at least ${Math.round(balance.targetCapacityShare * 100)}% of capacity. They’ll run at up to ${Math.round(balance.outputMultiplier * 100)}% for ${balance.durationMonths} months. Oil prices will rise ${Math.round((balance.oilMultiplier - 1) * 100)}%. Storage is exempt.`
              : `A ${balance.severity.toLowerCase()} hurricane in 2008 may cut plant output for ${balance.durationMonths} months and raise oil prices. ${buildLeadTimeHint(difficulty)}`,
        ),
        source: {
          kind: "WORLD_EVENT",
          concept: "danger",
          importance: "NOTABLE",
          actionTarget: FLEET_TARGET,
        },
      },
      [landfall]: {
        nativeReview: "hurricaneLandfall",
        scheduleRandomKey: "landfall-month",
        scheduleAddress: landfall,
        titleByDifficulty: copyByDifficulty(
          balances,
          (balance) => `${balance.severity} hurricane hits`,
        ),
        previewTitle: "A hurricane may disrupt power",
        attributesByDifficulty: attributesByDifficulty(balances, (balance) => ({
          ...balance,
        })),
        source: {
          ...(year === 2008
            ? { drawKey: "story:104:hurricane-2008:landfall" }
            : {}),
          kind: "WORLD_EVENT",
          concept: "danger",
          importance: "CRITICAL",
          actionTarget: FLEET_TARGET,
          turningPointPriority: 100,
        },
      },
      [restoration]: {
        nativeReview: "hurricaneRestoration",
        relativeReports: [
          {
            id: `arc-104-${restoration}-reliability`,
            kind: "reliability",
            monthsBefore: byDifficulty(
              balances,
              (balance) => balance.durationMonths,
            ),
            minDemandServedShare: 0.999,
          },
        ],
        scheduleRandomKey: "landfall-month",
        scheduleAddress: landfall,
        scheduleOffsetMonths: byDifficulty(
          balances,
          (balance) => balance.durationMonths,
        ),
        previewTitle: "Storm repairs finishing",
        source: {
          kind: "WORLD_EVENT",
          concept: "supply",
          actionTarget: SUPPLY_DEMAND_TARGET,
          turningPointPriority: 90,
        },
      },
    },
  };
}

const firstSeason = hurricaneSeason(2008, HURRICANE_BALANCE);
const secondSeason = hurricaneSeason(2018, SECOND_HURRICANE_BALANCE);
export const HURRICANE_RULES: OfficialScenarioRuleDefinition = {
  scenarioId: 104,
  arcId: "hurricane-2008",
  definitions: {
    events: [...firstSeason.events, ...secondSeason.events],
    objectives: [],
  },
  presentation: { ...firstSeason.presentation, ...secondSeason.presentation },
};

/** The shutdown binds to the original owned asset, including a temporarily paused unit. */
export const NUCLEAR_TRIP_RULES: OfficialScenarioRuleDefinition = {
  scenarioId: 110,
  arcId: "nuclear-trip",
  definitions: {
    events: [
      {
        id: "contingency-review",
        title: "Backup-power review",
        preview:
          "You’ll need to meet peak demand without your largest reactor.",
        message:
          "Check whether your other plants and imports can meet peak demand without the 500 MW Grand Nuclear Unit.",
        startMonth: 2,
        visibility: "forecast",
      },
      {
        id: "reliability-warning",
        title: "Reliability warning",
        preview:
          "Your reactor could shut down for good. Line up power for nights with little wind.",
        message:
          "The reactor could shut down as early as July 2026. Make sure you can cover demand overnight when the wind dies down.",
        startMonth: 25,
        visibility: "forecast",
      },
      {
        id: "trip",
        title: "Grand Nuclear Unit shuts down",
        message:
          "Your largest generator is offline for the rest of the mission.",
        startMonth: { from: 31, to: 37 },
        durationMonths: 48,
        visibility: "surprise",
        effects: {
          outputMultipliersBySelector: [
            {
              target: {
                selector: "startingAsset",
                assetId: "scenario-110-grand-nuclear-unit",
              },
              outputMultiplier: 0,
            },
          ],
        },
        report: {
          id: "nuclear-trip-affected",
          kind: "affectedFacilities",
          eventId: "trip",
        },
      },
    ],
    objectives: [],
  },
  presentation: {
    "contingency-review": {
      nativeReview: "nuclearContingency",
      source: {
        kind: "WORLD_EVENT",
        concept: "danger",
        importance: "NOTABLE",
        actionTarget: FLEET_TARGET,
      },
    },
    "reliability-warning": {
      source: {
        kind: "WORLD_EVENT",
        concept: "danger",
        importance: "NOTABLE",
        actionTarget: FLEET_TARGET,
      },
    },
    trip: {
      nativeReview: "nuclearTrip",
      scheduleRandomKey: "largest-unit-trip",
      hidePreview: true,
      source: {
        kind: "WORLD_EVENT",
        concept: "danger",
        importance: "CRITICAL",
        actionTarget: FLEET_TARGET,
        turningPointPriority: 120,
      },
    },
  },
};

// The surviving route is capped in watts, including later upgrades on the same path.
export const WILDFIRE_INTERTIE_RETAINED_CAPACITY = 0.1;
export const WILDFIRE_INTERTIE_CAPACITY_LIMIT_W = 4e6;
export const WILDFIRE_CORRIDOR_ID = "california-north";

/** Native 111 uses the same plain corridor restriction as authored community events. */
export const CALIFORNIA_WILDFIRE_RULES: OfficialScenarioRuleDefinition = {
  scenarioId: 111,
  arcId: "wildfire-intertie",
  definitions: {
    events: [
      {
        id: "readiness",
        title: "Northern intertie warning",
        message:
          "Your existing northern intertie will be limited to 4 MW in January and February 2025.",
        startMonth: 2,
        visibility: "surprise",
      },
      {
        id: "outage",
        title: "Northern intertie limited to 4 MW",
        message:
          "Wildfire has cut the northern intertie to 4 MW through February.",
        startMonth: 13,
        durationMonths: 2,
        preview:
          "The northern intertie will be limited to 4 MW through February.",
        effects: {
          transmissionCapacityLimitsMWByCorridor: {
            [WILDFIRE_CORRIDOR_ID]: WILDFIRE_INTERTIE_CAPACITY_LIMIT_W / 1e6,
          },
        },
      },
      {
        id: "restored",
        title: "Northern intertie restored",
        message: "The northern intertie is back at full capacity.",
        startMonth: 15,
      },
    ],
    objectives: [],
  },
  presentation: {
    readiness: {
      hidePreview: true,
      messageByDifficulty: Object.fromEntries(
        DIFFICULTY_IDS.map((difficulty) => [
          difficulty,
          `Your existing northern intertie will be limited to 4 MW in January and February 2025. ${buildLeadTimeHint(difficulty)}`,
        ]),
      ) as Record<DifficultyType, string>,
      source: {
        kind: "WORLD_EVENT",
        concept: "forecast",
        importance: "NOTABLE",
        actionTarget: FLEET_TARGET,
      },
    },
    outage: {
      previewTitle: "Northern intertie wildfire outage",
      attributes: { retainedCapacity: WILDFIRE_INTERTIE_RETAINED_CAPACITY },
      source: {
        kind: "WORLD_EVENT",
        concept: "danger",
        importance: "CRITICAL",
        actionTarget: FLEET_TARGET,
        turningPointPriority: 120,
      },
    },
    restored: {
      hidePreview: true,
      source: {
        kind: "WORLD_EVENT",
        concept: "supply",
        importance: "NOTABLE",
        actionTarget: FLEET_TARGET,
        turningPointPriority: 110,
      },
    },
  },
};

export const OFFICIAL_TARGET_SCENARIO_RULES: readonly OfficialScenarioRuleDefinition[] =
  [
    END_OF_ERA_RULES,
    HURRICANE_RULES,
    NUCLEAR_TRIP_RULES,
    CALIFORNIA_WILDFIRE_RULES,
  ];
