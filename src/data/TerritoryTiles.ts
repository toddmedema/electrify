import type {
  CitySizeType,
  TerrainType,
  TerritoryId,
  TerritoryTileId,
} from "../Types";
import type { TerritorySiteKind } from "./Territories";

/** One hex of a regional or co-op board. */
type TileBase = {
  /** Protected scenery, or the plot of an opening generator (also after sale). */
  landmark?: "protected" | "plant";
  landmarkCity?: string;
  landmarkPlantName?: string;
  id: TerritoryTileId;
  territoryId: TerritoryId;
  q: number;
  r: number;
  terrain: TerrainType;
  /** Urban land on the banks of a river channel. */
  urbanRiver?: true;
  /** Reciprocal physical links in HEX_NEIGHBORS order. Older maps infer links. */
  waterMask?: number;
  /** Downstream edge of a Hydro channel with a land bank at each abutment. */
  damOutlet?: number;
  /** Edges along the two land banks, in HEX_NEIGHBORS order. */
  damBankMask?: number;
  /** Open water joins narrowed to leave a bank beside a dam. */
  narrowWaterMask?: number;
  /** A narrow channel with no freshwater hydro or offshore project sites. */
  passageOnly?: true;
  /** Use the banked surface for a narrow coastal channel or lake city. */
  bankedWater?: true;
  /** A seasonal or brackish basin without hydro or offshore sites. */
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
        city: { size: CitySizeType; name?: string; municipal?: true };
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
