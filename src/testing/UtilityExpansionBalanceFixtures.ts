import { ACROSS_THE_VALLEY_MARKET, BURLINGTON } from "../data/UtilityExpansion";
import { getMarketRate } from "../helpers/Customers";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../helpers/DateTime";
import type { UtilityTargetId } from "../Types";
import { loadSimData } from "./SimData";
import type { ScheduledSimActionType } from "./Simulator";

/** Across the Valley's two regional utilities, the companies that carry debt and contracts. */
export const REGIONAL_TARGETS = ACROSS_THE_VALLEY_MARKET.competitors.filter(
  ({ id }) => id === "valley-electric" || id === "ridge-electric",
);

export type ExpansionPortfolio =
  "standalone" | "unprepared" | "firm" | "mixed" | "both";
export interface ExpansionBalanceCase {
  id: string;
  targetId: UtilityTargetId;
  financed: boolean;
  portfolio: ExpansionPortfolio;
}
export const EXPANSION_BALANCE_CASES: readonly ExpansionBalanceCase[] = [
  ...REGIONAL_TARGETS.flatMap((target) => [
    {
      id: `${target.id}-standalone`,
      targetId: target.id,
      financed: true,
      portfolio: "standalone" as const,
    },
    {
      id: `${target.id}-unprepared`,
      targetId: target.id,
      financed: true,
      portfolio: "unprepared" as const,
    },
    ...(["firm", "mixed"] as const).flatMap((portfolio) =>
      [true, false].map((financed) => ({
        id: `${target.id}-${portfolio}-${financed ? "loan" : "cash"}`,
        targetId: target.id,
        financed,
        portfolio,
      })),
    ),
  ]),
  {
    id: "both-firm-loan",
    targetId: "valley-electric",
    financed: true,
    portfolio: "both",
  },
];

/** The same annual competitor benchmark path applies to every portfolio and acquisition. */
export function expansionBalanceActions(
  fixture: ExpansionBalanceCase,
  seed: number,
): ScheduledSimActionType[] {
  loadSimData(BURLINGTON);
  const target = REGIONAL_TARGETS.find(({ id }) => id === fixture.targetId)!;
  const actions: ScheduledSimActionType[] = [
    ...Array.from({ length: 19 }, (_, index): ScheduledSimActionType => ({
      month: (index + 1) * 12,
      type: "rate",
      dollarsPerkWh: getMarketRate(
        0.105,
        getDateFromMinute((index + 1) * 12 * MINUTES_PER_MONTH, 2005),
        2005,
        seed,
      ),
    })),
  ];
  const prepared = fixture.portfolio !== "unprepared";
  // Cash buyers save through 2013 so the company purchase preserves a generation down payment.
  const purchaseMonth = fixture.financed ? 96 : 108;
  // Fund Valley's equity purchase before adding wind; the planned peaker arrives early
  // enough to bridge the expanded load while that wind is under construction.
  const cashValleyMixed =
    fixture.targetId === "valley-electric" &&
    fixture.portfolio === "mixed" &&
    !fixture.financed;
  // The municipal load draws on firm capacity before Valley's nuclear reduction.
  const reserveBuildMonth = cashValleyMixed ? 126 : 144;
  if (prepared)
    actions.push(
      {
        month: 0,
        type: "build",
        build: { name: "Natural Gas CC", peakW: 100e6, financed: true },
      },
      {
        month: cashValleyMixed ? 120 : 60,
        type: "build",
        build: {
          name: fixture.portfolio === "mixed" ? "Wind" : "Natural Gas CC",
          peakW: fixture.portfolio === "mixed" ? 200e6 : 100e6,
          financed: true,
        },
      },
      {
        month: reserveBuildMonth,
        type: "build",
        build: { name: "Natural Gas CC", peakW: 100e6, financed: true },
      },
    );
  if (fixture.portfolio === "mixed")
    actions.push({
      month: 132,
      type: "build",
      build: { name: "Natural Gas Peaker", peakW: 200e6, financed: true },
    });
  if (fixture.portfolio === "firm" || fixture.portfolio === "both")
    actions.push({
      month: 132,
      type: "build",
      build: { name: "Natural Gas CC", peakW: 100e6, financed: true },
    });
  if (fixture.portfolio !== "standalone") {
    actions.push({
      month: purchaseMonth,
      type: "acquire",
      targetId: target.id,
      financed: fixture.financed,
    });
    if (prepared)
      actions.push(
        {
          month: fixture.financed ? purchaseMonth : cashValleyMixed ? 72 : 84,
          type: "build",
          build: {
            name: fixture.financed ? "Natural Gas CC" : "Natural Gas Peaker",
            peakW: 150e6,
            financed: true,
          },
        },
        {
          month: 156,
          type: "build",
          build: {
            name: fixture.portfolio === "mixed" ? "Wind" : "Natural Gas CC",
            peakW: fixture.portfolio === "mixed" ? 300e6 : 150e6,
            financed: true,
          },
        },
      );
  }
  if (fixture.portfolio === "both")
    actions.push(
      {
        month: 108,
        type: "acquire",
        targetId: "ridge-electric",
        financed: true,
      },
      {
        month: 108,
        type: "build",
        build: {
          name: "Natural Gas CC",
          peakW: 150e6,
          financed: true,
        },
      },
      {
        month: 168,
        type: "build",
        build: {
          name: "Natural Gas CC",
          peakW: 150e6,
          financed: true,
        },
      },
    );
  // Each purchase needs company land bordering the seller, wired before the purchase month.
  if (fixture.portfolio !== "standalone")
    actions.push({
      month: purchaseMonth - 6,
      type: "connect",
      targetId: target.id,
    });
  if (fixture.portfolio === "both")
    actions.push({ month: 102, type: "connect", targetId: "ridge-electric" });
  if (prepared && fixture.portfolio !== "standalone") {
    actions.push(
      { month: 104, type: "connect", targetId: "vergennes-electric" },
      {
        month: 110,
        type: "acquire",
        targetId: "vergennes-electric",
        financed: false,
      },
      ...(fixture.portfolio === "both"
        ? []
        : [
            {
              month: 108,
              type: "connect" as const,
              targetId: "middlebury-municipal-light",
            },
            {
              month: 114,
              type: "acquire" as const,
              targetId: "middlebury-municipal-light",
              financed: false,
            },
          ]),
    );
  }
  // The regional board has one company, so every new plant is built on home land.
  return actions.sort((left, right) => left.month - right.month);
}
