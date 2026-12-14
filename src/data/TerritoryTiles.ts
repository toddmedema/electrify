import type {
  CitySizeType,
  TerrainType,
  TerritoryId,
  TerritoryTileId,
} from "../Types";
import type { TerritorySiteKind } from "./Territories";

/** One hex of a regional or co-op board. */
type TileBase = {
  id: TerritoryTileId;
  territoryId: TerritoryId;
  q: number;
  r: number;
  terrain: TerrainType;
  /** Urban land on the banks of a river channel. */
  urbanRiver?: true;
  /** Reciprocal physical links in HEX_NEIGHBORS order. Older maps infer links. */
  waterMask?: number;
  /** A real marine channel below the scale of an offshore building parcel. */
  passageOnly?: true;
  /** A seasonally flooded basin has no reliable freshwater power. */
  seasonalLake?: true;
  /** Project plot supplied by the opening when the physical map lacks a native site. */
  schematicResource?: true;
  /** A permanent lake hex with no adjacent lake or ocean. */
  singleLake?: true;
};
/** A dam a starting grid traded for cash, which setup may put back on its old plot. */
export interface InheritedDam {
  hydroSiteId: string;
  maxPeakW: number;
}
export type TerritoryTileDefinition = TileBase &
  (
    | {
        city: { size: CitySizeType; name?: string };
        siteKind?: never;
        maxPeakW?: never;
        startingAssetId?: never;
        hydroSiteId?: never;
        inheritedDam?: never;
      }
    | {
        city?: never;
        siteKind: TerritorySiteKind;
        maxPeakW: number;
        startingAssetId?: string;
        hydroSiteId?: string;
        inheritedDam?: InheritedDam;
      }
  );
