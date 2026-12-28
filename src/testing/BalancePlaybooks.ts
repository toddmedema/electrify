import { ScheduledSimActionType, SimOptionsType } from "./Simulator";
import {
  EXPANSION_BALANCE_CASES,
  expansionBalanceActions,
} from "./UtilityExpansionBalanceFixtures";

/** Expansion plans balance utility purchases and generation. */
export const expansionEconomicsPlay = (
  seed = 12345,
): Partial<SimOptionsType> => ({
  scheduledActions: expansionBalanceActions(
    EXPANSION_BALANCE_CASES.find(
      ({ id }) => id === "valley-electric-firm-loan",
    )!,
    seed,
  ),
});

const rate = (dollarsPerkWh: number): ScheduledSimActionType => ({
  month: 0,
  type: "rate",
  dollarsPerkWh,
});

const programs = (month: number): ScheduledSimActionType[] => [
  { month, type: "policy", id: "efficiency", tier: "On" },
  { month, type: "policy", id: "solar", tier: "On" },
];

const dispatch = (
  facilityIds: number[],
  startingMonth = 2,
): ScheduledSimActionType[] =>
  facilityIds.map((facilityId, index) => ({
    month: startingMonth + index,
    type: "reprioritize",
    facilityId,
  }));

const line = (
  corridorId: string,
  tradingMonth = 1,
  buildMonth = 0,
): ScheduledSimActionType[] => [
  { month: buildMonth, type: "intertie", corridorId, financed: true },
  {
    month: tradingMonth,
    type: "selling",
    rule: "NONE",
  },
];

/**
 * Reproducible CEO plans made from persistent, UI-legal commitments. Every plan contains exactly
 * ten material choices (including mandatory scenario responses). Prior scenarios use at least four
 * categories; expansion uses acquisition, construction and rate commitments. There is
 * no more than one lifetime rate lever, and no inverse action. Capacity clears CEO's 99.5% three-month
 * firing threshold. Late operating/program changes still remain in force through a settlement.
 */
export const STANDARD_BALANCE_PLAYS: Record<number, Partial<SimOptionsType>> = {
  116: expansionEconomicsPlay(),
  100: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 300000000,
      financed: true,
    },
    sellFacilityId: 2,
    sellAtMonth: 61,
    scheduledActions: [
      rate(0.125),
      ...line("california-north"),
      ...dispatch([1]),
      {
        month: 12,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 600000000, financed: true },
      },
      { month: 60, type: "toggle", facilityId: 2 },
      ...programs(142),
    ],
  },
  101: {
    initialBuild: {
      name: "Natural Gas CC",
      peakW: 900000000,
      financed: true,
    },
    sellFacilityId: 2,
    sellAtMonth: 100,
    scheduledActions: [
      rate(0.075),
      {
        month: 1,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 20000000, financed: true },
      },
      ...dispatch([1, 2, 3, 4]),
      { month: 99, type: "toggle", facilityId: 1 },
      { month: 99, type: "toggle", facilityId: 2 },
    ],
  },
  102: {
    // Keep the newer coal plant running until the steam replacement opens.
    initialBuild: {
      name: "Natural Gas Steam",
      peakW: 600000000,
      financed: true,
    },
    sellFacilityId: 1,
    sellAtMonth: 39,
    scheduledActions: [
      rate(0.15),
      { month: 120, type: "rate", dollarsPerkWh: 0.055 },
      {
        month: 1,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 400000000, financed: true },
      },
      ...dispatch([1, 2, 3, 4], 3),
      { month: 38, type: "toggle", facilityId: 1 },
      { month: 50, type: "toggle", facilityId: 2 },
    ],
  },
  103: {
    // Smaller reserve orders cover growth and leave room for the era’s higher peaker fuel costs.
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 800000000,
      financed: true,
    },
    sellFacilityId: 1,
    sellAtMonth: 39,
    scheduledActions: [
      rate(0.11),
      { month: 120, type: "rate", dollarsPerkWh: 0.055 },
      {
        month: 1,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 150000000, financed: true },
      },
      {
        month: 2,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 150000000, financed: true },
      },
      ...dispatch([1, 2, 3, 4], 3),
      { month: 38, type: "toggle", facilityId: 1 },
    ],
  },
  104: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 600000000,
      financed: true,
    },
    sellFacilityId: 1,
    sellAtMonth: 110,
    scheduledActions: [
      rate(0.16),
      ...dispatch([1]),
      {
        month: 12,
        type: "build",
        build: { name: "Oil", peakW: 600000000, financed: true },
      },
      {
        month: 24,
        type: "build",
        build: { name: "Natural Gas CC", peakW: 600000000, financed: true },
      },
      { month: 109, type: "toggle", facilityId: 1 },
      // Start another reserve unit as soon as the 2018 outlook arrives.
      {
        month: 180,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 600000000, financed: true },
      },
      ...programs(1),
    ],
  },
  105: {
    // The gas replaces the island's oil as baseload, so it is a combined cycle: a peaker would
    // default below the oil plant and leave oil burning around the clock.
    initialBuild: { name: "Natural Gas CC", peakW: 900000000, financed: true },
    sellFacilityId: 3,
    sellAtMonth: 39,
    scheduledActions: [
      rate(0.1),
      ...dispatch([1, 2, 3, 4]),
      { month: 38, type: "toggle", facilityId: 3 },
      ...programs(142),
    ],
  },
  106: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 50000000,
      financed: true,
    },
    sellFacilityId: 2,
    sellAtMonth: 191,
    scheduledActions: [
      rate(0.12),
      // The binding data-center connection is the tenth material choice.
      ...dispatch([1, 2]),
      ...line("pjm-miso-upgrade", 189, 188),
      ...programs(190),
    ],
  },
  107: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 1800000000,
      financed: true,
    },
    scheduledActions: [
      rate(0.048),
      // Wind now starts first; move coal before gas so nuclear stays ahead of backup.
      ...dispatch([2, 1, 3, 4, 5]),
      { month: 82, type: "toggle", facilityId: 4 },
      ...programs(82),
    ],
  },
  108: {
    scheduledActions: [
      rate(0.08),
      // Collect enough revenue for the down payment before ordering the backup.
      {
        month: 6,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 250000000, financed: true },
      },
      // Buy the connection early enough for the late drought.
      ...line("spain-portugal-upgrade", 31, 24),
      ...dispatch([1, 2, 7], 11),
      { month: 47, type: "toggle", facilityId: 1 },
      // Cut peak demand before the last dry summer drains the smaller reservoir.
      { month: 24, type: "policy", id: "efficiency", tier: "On" },
      { month: 40, type: "policy", id: "solar", tier: "On" },
    ],
  },
  110: {
    // Backup covers the nuclear trip; keep the remaining gas online until the final month.
    initialBuild: { name: "Oil", peakW: 300000000, financed: true },
    scheduledActions: [
      // The longer preparation period needs a tariff that covers the backup fleet's upkeep.
      rate(0.19),
      ...line("france-core-upgrade"),
      ...dispatch([2, 3, 6]),
      { month: 59, type: "toggle", facilityId: 2 },
      ...programs(58),
    ],
  },
  111: {
    scheduledActions: [
      rate(0.06),
      {
        month: 12,
        type: "build",
        build: { name: "Solar", peakW: 8000000, financed: true },
      },
      { month: 0, type: "selling", rule: "PROFITABLE" },
      { month: 31, type: "buying", rule: "SHORTAGES_AND_STORAGE" },
      ...dispatch([1, 2, 3, 5], 13),
      ...programs(57),
    ],
  },
  113: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 300000000,
      financed: true,
    },
    scheduledActions: [
      rate(0.115),
      // Order at opening so the line commissions before the sustained shedding.
      ...line("south-africa-mozambique-upgrade", 8),
      ...dispatch([1, 2, 3]),
      { month: 59, type: "toggle", facilityId: 1 },
      ...programs(58),
    ],
  },
  114: {
    // Diesel, not gas. Gas takes over three years to build at CEO's full build time and the
    // drought bottoms out at month 32, so a gas plant ordered on the opening tick arrives after
    // the lake has already emptied. Diesel is a year and a half, which is in time, and it is
    // what the utility being modelled actually ran - at a fuel cost the tariff rise has to cover.
    initialBuild: { name: "Oil", peakW: 150000000, financed: true },
    scheduledActions: [
      rate(0.12),
      ...line("zambia-zimbabwe-upgrade", 8, 7),
      // Move solar above the new diesel, then hydro and the existing oil ahead of it.
      ...dispatch([3, 1, 2]),
      { month: 47, type: "toggle", facilityId: 2 },
      ...programs(46),
    ],
  },
  115: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 700000000,
      financed: true,
    },
    scheduledActions: [
      rate(0.16),
      ...line("india-himalaya-upgrade", 8, 7),
      ...dispatch([1, 2, 3]),
      // Keep coal online until the new gas capacity is commissioned.
      { month: 40, type: "toggle", facilityId: 1 },
      ...programs(34),
    ],
  },
};

