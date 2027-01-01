import { buildPreviewDescriptions } from "../base/BuildPreviewDescriptions";
import {
  facilityBuildYears,
  facilityConstructionReview,
} from "../../helpers/FacilityConstructionReview";
import { getTutorialStep } from "../../data/Scenarios";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import type { DateType, TerritoryId, TerritoryTileId } from "../../Types";
import {
  territoryTilePowerLimit,
  tileSupportsFacilityTechnology,
} from "../../helpers/TerritoryTiles";
import { storageMaxPeakWh } from "../../data/FacilityCapacity";
import { facilityColor } from "../../Theme";
import { sizeContextLine } from "../../helpers/SiteLimitCopy";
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
import {
  useBuildSize,
  useToolState,
  useToolScroll,
} from "../base/GameToolMemory";
import { Button, List, Typography } from "@mui/material";
import { getTimeFromTimeline } from "../../helpers/DateTime";
import { facilityLoanMonths, purchaseTerms } from "../../helpers/Financials";
import {
  floorToTwoSignificantDigits,
  formatWattHours,
  formatWatts,
} from "../../helpers/Format";
import {
  formatSummaryNumber,
  formatSummaryWatts,
} from "../../helpers/SummaryFormat";
import {
  multiplayerBuildAvailability,
  multiplayerTerritoryTile,
} from "../../helpers/MultiplayerTerritory";
import { STORAGE } from "../../data/Facilities";
import { MANUAL_ENTRY } from "../base/ManualEntries";
import BuildDetails, { BuildDetailRow } from "../base/BuildDetails";
import type { BuildPreviewComparison } from "../base/BuildPreviewComparison";
import BuildOptionCard from "../base/BuildOptionCard";
import {
  STORAGE_SLIDER_BOUNDS,
  averageBuildSize,
  buildSizeOptions,
  largestAffordableBuildSize,
  sliderTickToW,
  wToSliderTick,
} from "../../helpers/BuildSizing";
import { BuildCashWarning } from "../base/PurchaseReviewDialog";
import {
  catalogueSlider,
  NO_SITES,
  noBuildSites,
  catalogueSiteAvailability,
  projectCatalogueGame,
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
  territoryAvailability?: ReturnType<typeof multiplayerBuildAvailability>;
  tileId?: TerritoryTileId;
  onUseMaxSize: (peakWh: number) => void;
  onBuild: (
    financed: boolean,
    reviewDate?: DateType,
  ) => FacilityPurchaseSubmission;
  onBuilt?: () => void;
  onPickSite?: () => void;
}

