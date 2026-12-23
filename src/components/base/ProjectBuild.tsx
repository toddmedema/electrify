import { formatConnectionDuration } from "../../helpers/TerritoryConnections";
import { offshoreDistance } from "../../helpers/OffshoreWind";
import * as React from "react";
import { useEventCallback } from "@mui/material/utils";
import { useStore } from "react-redux";
import { storagePowerW } from "../../data/FacilityCapacity";
import { getLegacyBuildBounds } from "../../data/LegacyEra";
import {
  STORAGE_SLIDER_BOUNDS,
  wToSliderTick,
} from "../../helpers/BuildSizing";
import {
  catalogueSlider,
  catalogueSiteAvailability,
  projectCatalogueGame,
} from "./BuildAvailability";
import {
  Slider,
  Alert,
  Checkbox,
  Button,
  FormControlLabel,
} from "@mui/material";
import type { RootState } from "../../Store";
import { useAppDispatch } from "../../Store";
import {
  isStorage,
  type CardNameType,
  type FacilityShoppingType,
  type GameType,
  type TerritoryTileId,
} from "../../Types";
import { formatWatts, formatWattHours } from "../../helpers/Format";
import {
  projectReview,
  projectSiteQuote,
  projectTitle,
  regionalHydroProjectQuote,
  selectProject,
  type ProjectSelection,
  type ReadyProjectSite,
  type ReadyRegionalHydroProject,
} from "../../helpers/ProjectBuild";
import { regionalOffMapHydroSites } from "../../helpers/RegionalMap";
import {
  resilienceBuildOptions,
  resilienceSelection,
  withResilienceOptions,
} from "../../helpers/Hazards";
import { purchaseFacility } from "../../helpers/PurchaseFacility";
import { signature } from "./DeferredProjection";
import { useMoney } from "./CurrencyContext";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import { useTerritoryTilePurchases } from "./TerritoryTilePurchases";
import ConceptIcon from "./ConceptIcon";
import { MapProjectPanel } from "./MapPanelWindow";

import ProjectFundingForecast from "./ProjectFundingForecast";
import BuildPaymentComparison from "./BuildPaymentComparison";
import BuildFacilities from "../views/BuildFacilities";
import "./ProjectBuild.scss";

function ProjectSize({
  game,
  facility,
  candidate,
  onChange,
}: {
  game: GameType;
  facility: FacilityShoppingType;
  candidate?: TerritoryTileId;
  onChange: (project: ProjectSelection) => void;
}) {
  const storage = isStorage(facility);
  const era = getLegacyBuildBounds(game);
  const { minTick, maxTick, sizeAt } = catalogueSlider(
    [facility],
    catalogueSiteAvailability(projectCatalogueGame(game, candidate), candidate),
    storage
      ? STORAGE_SLIDER_BOUNDS
      : {
          minTick: era ? wToSliderTick(era.minW) : 0,
          maxTick: era ? wToSliderTick(era.maxW) : 34,
        },
  );
  const size = storage ? facility.peakWh : facility.peakW;
  const format = storage ? formatWattHours : formatWatts;
  if (maxTick <= minTick) return null;
  return (
    <div className="projectSize constructionControls">
      <span className="constructionCapacity">{format(size)}</span>
      <Slider
        className="constructionCapacitySlider"
        aria-label={storage ? "Project storage capacity" : "Project capacity"}
        min={minTick}
        max={maxTick}
        value={size === sizeAt(maxTick) ? maxTick : wToSliderTick(size)}
        getAriaValueText={() => format(size)}
        onChange={(_, value) => {
          if (typeof value !== "number") return;
          const next = sizeAt(value);
          onChange(
            storage
              ? {
                  name: facility.name,
                  peakWh: next,
                  peakW: storagePowerW(facility.name, next),
                }
              : { ...selectProject(facility), peakW: next },
          );
        }}
      />
    </div>
  );
}

function quoteProject(
  game: GameType,
  project: ProjectSelection | undefined,
  candidate: TerritoryTileId | undefined,
  regionalHydroSiteId: string | undefined,
) {
  if (!project) return undefined;
  if (candidate !== undefined)
    return projectSiteQuote(game, project, candidate);
  if (regionalHydroSiteId !== undefined)
    return regionalHydroProjectQuote(game, project, regionalHydroSiteId);
}

