import {
  facilityBuildYears,
  facilityConstructionReview,
} from "../../helpers/FacilityConstructionReview";
import { getTutorialStep } from "../../data/Scenarios";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import TerritoryBuildDestination, {
  useTerritoryBuildDestination,
  useTerritoryBuildTile,
  territoryBuildTileName,
  territoryName,
} from "../base/TerritoryBuildDestination";
import {
  hasTerritoryNetwork,
  territoryBuildAvailability,
} from "../../helpers/Territories";
import type { DateType, TerritoryId, TerritoryTileId } from "../../Types";
import {
  getTerritoryTile,
  getTerritoryTiles,
  territoryTilePowerLimit,
  tileSupportsFacilityTechnology,
} from "../../helpers/TerritoryTiles";
import { storageMaxPeakWh } from "../../data/FacilityCapacity";
import {
  catalogueLimitWatts,
  sizeContextLine,
} from "../../helpers/SiteLimitCopy";
import { useMoney } from "../base/CurrencyContext";
import { GameBuildCompleteContext } from "../base/GameWorkspaceContext";
import * as React from "react";
import {
  sameBuildQuote,
  useBuildAffordability,
  useBuildAffordabilityKey,
  useBuildCashReader,
  useBuildReviewDate,
} from "../base/useBuildCash";
import { useToolState, useToolScroll } from "../base/GameToolMemory";
import { Button, List, Typography } from "@mui/material";
import { getTimeFromTimeline } from "../../helpers/DateTime";
import { facilityLoanMonths, purchaseTerms } from "../../helpers/Financials";
import {
  floorToTwoSignificantDigits,
  formatNumber,
  formatWattHours,
  formatWatts,
} from "../../helpers/Format";
import { withTerritoryCatalogueLimits } from "../../helpers/ProjectBuild";
import {
  multiplayerAdjacentClaimQuotes,
  multiplayerBuildAvailability,
  multiplayerTerritoryTile,
  withMultiplayerProjectClaims,
} from "../../helpers/MultiplayerTerritory";
import { STORAGE } from "../../data/Facilities";
import { MANUAL_ENTRY } from "../base/ManualEntries";
import BuildDetails, { BuildDetailRow } from "../base/BuildDetails";
import type { BuildPreviewComparison } from "../base/BuildPreviewComparison";
import BuildOptionCard from "../base/BuildOptionCard";
import {
  averageBuildSize,
  buildSizeOptions,
  buildSliderBounds,
  largestAffordableBuildSize,
  sliderTickToW,
  wToSliderTick,
} from "../../helpers/BuildSizing";
import { BuildCashWarning } from "../base/PurchaseReviewDialog";
import {
  getBuildAvailability,
  getSiteInventory,
} from "../base/BuildAvailability";
import BuildPurchaseReviewDialog, {
  finishBuildReview,
  type FacilityPurchaseSubmission,
} from "../base/BuildPurchaseReviewDialog";
import BuildMetric from "../base/BuildMetric";
import {
  formatLargeMassValueConcise,
  largeMassUnit,
} from "../../helpers/Units";
import { useUnits } from "../base/UnitsContext";
import ConstructionBuildHeader from "../base/ConstructionBuildHeader";
import useBuildRowReveal from "../base/useBuildRowReveal";
import { GameType, LocationType, StorageShoppingType } from "../../Types";

function storageBuildSummary(storage: StorageShoppingType): string {
  switch (storage.name) {
    case "Battery":
      return "Fast response, four hours of power";
    case "Iron-Air Battery":
      return "100 hours of power; low charging efficiency";
    case "Pumped Hydro":
      return "Reservoir storage; slow to build";
    default:
      return storage.description;
  }
}

