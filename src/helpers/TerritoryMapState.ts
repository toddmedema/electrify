import { reservoirCapacityAt } from "./Hydro";
import { isStorage } from "../Types";
import type {
  FacilityOperatingType,
  FuelNameType,
  TerritoryTileId,
  UtilityAcquisitionId,
  UtilityId,
} from "../Types";
import type { RegionalGroundClimate } from "../data/RegionalGeography";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import type { TileConnection } from "./TerritoryConnections";
import type { TileDisaster } from "./TerritoryDisasters";
export interface TileFacilityView {
  name: FacilityOperatingType["name"];
  fuel?: FuelNameType;
  resilience?: FacilityOperatingType["resilience"];
  peakW: number;
  peakWh?: number;
  yearsToBuildLeft: number;
  yearsToBuild?: number;
  /** Normalized fill for the map when this company belongs to another player. */
  reservoirLevel?: number;
}

function fillFraction(
  stored: number | undefined,
  capacity: number | undefined,
) {
  if (
    stored === undefined ||
    !Number.isFinite(stored) ||
    capacity === undefined ||
    !Number.isFinite(capacity) ||
    capacity <= 0
  )
    return undefined;
  return Math.max(0, Math.min(1, stored / capacity));
}

export function facilityReservoirLevel(
  facility: FacilityOperatingType,
  minute: number,
) {
  if (isStorage(facility))
    return facility.name === "Pumped Hydro"
      ? fillFraction(facility.currentWh, facility.peakWh)
      : undefined;
  return facility.fuel === "Hydro"
    ? (fillFraction(
        facility.reservoirWh,
        reservoirCapacityAt(facility, minute),
      ) ?? 0)
    : undefined;
}

/** Retained facility IDs are company-local; the map identifies them by physical position. */
export type TerritoryMapTileKey = TerritoryTileId;

export function territoryMapTileKey({
  id,
}: Pick<TerritoryTileDefinition, "id">): TerritoryMapTileKey {
  return id;
}

export interface TerritoryTileView {
  /** Exact shared projection, including refined openings. View only. */
  waterProjection?: import("../data/RegionalProjection").RegionalProjection;
  tile: TerritoryTileDefinition;
  groundClimate?: RegionalGroundClimate;
  /** The regional river's continuation outside the visible board, or null for a mapped source. */
  offMapRiverEdge?: number | null;
  ownerKey?: string;
  ownerName: string;
  owned: boolean;
  developed: boolean;
  connection?: TileConnection;
  facility?: TileFacilityView;
  operatingFacility?: FacilityOperatingType;
  reservoirSite?: boolean;
  /** A vacant, connected plot represented by the regional map. */
  buildSite?: boolean;
  connectable?: boolean;
  route?: import("./ConnectionRoutes").ConnectionRoute;
  acquisitionId?: UtilityAcquisitionId;
  /** The market utility whose city stands here: the home city or a competitor's town. */
  utilityId?: UtilityId;
  reserved?: boolean;
  visibilityDistance: 0 | 1 | 2 | 3;
  disaster?: TileDisaster;
}