export default function ProjectBuild({
  game,
  project,
  candidate,
  siteLabel,
  regionalHydroSiteId,
  compatibleSites,
  siteConstructionMonths,
  catalogue,
  buildGuide,
  sitePromptRef,
  buildCategory,
  onCategoryChange,
  onProject,
  onUpdateProject,
  onRegionalHydroSite,
  onClose,
  onBusy,
  onBuilt,
}: {
  game: GameType;
  project?: ProjectSelection;
  candidate?: TerritoryTileId;
  siteLabel?: string;
  regionalHydroSiteId?: string;
  compatibleSites: number;
  siteConstructionMonths?: string;
  catalogue: boolean;
  buildGuide?: TutorialBuildGuide;
  sitePromptRef?: React.Ref<HTMLParagraphElement>;
  buildCategory?: CardNameType;
  onCategoryChange?: (category: CardNameType) => void;
  onProject: (project: ProjectSelection) => void;
  /** Update options without discarding the chosen geographic site. */
  onUpdateProject?: (project: ProjectSelection) => void;
  onRegionalHydroSite?: (siteId: string) => void;
  onClose: (dismissedBy?: KeyboardEvent) => void;
  onBusy: (busy: boolean) => void;
  onBuilt: (
    site: ReadyProjectSite | ReadyRegionalHydroProject,
    facilityId: number,
  ) => void;
}) {
  const dispatch = useAppDispatch();

  // Map callbacks capture the latest site. Keep their identity stable across ticks.
  const pickSite = useEventCallback((option: FacilityShoppingType) =>
    onProject(selectProject(option)),
  );
  const changeCategory = useEventCallback((category: CardNameType) =>
    onCategoryChange?.(category),
  );
  const startingGrid = !!game.multiplayer?.buildingStartingGrid;
  const store = useStore<RootState>();
  const { availableCash, readAvailableCash } = useTerritoryTilePurchases();
  const { formatMoneyConcise: money, formatPurchasePrice: price } = useMoney();
  const [message, setMessage] = React.useState("");
  const [progress, setProgress] = React.useState("");
  const [showRegionalHydro, setShowRegionalHydro] = React.useState(false);
  const regionalHydroListId = React.useId();
  const cashLeftId = React.useId();
  const loanTermsId = React.useId();
  const lock = React.useRef(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  React.useEffect(() => {
    setMessage("");
  }, [candidate, regionalHydroSiteId, project, catalogue]);
  const pricingKey = `${signature(game)}|${game.interestRate}|${JSON.stringify(game.multiplayer?.tileOwners)}|${game.multiplayer?.territorial?.claims.length ?? 0}`;
  const quote = React.useMemo(
    () => quoteProject(game, project, candidate, regionalHydroSiteId),
    // The shared planning signature tracks fleet, date, rules and economics without repricing on every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      pricingKey,
      project,
      candidate,
      regionalHydroSiteId,
      game.tutorialStep,
      startingGrid,
    ],
  );
  const ready = quote?.facility ? quote : undefined;
  const siteSelected =
    candidate !== undefined || regionalHydroSiteId !== undefined;
  const regionalHydroSites =
    onRegionalHydroSite &&
    !catalogue &&
    !buildGuide &&
    project?.fuel === "Hydro"
      ? regionalOffMapHydroSites(game)
      : [];
  const hasRegionalHydroSiteThatFits = regionalHydroSites.some(
    (site) => project && site.maxPeakW >= project.peakW,
  );
  const distance =
    ready?.facility.fuel === "Offshore Wind"
      ? offshoreDistance(game, candidate)
      : 0;
  const payment = ready && {
    cash: projectReview(game, ready, false, availableCash),
    loan: projectReview(game, ready, true, availableCash),
  };
  const proposedFacility = ready?.facility ?? project;
  const title = proposedFacility
    ? projectTitle(proposedFacility, !!ready?.connection)
    : "Build";
  const confirm = async (financed: boolean) => {
    if (lock.current || !project || !siteSelected || (startingGrid && financed))
      return;
    const shown = payment && (financed ? payment.loan : payment.cash);
    const initial = store.getState();
    const latest = quoteProject(
      initial.game,
      project,
      candidate,
      regionalHydroSiteId,
    );
    const details = latest?.facility
      ? projectReview(initial.game, latest, financed, readAvailableCash())
      : undefined;
    if (
      !shown ||
      !details ||
      details.key !== shown.key ||
      details.remaining < 0
    ) {
      setMessage("Project changed. Check the updated costs before paying.");
      return;
    }
    lock.current = true;
    onBusy(true);
    setMessage("");
    const sameRun = () => {
      const state = store.getState();
      return (
        alive.current &&
        state.ui?.evidenceRunId === initial.ui?.evidenceRunId &&
        state.game.seed === initial.game.seed &&
        state.game.scenarioId === initial.game.scenarioId
      );
    };
    try {
      if (!latest?.facility) return;
      setProgress(startingGrid ? "Building…" : "Starting construction…");
      const result = await dispatch(
        purchaseFacility(
          latest.facility,
          financed,
          undefined,
          candidate,
          details.buildKey,
          latest.connection?.quoteKey,
        ),
      );
      if (!sameRun()) return;
      if (result.status === "accepted") {
        onBusy(false);
        onBuilt(latest, result.facilityId);
      } else setMessage(result.message);
    } finally {
      lock.current = false;
      onBusy(false);
      if (alive.current) setProgress("");
    }
  };
  const loanLeads =
    !startingGrid &&
    !!payment &&
    payment.cash.remaining < 0 &&
    payment.loan.remaining >= 0;
  return (
    <MapProjectPanel
      catalogue={catalogue}
      title={catalogue ? "Build" : title}
      siteLabel={catalogue ? siteLabel : undefined}
      focusKey={`${catalogue}:${candidate ?? regionalHydroSiteId ?? "sites"}`}
      selectingSite={
        !catalogue &&
        !siteSelected &&
        (compatibleSites > 0 || regionalHydroSites.length > 0)
      }
      onClose={(dismissedBy) => {
        if (!lock.current) onClose(dismissedBy);
      }}
    >
      {catalogue ? (
        <BuildFacilities
          category={buildCategory}
          buildGuide={buildGuide}
          onCategoryChange={onCategoryChange ? changeCategory : undefined}
          tileId={buildGuide ? undefined : candidate}
          onPickSite={pickSite}
        />
      ) : (
        <div className="projectCandidateContent">
          {ready && onUpdateProject && !buildGuide && !progress && (
            <ProjectSize
              game={game}
              facility={ready.facility}
              candidate={candidate}
              onChange={onUpdateProject}
            />
          )}
          {payment && (
            <dl className="projectQuoteTiming">
              <dt>Online date</dt>
              <dd>
                {startingGrid
                  ? "Immediately"
                  : `${payment.cash.online.month} ${payment.cash.online.year}`}
              </dd>
            </dl>
          )}
          <div className="projectCandidateScroll" key={regionalHydroSiteId}>
            {payment && ready?.connection && (
              <p className="projectSiteEstimate">
                Includes {price(ready.connection.price)}
                {!startingGrid &&
                  ` and ${formatConnectionDuration(payment.cash.connectionMonths)}`}{" "}
                to connect{" "}
                {ready.connection.purchases.length === 1
                  ? "1 tile"
                  : `${ready.connection.purchases.length} tiles`}
                .
              </p>
            )}
            {distance > 0 && (
              <p className="projectSiteEstimate">
                {distance === 1
                  ? "1 tile from shore"
                  : distance + " tiles from shore"}
                . Farther sites cost more to build and connect.
              </p>
            )}
            {payment && startingGrid && (
              <dl className="projectFacts">
                <div>
                  <dt>Build cost</dt>
                  <dd>{price(payment.cash.required)}</dd>
                </div>
                <div id={cashLeftId}>
                  <dt>
                    {payment.cash.remaining < 0
                      ? "More cash needed"
                      : "Cash left"}
                  </dt>
                  <dd>{money(Math.abs(payment.cash.remaining))}</dd>
                </div>
              </dl>
            )}
            {payment && !startingGrid && (
              <BuildPaymentComparison
                availableCash={availableCash}
                cashDue={payment.cash.required}
                loanDue={payment.loan.required}
                monthlyPayment={payment.loan.terms.monthlyPayment}
                interestRate={payment.loan.interestRate}
                loanMonths={payment.loan.loanMonths}
                cashLeftId={cashLeftId}
                loanTermsId={loanTermsId}
              />
            )}
            {!siteSelected && compatibleSites > 0 && (
              <p
                className="projectSitePrompt"
                ref={sitePromptRef}
                data-storage={project?.peakWh !== undefined || undefined}
              >
                Choose a highlighted site.
                {project?.peakWh !== undefined && (
                  <> Stores {formatWattHours(project.peakWh)}.</>
                )}
              </p>
            )}
            {!siteSelected && compatibleSites > 0 && siteConstructionMonths && (
              <p className="projectSiteEstimate">
                {startingGrid
                  ? "Instant construction"
                  : `Estimated construction: ${siteConstructionMonths} mo`}
              </p>
            )}
            {!siteSelected &&
              compatibleSites === 0 &&
              !hasRegionalHydroSiteThatFits && (
                <Alert severity="info">
                  No compatible sites are available for this project. Change the
                  technology or size.
                </Alert>
              )}
            {!siteSelected &&
              project &&
              regionalHydroSites.length > 0 &&
              onRegionalHydroSite && (
                <div className="projectRegionalHydroSites">
                  <Button
                    aria-expanded={showRegionalHydro}
                    aria-controls={
                      showRegionalHydro ? regionalHydroListId : undefined
                    }
                    onClick={() => setShowRegionalHydro((open) => !open)}
                  >
                    Off-map hydro sites
                  </Button>
                  {showRegionalHydro && (
                    <ul
                      id={regionalHydroListId}
                      aria-label="Off-map hydro sites"
                    >
                      {regionalHydroSites.map((site) => (
                        <li key={site.id}>
                          <Button
                            disabled={site.maxPeakW < project.peakW}
                            onClick={() => onRegionalHydroSite(site.id)}
                          >
                            <span>{site.name}</span>
                            <span>{formatWatts(site.maxPeakW, 6)} max</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            {siteSelected && !ready && (
              <Alert severity="info">{quote?.reason}</Alert>
            )}
            {ready &&
              payment &&
              !isStorage(ready.facility) &&
              onUpdateProject && (
                <div
                  className="projectBuildOptions"
                  aria-label="Project upgrades"
                >
                  {resilienceBuildOptions(ready.facility, game).map(
                    (option) => (
                      <FormControlLabel
                        key={option.upgrade}
                        disabled={!!progress}
                        control={
                          <Checkbox
                            checked={option.selected}
                            onChange={(event) => {
                              if (lock.current || isStorage(ready.facility))
                                return;
                              onUpdateProject(
                                selectProject(
                                  withResilienceOptions(ready.facility, game, {
                                    ...resilienceSelection(
                                      ready.facility,
                                      game,
                                    ),
                                    [option.upgrade]: event.target.checked,
                                  }),
                                ),
                              );
                            }}
                          />
                        }
                        label={`${option.label} +${price(option.extraBuildCost)}`}
                      />
                    ),
                  )}
                </div>
              )}
            {ready && payment && !startingGrid && game.tutorialStep < 0 && (
              <ProjectFundingForecast
                game={game}
                facility={ready.facility}
                tileId={candidate}
                cash={availableCash}
                liveCash={false}
                cashDue={payment.cash.required}
                loanDue={payment.loan.required}
              />
            )}
            {message && (
              <Alert severity="info" role="status">
                {message}
              </Alert>
            )}
          </div>
          {payment && (
            <div className="projectCandidateActions">
              {progress && <span role="status">{progress}</span>}
              <Button
                disabled={!!progress}
                onClick={() => {
                  if (!lock.current) onClose();
                }}
              >
                Cancel
              </Button>
              <Button
                variant={loanLeads ? "outlined" : "contained"}
                data-dialog-primary
                disabled={!!progress || payment.cash.remaining < 0}
                aria-describedby={
                  payment.cash.remaining < 0 ? cashLeftId : undefined
                }
                onClick={() => void confirm(false)}
                startIcon={<ConceptIcon concept="money" fontSize="small" />}
              >
                {startingGrid ? "Build now" : "Cash"}
              </Button>
              {!startingGrid && (
                <Button
                  variant={loanLeads ? "contained" : "outlined"}
                  data-dialog-primary
                  disabled={!!progress || payment.loan.remaining < 0}
                  onClick={() => void confirm(true)}
                  aria-label="Loan"
                  aria-describedby={loanTermsId}
                  startIcon={
                    <ConceptIcon concept="finances" fontSize="small" />
                  }
                >
                  Loan
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </MapProjectPanel>
  );
}