/** A single build teaches earlier scenarios; expansion also requires utility acquisitions. */
export const INTERN_ONE_BUILD_PLAYS: Record<
  number,
  Partial<Pick<SimOptionsType, "initialBuild" | "scheduledActions">>
> = {
  116: expansionEconomicsPlay(),
  100: {
    initialBuild: { name: "Geothermal", peakW: 500000000, financed: true },
  },
  101: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 390000000,
      financed: true,
    },
  },
  102: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 350000000,
      financed: true,
    },
  },
  // 2006 gas cost about $7/MMBtu delivered, so the first lesson is cheaper baseload, not a peaker
  103: {
    initialBuild: { name: "Coal", peakW: 300000000, financed: true },
  },
  // Puerto Rico's answer to costly oil in 2000 was EcoEléctrica, a 507 MW LNG combined cycle
  104: {
    initialBuild: { name: "Natural Gas CC", peakW: 500000000, financed: true },
  },
  // Hawaii's cheapest firm option in 2004 was imported coal, as at AES Hawaii
  105: {
    initialBuild: { name: "Coal", peakW: 500000000, financed: true },
  },
  106: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 50000000,
      financed: true,
    },
  },
  107: {
    scheduledActions: [rate(0.048)],
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 1800000000,
      financed: true,
    },
  },
  108: {
    scheduledActions: [
      rate(0.08),
      {
        month: 4,
        type: "build",
        build: { name: "Natural Gas Peaker", peakW: 250000000, financed: true },
      },
    ],
  },
  110: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 400000000,
      financed: true,
    },
  },
  111: {
    scheduledActions: [
      rate(0.06),
      {
        month: 10,
        type: "build",
        build: { name: "Solar", peakW: 8000000, financed: true },
      },
    ],
  },
  113: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 200000000,
      financed: true,
    },
  },
  114: {
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 150000000,
      financed: true,
    },
  },
  115: {
    scheduledActions: [rate(0.16)],
    initialBuild: {
      name: "Natural Gas Peaker",
      peakW: 400000000,
      financed: true,
    },
  },
};