interface StorageBuildItemProps {
  /** Expanded canonical card without purchasing controls or dialogs. */
  preview?: boolean;
  previewSiteIssue?: string;
  previewComparison?: BuildPreviewComparison;
  game: GameType;
  cash: number;
  interestRate: number;
  location?: LocationType;
  storage: StorageShoppingType;
  sharedMaxTick?: number;
  onResetSize?: () => void;
  quoteCost?: (size: number) => number;
  minimumBuildCost: number;
  territoryAvailability?: ReturnType<typeof territoryBuildAvailability>;
  territoryId?: TerritoryId;
  tileId?: TerritoryTileId;
  lockedTile?: boolean;
  onUseMaxSize: (peakWh: number) => void;
  onBuild: (
    financed: boolean,
    reviewDate?: DateType,
  ) => FacilityPurchaseSubmission;
  onBuilt?: () => void;
  onPickSite?: () => void;
  reviewAtSelectedSite?: boolean;
}

export function StorageBuildItem(
  props: StorageBuildItemProps,
): React.JSX.Element {
  const { formatMoneyConcise, formatPurchasePrice } = useMoney();
  const { storage, cash } = props;
  // The catalog key also identifies facilities in saves and mods.
  const displayName =
    storage.name === "Battery" ? "Lithium Battery" : storage.name;
  const units = useUnits();
  const [open, setOpen] = React.useState(false);
  const reviewDate = useBuildReviewDate(
    props.game,
    facilityBuildYears(props.game, storage),
    open,
  );
  const startingGrid = !!props.game?.multiplayer?.buildingStartingGrid;
  const { amountDue: downpayment } = purchaseTerms(
    storage.buildCost,
    !startingGrid,
    props.interestRate,
  );
  const affordable = useBuildAffordability(cash, downpayment);
  const minimumAffordable = useBuildAffordability(
    cash,
    purchaseTerms(
      props.minimumBuildCost ?? Infinity,
      !startingGrid,
      props.interestRate,
    ).amountDue,
  );
  const sizeBuildable = props.storage.peakWh <= props.storage.maxPeakWh;
  const maxSizeWh = floorToTwoSignificantDigits(
    Math.min(
      storage.maxPeakWh,
      props.territoryAvailability
        ? (props.territoryAvailability.maxPeakW * storage.peakWh) /
            storage.peakW
        : Infinity,
    ),
  );
  const pickingSite = !!props.onPickSite;
  const showSelectSite = pickingSite && !props.reviewAtSelectedSite;
  const canPlanConnection =
    pickingSite && props.game && hasTerritoryNetwork(props.game);
  const generalAvailability = getBuildAvailability({
    name: storage.name,
    description: storage.description,
    available: storage.available,
    sizeBuildable,
    maxSizeLabel: formatWattHours(maxSizeWh),
    location: props.location,
    viableLocationsRemaining: storage.viableLocationsRemaining,
  });
  const buildable = canPlanConnection
    ? sizeBuildable && maxSizeWh > 0
    : generalAvailability.buildable &&
      (props.territoryAvailability?.buildable ?? true);
  const secondaryText = canPlanConnection
    ? maxSizeWh <= 0
      ? "No suitable sites currently available."
      : sizeBuildable
        ? undefined
        : "Lower storage capacity to select a site."
    : props.territoryAvailability && !props.territoryAvailability.buildable
      ? props.territoryAvailability.reason
      : generalAvailability.secondaryText;
  const tile = props.game?.multiplayer?.territorial
    ? multiplayerTerritoryTile(props.game, props.tileId)
    : getTerritoryTile(props.tileId);
  const quoteLargerSize =
    buildable &&
    !props.preview &&
    storage.peakWh < maxSizeWh &&
    wToSliderTick(maxSizeWh) > (props.sharedMaxTick ?? Infinity) &&
    props.quoteCost;
  const maxAffordable = useBuildAffordability(
    cash,
    quoteLargerSize && !pickingSite
      ? purchaseTerms(
          quoteLargerSize(maxSizeWh),
          !startingGrid,
          props.interestRate,
        ).amountDue
      : Infinity,
  );
  const offerMaxSize =
    (!tile || tileSupportsFacilityTechnology(tile, storage)) &&
    ((pickingSite && !sizeBuildable && maxSizeWh > 0) ||
      (quoteLargerSize && (pickingSite || maxAffordable)) ||
      generalAvailability.offerMaxSize ||
      (props.territoryAvailability &&
        storage.peakWh > maxSizeWh &&
        maxSizeWh > 0));
  const sites = pickingSite
    ? undefined
    : getSiteInventory(
        storage.name,
        props.location,
        storage.viableLocationsRemaining,
      );
  const shortfall =
    !pickingSite && !affordable ? (
      <BuildCashWarning
        cash={cash}
        downpayment={downpayment}
        cashOnly={startingGrid}
      />
    ) : undefined;
  const buildSubtitle = (buildable && shortfall) || secondaryText;
  const offerAffordableSize = buildable && !!shortfall && minimumAffordable;
  const buildTileId = props.tileId ?? props.territoryAvailability?.tileId;
  const buildLocation = [
    props.territoryId && territoryName(props.territoryId),
    buildTileId && territoryBuildTileName(buildTileId, props.game, storage),
  ]
    .filter(Boolean)
    .join(" · ");

  const openReview = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    if (props.onPickSite) props.onPickSite();
    else setOpen(true);
  };

  if (
    !props.preview &&
    tile &&
    !tileSupportsFacilityTechnology(tile, storage)
  ) {
    return (
      <BuildOptionCard
        className="storageBuildOption"
        name={displayName}
        iconSrc={`/images/${storage.name.toLowerCase()}.svg`}
        context="Not buildable on this tile"
      />
    );
  }

  const selectedTile = props.tileId ? tile : undefined;
  const hours = storage.peakW > 0 ? storage.peakWh / storage.peakW : 0;
  const technologyLimit = storageMaxPeakWh(storage.name, props.game.date.year);
  const siteWattsLimits =
    props.territoryAvailability?.openLimitW ??
    (hasTerritoryNetwork(props.game)
      ? catalogueLimitWatts(getTerritoryTiles(props.game), storage)
      : []);
  const siteLimits = siteWattsLimits.map((watts) => watts * hours);
  const bestSite = siteLimits.reduce((best, limit) => Math.max(best, limit), 0);
  const siteWatts = selectedTile
    ? territoryTilePowerLimit(selectedTile, storage)
    : undefined;
  const sizeContext =
    props.territoryAvailability || siteLimits.length > 0
      ? sizeContextLine({
          shown: selectedTile
            ? maxSizeWh
            : floorToTwoSignificantDigits(
                Math.min(technologyLimit, bestSite || technologyLimit),
              ),
          technologyLimit,
          siteLimits: selectedTile ? [] : siteLimits,
          terrain: selectedTile?.terrain,
          siteLimit:
            siteWatts !== undefined && hours > 0
              ? siteWatts * hours
              : undefined,
          format: formatWattHours,
        })
      : undefined;

  const comparison = props.previewComparison?.markers;
  const dischargePower = (
    <BuildMetric
      asDetailRow={props.preview}
      label="Discharge power"
      entry={MANUAL_ENTRY.POWER_AND_ENERGY}
      value={formatWatts(storage.peakW)}
      comparison={comparison?.dischargePower}
    />
  );
  const metrics = (
    <>
      {!props.preview && dischargePower}
      <BuildMetric
        asDetailRow={props.preview}
        label="Build cost"
        entry={MANUAL_ENTRY.TOTAL_COST_OF_ENERGY}
        value={formatPurchasePrice(storage.buildCost)}
        comparison={comparison?.buildCost}
        note={pickingSite ? "Before site costs" : undefined}
      />
      <BuildMetric
        asDetailRow={props.preview}
        label="Build time"
        entry={MANUAL_ENTRY.HOW_TO_PLAY}
        value={
          startingGrid
            ? "Instant"
            : `${Math.round(storage.yearsToBuild * 12)} mo`
        }
        comparison={startingGrid ? undefined : comparison?.buildTime}
      />
      {props.preview && dischargePower}
      <BuildMetric
        asDetailRow={props.preview}
        label={props.preview ? "Duration at full power" : "At full power"}
        entry={MANUAL_ENTRY.POWER_AND_ENERGY}
        value={`${formatNumber(storage.peakWh / storage.peakW)} hr`}
        comparison={comparison?.duration}
      />
      <BuildMetric
        asDetailRow={props.preview}
        label={props.preview ? "Round-trip efficiency" : "Efficiency"}
        entry={MANUAL_ENTRY.ROUND_TRIP_EFFICIENCY}
        value={`${Math.round(storage.roundTripEfficiency * 100)}%`}
        comparison={comparison?.efficiency}
      />
    </>
  );

  return (
    <BuildOptionCard
      className="storageBuildOption"
      name={displayName}
      iconSrc={`/images/${storage.name.toLowerCase()}.svg`}
      preview={props.preview}
      previewSummary={
        props.preview && (
          <BuildDetails label="storage properties">{metrics}</BuildDetails>
        )
      }
      description={props.preview ? storage.description : undefined}
      review={
        props.preview
          ? undefined
          : {
              pickSite: showSelectSite,
              ariaLabel: showSelectSite
                ? `Select site for ${displayName}`
                : `Review purchase of ${displayName}`,
              disabled: !!shortfall || !buildable,
              onClick: openReview,
            }
      }
      onResetSize={props.onResetSize}
      sizeAction={
        (offerMaxSize || offerAffordableSize) &&
        (offerAffordableSize || storage.peakWh !== maxSizeWh) && (
          <Button
            size="small"
            aria-label={
              pickingSite ? `Use max size for ${displayName}` : undefined
            }
            onClick={() => props.onUseMaxSize(maxSizeWh)}
          >
            Use max size
          </Button>
        )
      }
      context={sizeContext}
      summary={
        !props.preview && (
          <Typography
            className="buildOptionDescription"
            variant="body2"
            color="textSecondary"
          >
            {storageBuildSummary(storage)}
          </Typography>
        )
      }
      warning={
        props.previewSiteIssue ??
        (!buildable || shortfall ? buildSubtitle : undefined)
      }
      metrics={props.preview ? undefined : metrics}
      details={
        <BuildDetails
          label={
            props.preview ? "advanced storage properties" : "storage properties"
          }
        >
          <BuildDetailRow
            label={props.preview ? "Fixed operating cost" : "Fixed"}
            value={`${formatMoneyConcise(storage.annualOperatingCost)}/yr`}
            entry={MANUAL_ENTRY.OPERATING_COSTS}
          />
          <BuildDetailRow
            label="Ramp up/down time"
            value={`${storage.spinMinutes} min`}
            entry={MANUAL_ENTRY.RAMP_RATE}
          />
          <BuildDetailRow
            label="Accounting lifetime"
            value={`${storage.lifespanYears} years`}
            entry={MANUAL_ENTRY.ACCOUNTING_LIFETIME}
          />
          <BuildDetailRow
            label="Stored energy lost per hour"
            value={`${formatNumber(storage.hourlyLoss * 100)}%`}
            entry={MANUAL_ENTRY.ROUND_TRIP_EFFICIENCY}
          />
          {!startingGrid && (
            <BuildDetailRow
              label="Construction emissions"
              value={`${formatLargeMassValueConcise(
                (storage.constructionKgco2ePerWh || 0) * storage.peakWh,
                units,
              )} ${largeMassUnit(units)}`}
              entry={MANUAL_ENTRY.EMISSIONS}
            />
          )}
        </BuildDetails>
      }
    >
      <BuildPurchaseReviewDialog
        game={props.game}
        facility={storage}
        territoryId={props.territoryId}
        tileId={buildTileId}
        open={open}
        onClose={() => setOpen(false)}
        title={`Build ${formatWattHours(storage.peakWh)} ${displayName}?`}
        preface={
          props.territoryId &&
          !props.lockedTile && (
            <Typography sx={{ px: 2, mb: 2 }}>
              {buildLocation ? `Build in ${buildLocation}. ` : ""}Storage
              charges from and supplies your company power pool.
            </Typography>
          )
        }
        cash={cash}
        buildCost={storage.buildCost}
        interestRate={props.interestRate}
        loanMonths={facilityLoanMonths(storage.lifespanYears)}
        cashDisabled={!buildable}
        loanDisabled={!buildable}
        upkeepPerMonth={storage.annualOperatingCost / 12}
        upkeepDetail={
          startingGrid ? "Plus charging." : "Plus charging and loan payments."
        }
        onlineInMonths={Math.round(storage.yearsToBuild * 12)}
        onPurchase={(financed) =>
          finishBuildReview(props.onBuild(financed, reviewDate), () => {
            setOpen(false);
            props.onBuilt?.();
          })
        }
        extraFacts={[
          {
            concept: "storage",
            label: "Energy storage",
            value: formatWattHours(storage.peakWh),
          },
          {
            concept: "supply",
            label: "Charge/discharge rate",
            value: formatWatts(storage.peakW),
          },
          {
            concept: "supply",
            label: "Efficiency",
            value: `${Math.round(storage.roundTripEfficiency * 100)}%`,
          },
          ...(sites && !props.lockedTile
            ? [
                {
                  concept: "build" as const,
                  label: "Project site",
                  value:
                    sites.remaining === 1
                      ? "Uses your last site"
                      : `Leaves ${sites.remaining - 1} of ${sites.total}`,
                  detail: "Each project takes one site, whatever its size.",
                },
              ]
            : []),
        ]}
      />
    </BuildOptionCard>
  );
}