export function StorageBuildItem(
  props: StorageBuildItemProps,
): React.JSX.Element {
  const { formatSummaryMoney } = useMoney();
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
  const showSelectSite = pickingSite && props.tileId === undefined;
  const generalAvailability = getBuildAvailability({
    name: storage.name,
    description: storage.description,
    available: storage.available,
    sizeBuildable,
    maxSizeLabel: formatWattHours(maxSizeWh),
    location: props.location,
    viableLocationsRemaining: storage.viableLocationsRemaining,
  });
  const buildable =
    generalAvailability.buildable &&
    (props.territoryAvailability?.buildable ?? true);
  const secondaryText =
    props.territoryAvailability && !props.territoryAvailability.buildable
      ? props.territoryAvailability.reason
      : generalAvailability.secondaryText;
  const tile = props.game?.multiplayer?.territorial
    ? multiplayerTerritoryTile(props.game, props.tileId)
    : undefined;
  const quoteLargerSize =
    buildable &&
    !props.preview &&
    storage.peakWh < maxSizeWh &&
    props.sharedMaxTick !== undefined &&
    (pickingSite
      ? maxSizeWh > sliderTickToW(props.sharedMaxTick)
      : wToSliderTick(maxSizeWh) > props.sharedMaxTick) &&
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
    (props.tileId === undefined ||
      props.territoryAvailability?.maxPeakW !== 0) &&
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

  const openReview = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    if (props.onPickSite) props.onPickSite();
    else setOpen(true);
  };

  if (
    !props.preview &&
    ((tile && !tileSupportsFacilityTechnology(tile, storage)) ||
      noBuildSites(storage, props.territoryAvailability))
  ) {
    return (
      <BuildOptionCard
        className="storageBuildOption"
        name={displayName}
        iconSrc={`/images/${storage.name.toLowerCase()}.svg`}
        context={NO_SITES}
      />
    );
  }

  const selectedTile = props.tileId ? tile : undefined;
  const hours = storage.peakW > 0 ? storage.peakWh / storage.peakW : 0;
  const technologyLimit = storageMaxPeakWh(storage.name, props.game.date.year);
  const siteWattsLimits = props.territoryAvailability?.openLimitW ?? [];
  const siteLimits = siteWattsLimits.map((watts) => watts * hours);
  const bestSite = siteLimits.reduce((best, limit) => Math.max(best, limit), 0);
  const siteWatts = selectedTile
    ? territoryTilePowerLimit(selectedTile, storage)
    : undefined;
  const sizeContext =
    offerMaxSize && (props.territoryAvailability || siteLimits.length > 0)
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
      value={formatSummaryWatts(storage.peakW)}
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
        value={formatSummaryMoney(storage.buildCost)}
        comparison={comparison?.buildCost}
        note={showSelectSite ? "Before site costs" : undefined}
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
        value={`${formatSummaryNumber(storage.peakWh / storage.peakW)} hr`}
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
      facilityAccent={facilityColor()}
      preview={props.preview}
      previewSummary={
        props.preview && (
          <BuildDetails label="storage properties">{metrics}</BuildDetails>
        )
      }
      description={
        props.preview ? buildPreviewDescriptions[storage.name] : undefined
      }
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
        <>
          <Typography
            className="buildOptionContext"
            variant="body2"
            color="textSecondary"
          >
            {storage.description}
          </Typography>
          <BuildDetails
            label={
              props.preview
                ? "advanced storage properties"
                : "storage properties"
            }
          >
            <BuildDetailRow
              label="Fixed cost"
              value={`${formatSummaryMoney(storage.annualOperatingCost)}/yr`}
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
              value={`${formatSummaryNumber(storage.hourlyLoss * 100)}%`}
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
        </>
      }
    >
      <BuildPurchaseReviewDialog
        game={props.game}
        facility={storage}
        tileId={buildTileId}
        open={open}
        onClose={() => setOpen(false)}
        title={`Build ${formatWattHours(storage.peakWh)} ${displayName}?`}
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
          ...(sites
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
    buildGuide?: TutorialBuildGuide;
    tileId?: TerritoryTileId;
    onPickSite?: (facility: StorageShoppingType) => void;
  };

