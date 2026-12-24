import { OFFICIAL_EFFECT_SCENARIO_RULES } from "./OfficialScenarioEffectRules";
import { CHERNOBYL_RULES } from "./ChernobylScenario";
import { OFFICIAL_TARGET_SCENARIO_RULES } from "./OfficialScenarioTargetRules";
import { FORECASTING_TUTORIAL_ID } from "./TutorialConstruction";
import type { DifficultyType, StoryAttributeValueType } from "../Types";
import type {
  CompiledRuleEvent,
  RuleNumber,
  RuleReport,
  ScenarioRuleDefinitions,
} from "./ScenarioRules";

export interface OfficialRulePresentation {
  messageByDifficulty?: Record<DifficultyType, string>;
  titleByDifficulty?: Record<DifficultyType, string>;
  previewTitle?: string;
  hidePreview?: true;
  attributes?: Record<string, StoryAttributeValueType>;
  attributesByDifficulty?: Record<
    DifficultyType,
    Record<string, StoryAttributeValueType>
  >;
  nativeReview?:
    | "shaleNormalization"
    | "paradiseReview"
    | "renewablesReview"
    | "deepFreezeThaw"
    | "deepFreezeOnset"
    | "agingWarning"
    | "agingDerate"
    | "coalTransitionReview"
    | "hurricaneOutlook"
    | "hurricaneLandfall"
    | "hurricaneRestoration"
    | "nuclearContingency"
    | "nuclearTrip";
  protection?: CompiledRuleEvent["protection"];
  reports?: RuleReport[];
  relativeReports?: Array<{
    id: string;
    kind: "reliability";
    monthsBefore: RuleNumber;
    minDemandServedShare?: number;
  }>;
  scheduleRandomKey?: string;
  scheduleAddress?: string;
  scheduleOffsetMonths?: RuleNumber;
  source: Omit<
    NonNullable<CompiledRuleEvent["source"]>,
    "scenarioId" | "arcId" | "phaseId"
  >;
}
export interface OfficialScenarioRuleDefinition {
  scenarioId: number;
  arcId: string;
  definitions: ScenarioRuleDefinitions;
  presentation: Record<string, OfficialRulePresentation>;
}

export interface LoadSheddingBalanceType {
  /** Share of nominal coal output still available, year by year from 2019 to 2022. */
  coalOutputMultipliers: [number, number, number, number];
  /** Coal operating cost, which rises with the breakdowns and the running repairs. */
  coalOperatingMultipliers: [number, number, number, number];
  /** Diesel is what covers the gap, and it is bought at short notice. */
  dieselPriceMultipliers: [number, number, number, number];
}

// Eskom's energy availability factor fell from 78% in 2018 to about 58% in 2022, with unplanned
// outages roughly doubling over the same period. These multiply nameplate output, so Employee is
// set to the published EAF itself - 67, 65, 62 and 58 percent - and the other difficulties sit
// either side of the record. Anything shallower leaves the fleet able to carry the load on its
// own, which is the one thing the years these steps describe were not.
// https://www.eskom.co.za/dataportal/supply-side/eaf-weekly-data/
export const LOAD_SHEDDING_BALANCE: Record<
  DifficultyType,
  LoadSheddingBalanceType
> = {
  Intern: {
    coalOutputMultipliers: [0.74, 0.72, 0.7, 0.68],
    coalOperatingMultipliers: [1.05, 1.1, 1.15, 1.2],
    dieselPriceMultipliers: [1.05, 1.1, 1.15, 1.2],
  },
  Employee: {
    coalOutputMultipliers: [0.67, 0.65, 0.62, 0.58],
    coalOperatingMultipliers: [1.08, 1.16, 1.24, 1.32],
    dieselPriceMultipliers: [1.1, 1.2, 1.3, 1.4],
  },
  Manager: {
    coalOutputMultipliers: [0.64, 0.61, 0.57, 0.53],
    coalOperatingMultipliers: [1.1, 1.2, 1.3, 1.45],
    dieselPriceMultipliers: [1.15, 1.3, 1.45, 1.6],
  },
  VP: {
    coalOutputMultipliers: [0.61, 0.57, 0.52, 0.47],
    coalOperatingMultipliers: [1.12, 1.26, 1.4, 1.55],
    dieselPriceMultipliers: [1.2, 1.4, 1.6, 1.8],
  },
  CEO: {
    coalOutputMultipliers: [0.58, 0.53, 0.47, 0.42],
    coalOperatingMultipliers: [1.15, 1.32, 1.5, 1.7],
    dieselPriceMultipliers: [1.25, 1.5, 1.75, 2],
  },
};

