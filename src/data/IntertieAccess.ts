import { getCostTableDeflator } from "./Economy";
import { isLegacyCampaignScenario } from "./LegacyCampaign";
import {
  utilityMarketFor,
  legacyAgreementMarketFor,
} from "../helpers/UtilityMarket";
import { getScenario } from "./Scenarios";
import type {
  FrozenStartingIntertieAccessType,
  GameType,
  TransmissionCorridorDefinitionType,
  TransmissionProjectType,
} from "../Types";
import { validFrozenStartingIntertieScenario } from "../helpers/FrozenStartingInterties";
import {
  INTERTIE_CONSTRUCTION_COST_EXPONENT,
  INTERTIE_CONSTRUCTION_EXISTING_MULTIPLIER,
  INTERTIE_CONSTRUCTION_KGCO2E_PER_W,
  INTERTIE_CONSTRUCTION_REFERENCE_COST_PER_W,
} from "../Constants";
import { pow } from "../helpers/Pow";
import {
  adjacentMarketForCorridor,
  corridorById,
  corridorsForLocation,
} from "./AdjacentMarkets";
import { corridorOpenInYear } from "./IntertieTrends";

export interface IntertieAccessContext {
  peers?: NonNullable<GameType["multiplayer"]>["peers"];
  scenarioId?: number;
  frozenStartingIntertieAccess?: FrozenStartingIntertieAccessType;
  locationId?: string;
}
export interface ScenarioIntertieAccess {
  scenarioId: number;
  locationId: string;
  corridorId: string;
  capacityW: number;
  availableSupplyW: number;
  availableDemandW: number;
}
/** Fixed utility access allocations, not the full regional network. Never scale with live demand. */
export const SCENARIO_INTERTIE_ACCESS: readonly ScenarioIntertieAccess[] = [
  ...["vt-champlain-valley", "vt-champlain-ridge"].map((corridorId) => ({
    scenarioId: 116,
    locationId: "BurlingtonVT",
    corridorId,
    capacityW: 100e6,
    availableSupplyW: 60e6,
    availableDemandW: 80e6,
  })),
  {
    scenarioId: 100,
    locationId: "SF",
    corridorId: "california-north",
    capacityW: 150e6,
    availableSupplyW: 210e6,
    availableDemandW: 150e6,
  },
  {
    scenarioId: 100,
    locationId: "SF",
    corridorId: "california-south",
    capacityW: 150e6,
    availableSupplyW: 140e6,
    availableDemandW: 150e6,
  },
  {
    scenarioId: 101,
    locationId: "SF",
    corridorId: "california-north",
    capacityW: 150e6,
    availableSupplyW: 210e6,
    availableDemandW: 150e6,
  },
  {
    scenarioId: 101,
    locationId: "SF",
    corridorId: "california-south",
    capacityW: 150e6,
    availableSupplyW: 140e6,
    availableDemandW: 150e6,
  },
  {
    scenarioId: 102,
    locationId: "PIT",
    corridorId: "pjm-miso-upgrade",
    capacityW: 150e6,
    availableSupplyW: 175e6,
    availableDemandW: 150e6,
  },
  {
    scenarioId: 102,
    locationId: "PIT",
    corridorId: "pjm-nyiso-new",
    capacityW: 100e6,
    availableSupplyW: 120e6,
    availableDemandW: 100e6,
  },
  {
    scenarioId: 103,
    locationId: "PIT",
    corridorId: "pjm-miso-upgrade",
    capacityW: 150e6,
    availableSupplyW: 175e6,
    availableDemandW: 150e6,
  },
  {
    scenarioId: 103,
    locationId: "PIT",
    corridorId: "pjm-nyiso-new",
    capacityW: 100e6,
    availableSupplyW: 120e6,
    availableDemandW: 100e6,
  },
  {
    scenarioId: 106,
    locationId: "Manassas",
    corridorId: "pjm-miso-upgrade",
    capacityW: 30e6,
    availableSupplyW: 30e6,
    availableDemandW: 30e6,
  },
  {
    scenarioId: 106,
    locationId: "Manassas",
    corridorId: "pjm-nyiso-new",
    capacityW: 20e6,
    availableSupplyW: 20e6,
    availableDemandW: 20e6,
  },
  {
    scenarioId: 107,
    locationId: "Austin",
    corridorId: "ercot-east-dc-upgrade",
    capacityW: 600e6,
    availableSupplyW: 330e6,
    availableDemandW: 400e6,
  },
  {
    scenarioId: 107,
    locationId: "Austin",
    corridorId: "ercot-southern-spirit-new",
    capacityW: 1200e6,
    availableSupplyW: 480e6,
    availableDemandW: 600e6,
  },
  {
    scenarioId: 108,
    locationId: "Madrid",
    corridorId: "spain-portugal-upgrade",
    capacityW: 65e6,
    availableSupplyW: 70e6,
    availableDemandW: 65e6,
  },
  {
    scenarioId: 108,
    locationId: "Madrid",
    corridorId: "spain-biscay",
    capacityW: 100e6,
    availableSupplyW: 110e6,
    availableDemandW: 100e6,
  },
  {
    scenarioId: 110,
    locationId: "Paris",
    corridorId: "france-core-upgrade",
    capacityW: 200e6,
    availableSupplyW: 210e6,
    availableDemandW: 200e6,
  },
  {
    scenarioId: 110,
    locationId: "Paris",
    corridorId: "france-biscay",
    capacityW: 100e6,
    availableSupplyW: 110e6,
    availableDemandW: 100e6,
  },
  {
    scenarioId: 111,
    locationId: "LA",
    corridorId: "california-north",
    capacityW: 40e6,
    availableSupplyW: 45e6,
    availableDemandW: 5e6,
  },
  {
    scenarioId: 111,
    locationId: "LA",
    corridorId: "california-south",
    capacityW: 15e6,
    availableSupplyW: 17e6,
    availableDemandW: 7.5e6,
  },
  {
    scenarioId: 113,
    locationId: "Johannesburg",
    corridorId: "south-africa-mozambique-upgrade",
    capacityW: 6.5e6,
    availableSupplyW: 6.5e6,
    availableDemandW: 6.5e6,
  },
  {
    scenarioId: 113,
    locationId: "Johannesburg",
    corridorId: "south-africa-northwest-upgrade",
    capacityW: 4.5e6,
    availableSupplyW: 2.75e6,
    availableDemandW: 4.5e6,
  },
  {
    scenarioId: 114,
    locationId: "Lusaka",
    corridorId: "zambia-drc-upgrade",
    capacityW: 70e6,
    availableSupplyW: 75e6,
    availableDemandW: 70e6,
  },
  {
    scenarioId: 114,
    locationId: "Lusaka",
    corridorId: "zambia-zimbabwe-upgrade",
    capacityW: 90e6,
    availableSupplyW: 95e6,
    availableDemandW: 90e6,
  },
  {
    scenarioId: 115,
    locationId: "Delhi",
    corridorId: "india-himalaya-upgrade",
    capacityW: 70e6,
    availableSupplyW: 65e6,
    availableDemandW: 70e6,
  },
  {
    scenarioId: 115,
    locationId: "Delhi",
    corridorId: "india-bangladesh-upgrade",
    capacityW: 70e6,
    availableSupplyW: 30e6,
    availableDemandW: 100e6,
  },
];
export function accessContextForGame(
  game: Pick<GameType, "scenarioId" | "location" | "customScenario"> &
    Partial<
      Pick<GameType, "multiplayer" | "utilityExpansion" | "regionalContracts">
    >,
): IntertieAccessContext {
  const custom = game.customScenario;
  return {
    peers: game.multiplayer?.peers,
    // A mod keeps the access allocations of the market scenario it is based on.
    scenarioId: game.customScenario
      ? utilityMarketFor(game)
        ? game.customScenario.mod?.parameters.baseScenarioId
        : undefined
      : game.scenarioId,
    locationId: game.location.id,
    ...(custom?.mod && validFrozenStartingIntertieScenario(custom)
      ? { frozenStartingIntertieAccess: custom.startingIntertieAccess }
      : {}),
  };
}
function allocation(corridorId: string, context?: IntertieAccessContext) {
  if (
    context?.frozenStartingIntertieAccess &&
    context.frozenStartingIntertieAccess.locationId === context.locationId
  )
    return context.frozenStartingIntertieAccess.allocations.find(
      (row) => row.corridorId === corridorId,
    );
  return SCENARIO_INTERTIE_ACCESS.find(
    (row) =>
      row.scenarioId === context?.scenarioId &&
      row.locationId === context?.locationId &&
      row.corridorId === corridorId,
  );
}
/**
 * Embodied emissions from building one corridor, in kgCO2e. The authored data records what a
 * route costs but not how long it is, so cost per watt stands in for length and terrain, damped
 * by an exponent because much of what makes an expensive corridor expensive -- land, permits,
 * lawyers, engineers -- emits almost nothing. See docs/construction-emissions.md.
 */