function StorageBuildDialog(props: Props): React.JSX.Element {
  const completeBuild = React.useContext(GameBuildCompleteContext);
  const { game, onBack } = props;
  const { onPickSite, buildGuide, tileId } = props;
  const planningGame = onPickSite ? projectCatalogueGame(game, tileId) : game;

  const siteAvailability = catalogueSiteAvailability(planningGame, tileId);
  const memoryKey = onPickSite ? "project.storage" : "storage";
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  const readCash = useBuildCashReader(now?.cash ?? 0);
  const startingGrid = !!game.multiplayer?.buildingStartingGrid;
  const listRef = useToolScroll<HTMLUListElement>(`${memoryKey}.scroll`);
  const revealResizedRow = useBuildRowReveal(listRef);
  const baseClampSizeTick = (tick: number) =>
    Math.max(STORAGE_SLIDER_BOUNDS.minTick, tick);
  const [sliderTick, setSliderTick, exactSizes, setExactSizes] = useBuildSize(
    memoryKey,
    () =>
      onPickSite
        ? 18
        : baseClampSizeTick(
            wToSliderTick(averageBuildSize(game.facilities, true)),
          ),
    tileId,
  );
  // A generation or menu change can keep this tool's saved choice outside the narrowed range.
  const baseShownTick = baseClampSizeTick(sliderTick);
  const [preferredSort, setSort] = useToolState<StorageSortKey>(
    `${memoryKey}.sort`,
    "buildCost",
  );

  const cash = now?.cash ?? 0;
  const quoteStorage = (peakWh: number) =>
    STORAGE(planningGame, peakWh, tileId);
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
  const optionsQuote = quoteMenu(
    buildGuide?.size ?? sliderTickToW(baseShownTick),
  );
  const { minTick, maxTick, sharedMaxTick, sizeAt } = catalogueSlider(
    optionsQuote,
    siteAvailability,
    STORAGE_SLIDER_BOUNDS,
    now?.demandW,
  );
  const valueLabelFormat = (tick: number) => formatWattHours(sizeAt(tick));
  const clampSizeTick = (tick: number) =>
    Math.max(minTick, Math.min(maxTick, tick));
  // A narrower menu may limit the quote without changing the player's preferred size.
  const shownSliderTick = clampSizeTick(sliderTick);
  const storage =
    !buildGuide && sizeAt(shownSliderTick) !== sliderTickToW(baseShownTick)
      ? quoteMenu(sizeAt(shownSliderTick))
      : optionsQuote;
  const minimumStorage = quoteStorage(sizeAt(minTick));
  const territoryAvailabilityByName = new Map(
    storage.map((candidate) => [candidate.name, siteAvailability(candidate)]),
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
        ? candidate.peakWh <= candidate.maxPeakWh &&
          (tileId === undefined ||
            (territoryAvailabilityByName.get(candidate.name)?.buildable ??
              true))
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
      Number(noBuildSites(a, territoryAvailabilityByName.get(a.name))) -
        Number(noBuildSites(b, territoryAvailabilityByName.get(b.name))) ||
      Number(canReviewByName.get(b.name)) -
        Number(canReviewByName.get(a.name)) ||
      a[sort] - b[sort],
  );

  if (!now) return <span />;

  return (
    <div className="flexContainer screenCatalog">
      {!buildGuide && storage.length > 0 && (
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
          }}
          onSliderCommit={
            getTutorialStep(game)?.phase === "STORAGE_ENERGY"
              ? (tick) => props.onSizeCommit?.(sizeAt(tick))
              : undefined
          }
          onSortChange={(value) => setSort(value as StorageSortKey)}
        />
      )}
      {storage.length === 0 && (
        <Typography role="status" sx={{ px: 2, py: 2 }}>
          {buildGuide
            ? "This storage project is unavailable."
            : `Try Generators while storage is unavailable in ${game.location.name} (${game.date.year}).`}
        </Typography>
      )}
      <List ref={listRef} dense className="scrollable cardList">
        {storage.map((g: StorageShoppingType) => (
          <StorageBuildItem
            game={game}
            storage={g}
            territoryAvailability={territoryAvailabilityByName.get(g.name)}
            key={g.name}
            cash={cash}
            sharedMaxTick={buildGuide ? undefined : sharedMaxTick}
            onResetSize={
              !buildGuide &&
              minTick === maxTick &&
              g.peakWh !== sizeAt(maxTick) &&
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
            tileId={tileId}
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
              setExactSizes(
                (sizes) => ({ ...sizes, [g.name]: size }),
                tileId === undefined &&
                  size <= sliderTickToW(sharedMaxTick) &&
                  shownSliderTick <= sharedMaxTick
                  ? clampSizeTick(wToSliderTick(size))
                  : undefined,
              );
            }}
            interestRate={game.interestRate}
            location={game.location}
            onBuild={(financed, reviewDate) => {
              const site = territoryAvailabilityByName.get(g.name)?.tileId;
              return props.onBuildStorage(
                g,
                financed,
                undefined,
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