const difficultyValues = (
  field: keyof LoadSheddingBalanceType,
  step: number,
) => ({
  byDifficulty: Object.fromEntries(
    Object.entries(LOAD_SHEDDING_BALANCE).map(([difficulty, values]) => [
      difficulty,
      values[field][step],
    ]),
  ) as Record<DifficultyType, number>,
});

const maintenancePlan = (option: "defer" | "overhaul") => ({
  arc: 113,
  choiceId: "maintenance-plan",
  optionIds: [option],
});

// The paid counterfactual saves ten percentage points of availability. The
// same operating and diesel prices apply in both branches.
const availabilitySteps = [13, 25, 37, 49].flatMap((startMonth, step) =>
  (["defer", "overhaul"] as const).map((plan) => {
    const repaired = plan === "overhaul";
    const output = difficultyValues("coalOutputMultipliers", step);
    if (repaired) {
      for (const key of Object.keys(output.byDifficulty) as DifficultyType[]) {
        output.byDifficulty[key] =
          (Math.round(output.byDifficulty[key] * 100) + 10) / 100;
      }
    }
    return {
      id: `${repaired ? "overhauled" : "availability"}-step-${step + 1}`,
      startMonth,
      step,
      plan,
      output,
      repaired,
    };
  }),
);

/** Trusted plain data: the pilot and imported arc consume this same contract. */
export const LOAD_SHEDDING_RULES: OfficialScenarioRuleDefinition = {
  scenarioId: 113,
  arcId: "load-shedding",
  definitions: {
    events: [
      {
        id: "maintenance-backlog",
        requiresChoice: maintenancePlan("defer"),
        title: "The maintenance backlog is growing",
        message: "Coal output is falling each year.",
        startMonth: 7,
        visibility: "forecast",
      },
      {
        id: "planned-outage",
        requiresChoice: maintenancePlan("overhaul"),
        title: "Coal overhauls begin",
        message: "Coal output is down to 90% through December.",
        preview: "Overhauls will temporarily reduce coal output.",
        startMonth: 7,
        durationMonths: 6,
        effects: { outputMultipliersByFuel: { Coal: 0.9 } },
      },
      ...availabilitySteps.map(
        ({ id, startMonth, step, plan, output, repaired }) => ({
          id,
          requiresChoice: maintenancePlan(plan),
          title: repaired
            ? step === 0
              ? "Coal overhauls complete"
              : "Breakdowns limit coal output"
            : [
                "Breakdowns outpace repairs",
                "Another station derated",
                "The fleet is running on borrowed time",
                "Availability at its lowest",
              ][step],
          message: "Coal output falls.",
          startMonth,
          durationMonths: 12,
          visibility: "forecast" as const,
          preview:
            step === 0
              ? repaired
                ? "Overhauls will end. Coal output will be 10 percentage points higher than it would have been without repairs."
                : "Coal output will decrease."
              : "Coal output will decrease further.",
          effects: {
            outputMultipliersByFuel: {
              Coal: output,
            },
            operatingCostMultipliersByFuel: {
              Coal: difficultyValues("coalOperatingMultipliers", step),
            },
            fuelPriceMultipliers: {
              Oil: difficultyValues("dieselPriceMultipliers", step),
            },
          },
        }),
      ),
    ],
    objectives: [],
  },
  presentation: {
    "maintenance-backlog": {
      source: {
        kind: "WORLD_EVENT",
        concept: "forecast",
        importance: "NOTABLE",
        actionTarget: { card: "INSIGHTS", layer: "SUPPLY_DEMAND" },
      },
    },
    "planned-outage": {
      source: {
        kind: "WORLD_EVENT",
        concept: "fuel",
        importance: "NOTABLE",
        actionTarget: { card: "FACILITIES", view: "FLEET" },
      },
    },
    ...Object.fromEntries(
      availabilitySteps.map(({ id, step, output, repaired }) => [
        id,
        {
          messageByDifficulty: Object.fromEntries(
            Object.entries(output.byDifficulty).map(([difficulty, share]) => [
              difficulty,
              repaired
                ? `Coal output is at ${Math.round(share * 100)}%, 10 percentage points higher thanks to the overhauls.`
                : `Coal output is down to ${Math.round(share * 100)}%.`,
            ]),
          ) as Record<DifficultyType, string>,
          previewTitle: repaired
            ? "Coal output limits ahead"
            : [
                "Breakdowns outpacing repairs",
                "Another station facing output limits",
                "Fleet reliability declining further",
                "Coal availability reaching a low",
              ][step],
          source: {
            kind: "WORLD_EVENT" as const,
            concept: "fuel" as const,
            importance:
              step >= 2 ? ("CRITICAL" as const) : ("NOTABLE" as const),
            actionTarget: {
              card: "FACILITIES" as const,
              view: "FLEET" as const,
            },
            turningPointPriority: 100 + step,
          },
        },
      ]),
    ),
  },
};

