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