type StorageSortKey = "buildCost" | "yearsToBuild";

const sortOptions: ReadonlyArray<readonly [StorageSortKey, string]> = [
  ["buildCost", "Build cost"],
  ["yearsToBuild", "Build time"],
];

function valueLabelFormat(x: number) {
  return formatWattHours(sliderTickToW(x));
}

export interface StateProps {
  game: GameType;
}

export interface DispatchProps {
  onBuildStorage: (
    storage: StorageShoppingType,
    financed: boolean,
    territoryId: TerritoryId | undefined,
    tileId: TerritoryTileId | undefined,
    reviewKey: string,
  ) => FacilityPurchaseSubmission;
  onBack: () => void;
  onSizeCommit?: (wattHours: number) => void;
}

export type Props = StateProps &
  DispatchProps & {
    lockedTileId?: TerritoryTileId;
    buildGuide?: TutorialBuildGuide;
    reviewAtSelectedSite?: boolean;
    onPickSite?: (facility: StorageShoppingType) => void;
  };

function StorageBuildDialog(props: Props): React.JSX.Element {
  const completeBuild = React.useContext(GameBuildCompleteContext);
  const { game, onBack } = props;
  const [rememberedTerritoryId, setTerritoryId] =
    useTerritoryBuildDestination();
  const [rememberedTileId, setTileId] = useTerritoryBuildTile();
  const territorial = !!game.multiplayer?.territorial;
  const tileId =
    props.lockedTileId ?? (territorial ? undefined : rememberedTileId);
  const territoryId =
    (props.lockedTileId
      ? getTerritoryTile(props.lockedTileId)?.territoryId
      : undefined) ?? rememberedTerritoryId;
  const { onPickSite, buildGuide } = props;
  const planningGame =
    onPickSite && territorial
      ? withMultiplayerProjectClaims(game, multiplayerAdjacentClaimQuotes(game))
      : game;
  const territoryNetwork = hasTerritoryNetwork(game) && !onPickSite;
  const memoryKey = onPickSite ? "project.storage" : "storage";
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  const readCash = useBuildCashReader(now?.cash ?? 0);
  const startingGrid = !!game.multiplayer?.buildingStartingGrid;
  const listRef = useToolScroll<HTMLUListElement>(`${memoryKey}.scroll`);
  const revealResizedRow = useBuildRowReveal(listRef);
  const baseMinTick = 4;
  const baseMaxTick = 37;
  const baseClampSizeTick = (tick: number) =>
    Math.max(baseMinTick, Math.min(baseMaxTick, tick));
  const [sliderTick, setSliderTick] = useToolState<number>(
    `${memoryKey}.size`,
    () =>
      onPickSite
        ? 18
        : baseClampSizeTick(
            wToSliderTick(averageBuildSize(game.facilities, true)),
          ),
  );
  // A generation or menu change can keep this tool's saved choice outside the narrowed range.
  const baseShownTick = baseClampSizeTick(sliderTick);
  const [exactSizes, setExactSizes] = useToolState<Record<string, number>>(
    `${memoryKey}.exactSizes`,
    {},
  );
  const [preferredSort, setSort] = useToolState<StorageSortKey>(
    `${memoryKey}.sort`,
    "buildCost",
  );

  const cash = now?.cash ?? 0;
  const quoteStorage = (peakWh: number) =>
    STORAGE(
      planningGame,
      peakWh,
      onPickSite ? undefined : tileId,
      territoryNetwork ? territoryId : undefined,
    );
  const costAtSize = (name: string, capacity: number) => {
    const candidate = quoteStorage(capacity).find(
      (item) => item.name === name,
    )!;
    return candidate.buildCost;
  };
  const quoteMenu = (size: number) =>
    quoteStorage(size)
      .filter(({ name }) => !buildGuide || name === buildGuide.name)
      .map((candidate) =>
        !buildGuide && exactSizes[candidate.name] !== undefined
          ? quoteStorage(exactSizes[candidate.name]).find(
              (resized) => resized.name === candidate.name,
            ) || candidate
          : candidate,
      );
  // The slider resizes the whole catalog, so its range covers what the menu can actually
  // build: the top is the smallest technology maximum, the bottom 1% of the current demand.
  const optionsQuote = quoteMenu(
    buildGuide?.size ?? sliderTickToW(baseShownTick),
  );
  const { minTick, maxTick } = buildSliderBounds(
    { minTick: baseMinTick, maxTick: baseMaxTick },
    now?.demandW,
    optionsQuote.map((candidate) => ({
      available: candidate.available,
      maxSize: candidate.maxPeakWh,
      viableLocationsRemaining: candidate.viableLocationsRemaining,
    })),
  );
  const clampSizeTick = (tick: number) =>
    Math.max(minTick, Math.min(maxTick, tick));
  const shownSliderTick = clampSizeTick(sliderTick);
  const sizedStorage =
    !buildGuide && shownSliderTick !== baseShownTick
      ? quoteMenu(sliderTickToW(shownSliderTick))
      : optionsQuote;
  // A saved choice can sit outside the narrowed range; persist the clamped one so the
  // catalog keeps quoting a size every option can build.
  React.useEffect(() => {
    if (sliderTick !== shownSliderTick) setSliderTick(shownSliderTick);
  }, [sliderTick, shownSliderTick, setSliderTick]);
  const minimumStorage = quoteStorage(sliderTickToW(minTick));
  const storage = onPickSite
    ? withTerritoryCatalogueLimits(game, sizedStorage)
    : sizedStorage;
  const territoryAvailabilityByName = new Map(
    storage.map((candidate) => [
      candidate.name,
      territorial
        ? multiplayerBuildAvailability(planningGame, candidate, tileId)
        : territoryNetwork
          ? territoryBuildAvailability(game, candidate, territoryId, tileId)
          : undefined,
    ]),
  );
  const affordability = useBuildAffordabilityKey(
    cash,
    storage.map(
      (candidate) =>
        purchaseTerms(candidate.buildCost, !startingGrid, game.interestRate)
          .amountDue,
    ),
  );
  const canReviewByName = new Map(
    storage.map((candidate, index) => [
      candidate.name,
      onPickSite
        ? candidate.peakWh <= candidate.maxPeakWh
        : getBuildAvailability({
            name: candidate.name,
            description: candidate.description,
            available: candidate.available,
            sizeBuildable: candidate.peakWh <= candidate.maxPeakWh,
            maxSizeLabel: undefined,
            location: game.location,
            viableLocationsRemaining: candidate.viableLocationsRemaining,
          }).buildable &&
          (territoryAvailabilityByName.get(candidate.name)?.buildable ??
            true) &&
          affordability[index] === "1",
    ]),
  );
  const sort =
    startingGrid && preferredSort === "yearsToBuild"
      ? "buildCost"
      : preferredSort;
  storage.sort(
    (a, b) =>
      Number(canReviewByName.get(b.name)) -
        Number(canReviewByName.get(a.name)) || a[sort] - b[sort],
  );

  if (!now) return <span />;

  return (
    <div className="flexContainer screenCatalog">
      {territoryNetwork && !props.lockedTileId && (
        <TerritoryBuildDestination
          game={game}
          value={territoryId}
          onChange={setTerritoryId}
          tileId={tileId}
          onTileChange={setTileId}
        />
      )}
      {!buildGuide && (
        <ConstructionBuildHeader
          capacity={valueLabelFormat(shownSliderTick)}
          capacityLabel={onPickSite ? "Storage capacity" : undefined}
          sliderValue={shownSliderTick}
          sliderValueText={valueLabelFormat}
          sliderMin={minTick}
          sliderMax={maxTick}
          sort={sort}
          sortOptions={
            startingGrid
              ? sortOptions.filter(([key]) => key !== "yearsToBuild")
              : sortOptions
          }
          onSliderChange={(value) => {
            setSliderTick(value);
            setExactSizes({});
          }}
          onSliderCommit={
            getTutorialStep(game)?.phase === "STORAGE_ENERGY"
              ? (tick) => props.onSizeCommit?.(sliderTickToW(tick))
              : undefined
          }
          onSortChange={(value) => setSort(value as StorageSortKey)}
        />
      )}
      {storage.length === 0 && (
        <Typography role="status" sx={{ px: 2, py: 2 }}>
          No storage projects available in {game.date.year} in{" "}
          {game.location.name}.
        </Typography>
      )}
      <List ref={listRef} dense className="scrollable cardList">
        {storage.map((g: StorageShoppingType) => (
          <StorageBuildItem
            lockedTile={!!props.lockedTileId}
            game={game}
            storage={g}
            territoryId={territoryNetwork ? territoryId : undefined}
            tileId={onPickSite ? undefined : tileId}
            territoryAvailability={territoryAvailabilityByName.get(g.name)}
            key={g.name}
            cash={cash}
            sharedMaxTick={buildGuide ? undefined : maxTick}
            onResetSize={
              !buildGuide &&
              minTick === maxTick &&
              g.peakWh !== sliderTickToW(maxTick) &&
              exactSizes[g.name] !== undefined
                ? () => {
                    setExactSizes((sizes) => {
                      const next = { ...sizes };
                      delete next[g.name];
                      return next;
                    });
                  }
                : undefined
            }
            quoteCost={(capacity) => costAtSize(g.name, capacity)}
            minimumBuildCost={
              minimumStorage.find((item) => item.name === g.name)!.buildCost
            }
            onPickSite={onPickSite && (() => onPickSite(g))}
            reviewAtSelectedSite={props.reviewAtSelectedSite}
            onUseMaxSize={(peakWh) => {
              const size =
                (onPickSite
                  ? undefined
                  : largestAffordableBuildSize(
                      buildSizeOptions(minTick, maxTick, peakWh),
                      readCash(),
                      (capacity) => costAtSize(g.name, capacity),
                      startingGrid,
                    )) ?? peakWh;
              revealResizedRow(
                g.name === "Battery" ? "Lithium Battery" : g.name,
              );
              if (size <= sliderTickToW(maxTick))
                setSliderTick(clampSizeTick(wToSliderTick(size)));
              setExactSizes((sizes) => ({ ...sizes, [g.name]: size }));
            }}
            interestRate={game.interestRate}
            location={game.location}
            onBuild={(financed, reviewDate) => {
              const site =
                tileId ?? territoryAvailabilityByName.get(g.name)?.tileId;
              return props.onBuildStorage(
                g,
                financed,
                territoryNetwork ? territoryId : undefined,
                site,
                facilityConstructionReview(
                  { ...game, date: reviewDate ?? game.date },
                  g,
                  financed,
                  site,
                ).key,
              );
            }}
            onBuilt={completeBuild ?? onBack}
          />
        ))}
      </List>
    </div>
  );
}

export default React.memo(StorageBuildDialog, sameBuildQuote);