export function corridorConstructionKgco2e(
  corridor: Pick<
    TransmissionCorridorDefinitionType,
    "buildCost" | "capacityW" | "routeType"
  >,
): number {
  if (!(corridor.capacityW > 0)) return 0;
  const costPerW = corridor.buildCost / corridor.capacityW;
  const perW =
    INTERTIE_CONSTRUCTION_KGCO2E_PER_W *
    pow(
      costPerW / INTERTIE_CONSTRUCTION_REFERENCE_COST_PER_W,
      INTERTIE_CONSTRUCTION_COST_EXPONENT,
    ) *
    (corridor.routeType === "EXISTING"
      ? INTERTIE_CONSTRUCTION_EXISTING_MULTIPLIER
      : 1);
  return perW * corridor.capacityW;
}

/** Fixed purchase terms for a corridor, after allocating the local utility's share. */
export function fixedIntertieProject(
  corridor: TransmissionCorridorDefinitionType,
): TransmissionProjectType {
  if (corridor.buildCost === 0)
    return { ...corridor, constructionKgco2eTotal: 0 };
  const capacityW = Math.round(corridor.capacityW * 1.5);
  const addedW = capacityW - corridor.capacityW;
  const costPerW = corridor.buildCost / corridor.capacityW;
  const constructionKgco2e = corridorConstructionKgco2e(corridor);
  return {
    ...corridor,
    capacityW,
    buildCost: corridor.buildCost + addedW * costPerW * 0.5,
    annualOperatingCost:
      corridor.annualOperatingCost * pow(capacityW / corridor.capacityW, 0.3),
    yearsToBuild: corridor.yearsToBuild + corridor.yearsToBuild * 0.45,
    constructionKgco2eTotal:
      constructionKgco2e + (constructionKgco2e / corridor.capacityW) * addedW,
  };
}