export const OFFICIAL_SCENARIO_RULES: readonly OfficialScenarioRuleDefinition[] =
  [
    LOAD_SHEDDING_RULES,
    CHERNOBYL_RULES,
    // Portfolio ownership has no global shock to transplant into another grid.
    {
      scenarioId: 116,
      arcId: "utility-expansion",
      definitions: { events: [], objectives: [] },
      presentation: {},
    },
    ...OFFICIAL_EFFECT_SCENARIO_RULES,
    ...OFFICIAL_TARGET_SCENARIO_RULES,
  ];

const FORECASTING_TUTORIAL_ARC_ID = "forecasting-tutorial";
const AUGUST_HEAT_WAVE_ID = "august-heat-wave";
export const FORECASTING_HEAT_WAVE_MONTH = 8;
export const FORECASTING_HEAT_WAVE_KEY = `story:${FORECASTING_TUTORIAL_ID}:${FORECASTING_TUTORIAL_ARC_ID}:${AUGUST_HEAT_WAVE_ID}`;

// The lesson uses the same scheduled effects as challenges, but is not an importable arc.
const FORECASTING_TUTORIAL_RULES: OfficialScenarioRuleDefinition = {
  scenarioId: FORECASTING_TUTORIAL_ID,
  arcId: FORECASTING_TUTORIAL_ARC_ID,
  definitions: {
    events: [
      {
        id: AUGUST_HEAT_WAVE_ID,
        startMonth: FORECASTING_HEAT_WAVE_MONTH,
        durationMonths: 1,
        title: "August heat wave",
        preview: "Air conditioning will raise electricity demand.",
        message: "Air conditioning is raising electricity demand.",
        visibility: "forecast",
        effects: { demandMultiplier: 1.09 },
      },
    ],
    objectives: [],
  },
  presentation: {},
};

export const officialScenarioRuleDefinition = (scenarioId: number) =>
  scenarioId === FORECASTING_TUTORIAL_ID
    ? FORECASTING_TUTORIAL_RULES
    : OFFICIAL_SCENARIO_RULES.find((entry) => entry.scenarioId === scenarioId);

/** Catalog setup keeps the shared goal's display value without a second threshold. */
export function officialRetentionMetadata(
  scenarioId: number,
): number | undefined {
  const goal = officialScenarioRuleDefinition(
    scenarioId,
  )?.definitions.objectives.find(
    (objective) => objective.metric === "customerRetention",
  );
  return goal?.metric === "customerRetention"
    ? goal.minRetainedShare
    : undefined;
}
