import { TERRAIN_LABELS } from "../../data/TerrainLabels";
import { utilityOffer } from "../../helpers/Expansion";
import { facilityExpansionQuote } from "../../helpers/FacilityExpansion";
import type { TerritoryTileView } from "../../helpers/TerritoryMapState";
import type { GameType, UtilityAcquisitionId } from "../../Types";
import ConceptIcon from "../base/ConceptIcon";
import { useMoney } from "../base/CurrencyContext";
import type { FacilityDetailActions } from "../base/ExpandedFacilityDetails";
import {
  citySizeLabel,
  tileHasConstructionTechnology,
} from "../base/TerritoryTileFacts";
import {
  mapConnectionQuote,
  useTerritoryTilePurchases,
} from "../base/TerritoryTilePurchases";
import FacilityContextMenu, {
  type ContextMenuAction,
  facilityActionIcon,
} from "./FacilityContextMenu";
import type { MapTileMenuTarget } from "./TerritoryHexMap";

export default function TerritoryTileMenu({
  game,
  anchor,
  view,
  actions,
  busy,
  canAcquire,
  canBuyConnection,
  canOperateFacility,
  projectSite,
  onClose,
  onChooseSite,
  onBuild,
  onPlan,
  onExpand,
  onAcquire,
}: {
  game: GameType;
  anchor: MapTileMenuTarget | null;
  view?: TerritoryTileView;
  actions: FacilityDetailActions;
  busy: boolean;
  canAcquire: boolean;
  canBuyConnection: boolean;
  canOperateFacility: boolean;
  projectSite: boolean;
  onClose: () => void;
  onChooseSite: () => void;
  onBuild?: () => void;
  onPlan?: () => void;
  onExpand: () => void;
  onAcquire: (id: UtilityAcquisitionId) => void;
}) {
  const { formatMoneyConcise, formatPurchasePrice } = useMoney();
  const { availableCash, pendingIds, purchase } = useTerritoryTilePurchases();
  const tile = view?.tile;
  const facility = canOperateFacility ? view?.operatingFacility : undefined;
  const acquisitionId = view?.acquisitionId;
  const offer = acquisitionId ? utilityOffer(game, acquisitionId) : undefined;
  const quote =
    canBuyConnection && tile && view?.connectable
      ? mapConnectionQuote(game, tile.id)
      : undefined;
  const limit =
    facility && actions.onExpand
      ? facilityExpansionQuote(
          game,
          facility.id,
          (facility.peakWh ?? facility.peakW) + 1,
        )
      : undefined;
  const showBuild =
    !projectSite &&
    tile &&
    view?.owned &&
    view.developed &&
    !view.reserved &&
    !view.facility &&
    (view.buildSite ?? tileHasConstructionTechnology(tile));
  const planProject =
    !projectSite &&
    quote &&
    tile &&
    view &&
    !view.reserved &&
    !view.facility &&
    tileHasConstructionTechnology(tile)
      ? onPlan
      : undefined;
  const tileActions: ContextMenuAction[] = [];
  if (projectSite) {
    tileActions.push({
      label: "Choose site",
      icon: <ConceptIcon concept="build" fontSize="small" decorative />,
      disabled: busy,
      onSelect: onChooseSite,
    });
  }
  if (acquisitionId) {
    tileActions.push({
      label: offer
        ? `Acquire (${formatPurchasePrice(offer.equityPrice)})`
        : "Acquire",
      icon: <ConceptIcon concept="buy" fontSize="small" decorative />,
      disabled: busy || !canAcquire,
      onSelect: () => onAcquire(acquisitionId),
    });
  } else if (quote) {
    if (planProject) {
      tileActions.push({
        label: "Plan project here",
        icon: <ConceptIcon concept="build" fontSize="small" decorative />,
        disabled: busy || pendingIds.size > 0,
        onSelect: planProject,
      });
    }
    tileActions.push({
      label: `Connect (${formatPurchasePrice(quote.price)})`,
      detail:
        quote.price > availableCash
          ? `${formatMoneyConcise(quote.price - availableCash)} more cash needed.`
          : undefined,
      icon: <ConceptIcon concept="buy" fontSize="small" decorative />,
      disabled: busy || pendingIds.size > 0 || quote.price > availableCash,
      onSelect: () => void purchase(quote.tileId, quote.quoteKey),
    });
  }
  if (showBuild && onBuild) {
    tileActions.push({
      label: "Build",
      icon: <ConceptIcon concept="build" fontSize="small" decorative />,
      disabled: busy,
      onSelect: onBuild,
    });
  }
  const canCancelCapacity = !!(
    facility?.expansionInProgress && actions.onCancelExpansion
  );
  if (limit?.status === "ready" || canCancelCapacity) {
    tileActions.push({
      label: canCancelCapacity ? "Cancel capacity upgrade" : "Upgrade capacity",
      icon: canCancelCapacity ? (
        facilityActionIcon("cancelUpgrade", "small")
      ) : (
        <ConceptIcon concept="build" fontSize="small" decorative />
      ),
      disabled: busy,
      onSelect: onExpand,
    });
  }
  const caption =
    !tile || facility
      ? undefined
      : tile.city
        ? (tile.city.name ?? citySizeLabel(tile.city.size))
        : TERRAIN_LABELS[tile.terrain];
  return (
    <FacilityContextMenu
      game={game}
      target={
        anchor && tile
          ? {
              top: anchor.top,
              left: anchor.left,
              ids: facility ? [facility.id] : [],
            }
          : null
      }
      tileActions={tileActions}
      tileCaption={caption}
      onClose={onClose}
      onPause={actions.onPause}
      onTogglePause={actions.onTogglePause}
      onSell={actions.onSell}
      onRetrofit={actions.onRetrofit}
      onCancelRetrofit={actions.onCancelRetrofit}
    />
  );
}