export function baseIntertieCorridor(
  corridorId: string,
  context?: IntertieAccessContext,
): TransmissionCorridorDefinitionType | undefined {
  const corridor = corridorById(corridorId);
  if (!corridor) return undefined;
  const access = allocation(corridorId, context);
  return access
    ? {
        ...corridor,
        capacityW: access.capacityW,
        buildCost: (corridor.buildCost * access.capacityW) / corridor.capacityW,
        annualOperatingCost:
          (corridor.annualOperatingCost * access.capacityW) /
          corridor.capacityW,
      }
    : corridor;
}

export function effectiveCorridor(
  corridorId: string,
  context?: IntertieAccessContext,
): TransmissionProjectType | undefined {
  const peer = context?.peers?.find((p) => p.corridor.id === corridorId);
  if (peer) return peer.corridor;
  const corridor = baseIntertieCorridor(corridorId, context);
  return corridor && fixedIntertieProject(corridor);
}

export function effectiveMarket(
  corridorId: string,
  context?: IntertieAccessContext,
) {
  const market = adjacentMarketForCorridor(corridorId);
  const access = allocation(corridorId, context);
  return market && access
    ? {
        ...market,
        availableSupplyW: Math.min(
          market.availableSupplyW,
          access.availableSupplyW,
        ),
        availableDemandW: access.availableDemandW,
      }
    : market;
}

/** The campaign buys the same physical project in the order year's dollars.
 * Keep capacity, embodied carbon and the separately indexed O&M base unchanged. */
export function corridorCapitalCost(
  cost: number,
  scenarioId: number | undefined,
  year: number,
) {
  return isLegacyCampaignScenario(scenarioId)
    ? cost * getCostTableDeflator(year)
    : cost;
}

/** Corridors that can be ordered this year: their path exists and has not been cut off. */
export function corridorsForGame(
  game: Pick<GameType, "scenarioId" | "location" | "customScenario"> &
    Partial<
      Pick<GameType, "multiplayer" | "utilityExpansion" | "regionalContracts">
    > & {
      date: Pick<GameType["date"], "year">;
    },
) {
  if (legacyAgreementMarketFor(game)) return [];
  if (game.multiplayer) {
    const starting =
      getScenario(game.scenarioId, game.customScenario)?.startingInterties ||
      [];
    return [
      ...(game.multiplayer.peers?.map((p) => p.corridor) ?? []),
      ...corridorsForLocation(game.location)
        .filter((c) => starting.includes(c.id))
        .map((c) => effectiveCorridor(c.id, accessContextForGame(game))!),
    ];
  }
  return corridorsForLocation(game.location)
    .filter(
      ({ id, buildCost }) =>
        buildCost > 0 && corridorOpenInYear(id, game.date.year),
    )
    .map((c) => {
      const project = effectiveCorridor(c.id, accessContextForGame(game))!;
      if (game.customScenario || !isLegacyCampaignScenario(game.scenarioId))
        return project;
      return {
        ...project,
        buildCost: corridorCapitalCost(
          project.buildCost,
          game.scenarioId,
          game.date.year,
        ),
      };
    });
}
