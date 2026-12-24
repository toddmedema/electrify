import {
  EARLY_ORDER_PROMPTS,
  GAS_CONTRACT_PROMPTS,
  OIL_RESERVE_PROMPTS,
} from "./OfficialScenarioEffectRules";
import type { DifficultyType } from "../Types";
import type { RuleChoice, RuleOption } from "./ScenarioRules";

/** Catalog data shared by official play and detached imported-arc compilation. */
export interface CatalogScenarioChoice {
  /** Requires a specific opening asset or customer contract absent from imported arcs. */
  nativeOnly?: true;
  promptByDifficulty?: Record<DifficultyType, string>;
  scenarioId: number;
  arcId: string;
  choice: Omit<RuleChoice, "options"> & {
    options: Array<RuleOption & { meaningful?: false }>;
  };
}

// The same 100 MW connection earns the same contribution at every difficulty.
// Demand, operating economics and customer retention already scale the challenge.
export const DATA_CENTER_GRANT: Record<DifficultyType, number> = {
  Intern: 15000000,
  Employee: 15000000,
  Manager: 15000000,
  VP: 15000000,
  CEO: 15000000,
};

/** Months are authored one-based offsets, before the source's preparation lead. */
export const SCENARIO_CHOICE_RULES: CatalogScenarioChoice[] = [
  {
    scenarioId: 106,
    arcId: "data-center-boom",
    choice: {
      id: "connection",
      dueMonth: 49,
      title: "Negotiate the data-center connection",
      prompt: "Choose developer funding or more time to build capacity.",
      options: [
        {
          id: "fast-track",
          label: "Accept funded connection",
          grantDollars: { byDifficulty: DATA_CENTER_GRANT },
          description: "Receive {grant} to connect all 100 MW in January 2026.",
          message: "Funding received. Connect 100 MW in January 2026.",
        },
        {
          id: "phased",
          label: "Require phased connections",
          costDollars: 0,
          description:
            "Forgo funding. Connect 50 MW in January 2026 and 50 MW in January 2028, delaying half the sales.",
          message:
            "Connect 50 MW in January 2026 and 50 MW in January 2028. No funding received.",
          replaceLoad: {
            loadId: "manassas-data-centers",
            with: [
              {
                id: "manassas-data-centers-phase-one",
                startMonth: 73,
                peakMW: 50,
                loadFactor: 0.9,
                demandType: "Data Centers",
              },
              {
                id: "manassas-data-centers-phase-two",
                startMonth: 97,
                peakMW: 50,
                loadFactor: 0.9,
                demandType: "Data Centers",
              },
            ],
          },
        },
      ],
    },
  },
  {
    scenarioId: 107,
    arcId: "texas-deep-freeze",
    choice: {
      id: "winterization",
      dueMonth: 37,
      title: "Prepare for the deep freeze",
      prompt:
        "In February, demand and gas prices will spike as plant output falls.",
      options: [
        {
          id: "winterize",
          label: "Retrofit remaining plants",
          costDollars: 0,
          description:
            "Permanently winterize remaining gas, coal, nuclear, and wind plants.",
          message:
            "Winterization installation started. Demand and gas prices still surge during the freeze.",
        },
        {
          id: "standard",
          label: "Keep construction budget",
          costDollars: 0,
          meaningful: false,
          description:
            "Keep cash for construction or individual upgrades. Existing winterization still protects its plants.",
          message:
            "Construction budget kept. Existing winterization stays with its plants.",
        },
      ],
    },
  },
  {
    scenarioId: 101,
    arcId: "renewables-scale",
    promptByDifficulty: EARLY_ORDER_PROMPTS,
    choice: {
      id: "early-orders",
      dueMonth: 72,
      title: "Reserve early solar and wind prices?",
      prompt:
        "Suppliers offer lower prices a year early on new solar and onshore wind orders.",
      options: [
        {
          id: "defer",
          label: "Wait a year",
          meaningful: false,
          description:
            "Keep your cash. You’ll pay regular prices in 2008 and get the same discounts in 2009 for free.",
          message:
            "Your solar and onshore wind discounts start in January 2009.",
        },
        {
          id: "reserve",
          label: "Reserve early pricing",
          costDollars: 10000000,
          description:
            "Pay {cost} now for discounts on orders placed in 2008. The fee is nonrefundable, even if you build nothing.",
          message:
            "You’ll get the lower prices from January 2008. The discounts won’t double in 2009.",
        },
      ],
    },
  },
  {
    scenarioId: 114,
    arcId: "kariba-drought",
    // Imported arcs omit customers already connected on opening day.
    nativeOnly: true,
    choice: {
      id: "mine-contract",
      dueMonth: 10,
      title: "Negotiate with the Copperbelt mines",
      prompt:
        "With less water expected at Kariba, should the mines cut production in 2015 and 2016?",
      options: [
        {
          id: "firm",
          label: "Keep the full contract",
          costDollars: 0,
          meaningful: false,
          description:
            "Keep selling up to 65 MW. If you need diesel to cover the gap, fuel could cost more than you earn.",
          message: "The mines will keep drawing up to 65 MW.",
        },
        {
          id: "reduce",
          label: "Cut demand by 25 MW",
          // At 25 MW around the clock for two years, compensation is about $7 per MWh forgone.
          costDollars: 3000000,
          description:
            "Pay {cost} now to free up 25 MW around the clock for two years. You may sell less power, but other customers face fewer shortages.",
          message:
            "The mines will cut demand by 25 MW from January 2015 through December 2016. Full demand returns in January 2017.",
        },
      ],
    },
  },
  {
    scenarioId: 100,
    arcId: "carbon-fee-ratchet",
    nativeOnly: true,
    choice: {
      id: "transition-grant",
      dueMonth: 13,
      title: "Retire your coal plant?",
      prompt:
        "The state will help pay for replacement power if you commit to closing your original coal plant when the carbon fee rises.",
      options: [
        {
          id: "flexible",
          label: "Keep your options open",
          meaningful: false,
          description:
            "Keep the plant as backup, sell it or convert it to gas.",
          message: "Grant declined. You decide when to retire the plant.",
        },
        {
          id: "retire",
          label: "Accept retirement grant",
          // The offer competes with the unit’s live resale value. The advance keeps capacity
          // available for three years, but the company remains responsible for site upkeep.
          grantDollars: 205000000,
          description:
            "You can’t sell or convert the plant. It shuts down permanently in January 2024. After that you’ll pay half its fixed upkeep.",
          message:
            "Grant received. Replace the plant’s output by January 2024, when it shuts down permanently.",
        },
      ],
    },
  },
  {
    scenarioId: 113,
    arcId: "load-shedding",
    choice: {
      id: "maintenance-plan",
      dueMonth: 6,
      title: "Schedule coal overhauls?",
      prompt:
        "A {cost} overhaul would cut coal capacity by 10% from July through December 2018. Can other plants or imports cover the gap?",
      options: [
        {
          id: "defer",
          label: "Defer the work",
          costDollars: 0,
          meaningful: false,
          description:
            "Keep your cash and full coal capacity this year. Breakdowns will cut output each year from 2019 through 2022.",
          message:
            "Overhauls deferred. Coal output will fall each year from 2019.",
        },
        {
          id: "overhaul",
          label: "Schedule overhauls",
          costDollars: 12000000,
          description:
            "Take the outage now. From 2019 through 2022, coal availability will be 10 percentage points higher than if you defer.",
          message:
            "Crews booked for July. Plan for six months at 90% coal output.",
        },
      ],
    },
  },
  {
    scenarioId: 103,
    arcId: "shale-boom",
    promptByDifficulty: GAS_CONTRACT_PROMPTS,
    choice: {
      id: "gas-contract",
      dueMonth: 85,
      title: "Reserve winter gas?",
      prompt:
        "From January through March 2014, heating demand could drive up gas prices and leave less fuel for power plants.",
      options: [
        {
          id: "market",
          label: "Buy on the spot market",
          costDollars: 0,
          meaningful: false,
          description:
            "Keep your cash if you can switch to other fuels when gas runs short.",
          message:
            "You’ll buy gas at market prices without guaranteed deliveries.",
        },
        {
          id: "reserve",
          label: "Reserve deliveries",
          // CEO's all-gas reference fleet saves about $5.3M during the freeze.
          // A small gas fleet can spend less by accepting spot prices.
          costDollars: 4000000,
          description:
            "Pay {cost} now to secure deliveries for all your gas plants. You pay even if you burn no gas.",
          message:
            "Your winter contract halves the gas surcharge and the output cut from January through March 2014.",
        },
      ],
    },
  },
  {
    scenarioId: 105,
    arcId: "island-energy",
    promptByDifficulty: OIL_RESERVE_PROMPTS,
    choice: {
      id: "oil-reserve",
      // Give players a year after the warning to reduce oil use before deciding.
      dueMonth: 115,
      title: "Reserve oil before the delay?",
      prompt:
        "A late shipment could raise oil prices from September through November 2013. How much oil will your plants still need?",
      options: [
        {
          id: "market",
          label: "Buy at market prices",
          meaningful: false,
          description:
            "Keep your cash for local generation. Pay the full surcharge on any oil you use during the delay.",
          message: "You’ll pay market prices for oil during the delay.",
        },
        {
          id: "reserve",
          label: "Reserve oil",
          // At $200/MWh for oil generation, a 22.5% saving covers this fee at
          // roughly 150 MW of continuous oil generation over three months.
          costDollars: 15000000,
          description:
            "Pay {cost} now. You’ll come out ahead if half the extra oil bill exceeds the fee.",
          message:
            "Oil reserved. You’ll pay half the surcharge during the delay.",
        },
      ],
    },
  },
];

export const catalogChoiceKey = (entry: CatalogScenarioChoice): string =>
  `story:${entry.scenarioId}:${entry.arcId}:${entry.choice.id}`;
export const DATA_CENTER_DECISION_KEY = catalogChoiceKey(
  SCENARIO_CHOICE_RULES.find((entry) => entry.scenarioId === 106)!,
);
export const DEEP_FREEZE_DECISION_KEY = catalogChoiceKey(
  SCENARIO_CHOICE_RULES.find((entry) => entry.scenarioId === 107)!,
);
export const MINE_CONTRACT_KEY = catalogChoiceKey(
  SCENARIO_CHOICE_RULES.find((entry) => entry.scenarioId === 114)!,
);
