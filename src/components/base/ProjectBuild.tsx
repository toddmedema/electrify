import { hasTerritoryNetwork } from "../../helpers/TerritoryTiles";
import * as React from "react";
import { useStore } from "react-redux";
import {
  Alert,
  Checkbox,
  Button,
  FormControlLabel,
  Radio,
  RadioGroup,
} from "@mui/material";
import type { RootState } from "../../Store";
import { useAppDispatch } from "../../Store";
import {
  isStorage,
  type CardNameType,
  type GameType,
  type TerritoryTileId,
} from "../../Types";
import { generatorFuelCostPerMWh } from "../../helpers/Financials";
import {
  formatBuildMonths,
  formatWatts,
  formatWattHours,
} from "../../helpers/Format";
import {
  projectReview,
  projectSiteCapitalCost,
  projectSiteQuote,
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
import { useUnits } from "./UnitsContext";
import { formatMass } from "../../helpers/Units";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import { getTutorialStep } from "../../data/Scenarios";
import { getFuelPricesPerMBTU } from "../../data/FuelPrices";
import { directEmissionsPerMWh } from "./BuildPreviewComparison";
import { getHydroSite } from "../../data/HydroSites";
import {
  multiplayerHydroAvailability,
  withMultiplayerProjectClaims,
} from "../../helpers/MultiplayerTerritory";
import { useTerritoryTilePurchases } from "./TerritoryTilePurchases";
import ConceptIcon from "./ConceptIcon";
import { MapProjectPanel } from "./MapPanelWindow";
import TileConnectionBuildStatus from "./TileConnectionBuildStatus";
import BuildPaymentComparison from "./BuildPaymentComparison";
import BuildFacilities from "../views/BuildFacilities";
import "./ProjectBuild.scss";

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
  const network = hasTerritoryNetwork(game);
  const startingGrid = !!game.multiplayer?.buildingStartingGrid;
  const store = useStore<RootState>();
  const { availableCash, readAvailableCash } = useTerritoryTilePurchases();
  const { formatMoneyConcise: money, formatPurchasePrice: price } = useMoney();
  const units = useUnits();
  const [message, setMessage] = React.useState("");
  const [progress, setProgress] = React.useState("");
  const [paymentMethod, setPaymentMethod] = React.useState<"cash" | "loan">();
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
    setPaymentMethod(undefined);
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
  const connection = ready?.connection;
  const territorialClaim =
    connection && "territorial" in connection ? connection : undefined;
  const pendingConnection =
    quote && "pendingConnection" in quote ? quote.pendingConnection : undefined;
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
  const payment = ready && {
    cash: projectReview(game, ready, false, availableCash),
    loan: projectReview(game, ready, true, availableCash),
  };
  const proposedFacility = ready?.facility ?? project;
  const title = proposedFacility
    ? `${proposedFacility.name} · ${formatWatts(proposedFacility.peakW)}`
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
          network ? latest.tile?.territoryId : undefined,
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
  const readyTile = ready?.tile;
  const hydroSite =
    ready?.facility.fuel === "Hydro" && ready.facility.peakWh === undefined
      ? game.multiplayer?.territorial && readyTile
        ? multiplayerHydroAvailability(
            territorialClaim
              ? withMultiplayerProjectClaims(game, [territorialClaim])
              : game,
            ready.facility.peakW,
            readyTile.id,
          ).selected
        : getHydroSite(
            readyTile?.hydroSiteId ?? ready.facility.hydroSiteId ?? "",
          )
      : undefined;
  const facility = ready?.facility;
  const oil =
    facility?.fuel === "Oil" &&
    getTutorialStep(game)?.phase === "FORECASTING_BUILD"
      ? facility
      : undefined;
  const loanLeads =
    !startingGrid &&
    !!payment &&
    payment.cash.remaining < 0 &&
    payment.loan.remaining >= 0;
  const combinedMethod = startingGrid
    ? "cash"
    : (paymentMethod ?? (loanLeads ? "loan" : "cash"));
  const combinedPayment = payment?.[combinedMethod];
  return (
    <MapProjectPanel
      catalogue={catalogue}
      title={catalogue ? "Build" : title}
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
          onCategoryChange={onCategoryChange}
          reviewAtSelectedSite={candidate !== undefined && !buildGuide}
          onPickSite={(option) => onProject(selectProject(option))}
        />
      ) : (
        <div className="projectCandidateContent">
          {payment && (
            <dl className="projectFacts projectQuoteTiming">
              <div>
                <dt>{startingGrid ? "Online" : "Estimated online"}</dt>
                <dd>
                  {startingGrid
                    ? "Immediately"
                    : `${payment.cash.online.month} ${payment.cash.online.year}`}
                </dd>
              </div>
              {!!ready?.facility.landCost && (
                <div>
                  <dt>Land included</dt>
                  <dd>{price(ready.facility.landCost)}</dd>
                </div>
              )}
              {hydroSite && !readyTile?.city && (
                <div className="projectQuoteSiteMax">
                  <dt>Site max</dt>
                  <dd>
                    {formatWatts(
                      game.multiplayer?.territorial
                        ? hydroSite.maxPeakW
                        : (readyTile?.maxPeakW ?? hydroSite.maxPeakW),
                      6,
                    )}
                  </dd>
                </div>
              )}
              {(connection || network || game.multiplayer?.territorial) && (
                <div>
                  <dt>Connection</dt>
                  <dd>{connection ? "Included" : "Connected"}</dd>
                </div>
              )}
              {oil && (
                <>
                  <div className="projectQuoteTradeoff">
                    <dt>Fuel cost</dt>
                    <dd>
                      {money(
                        generatorFuelCostPerMWh(
                          oil,
                          getFuelPricesPerMBTU(
                            game.date,
                            game.seed,
                            game.location,
                          ),
                        ),
                      )}
                      /MWh
                    </dd>
                  </div>
                  <div className="projectQuoteTradeoff">
                    <dt>Direct emissions</dt>
                    <dd>{formatMass(directEmissionsPerMWh(oil), units)}/MWh</dd>
                  </div>
                </>
              )}
            </dl>
          )}
          <div className="projectCandidateScroll" key={regionalHydroSiteId}>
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
                  {network
                    ? "No compatible connected or adjacent sites are available for this project. Change the technology or size, or connect another site."
                    : "No compatible sites are available for this project. Change the technology or size."}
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
            {pendingConnection ? (
              <TileConnectionBuildStatus
                connection={pendingConnection}
                announce
                minute={game.date.minute}
                paused={game.speed === "PAUSED"}
              />
            ) : (
              siteSelected &&
              !ready && <Alert severity="info">{quote?.reason}</Alert>
            )}
            {ready && payment && connection && (
              <>
                <dl className="projectFacts">
                  <div>
                    <dt>Total project cost</dt>
                    <dd>{price(projectSiteCapitalCost(ready))}</dd>
                  </div>
                  <div>
                    <dt>Facility construction</dt>
                    <dd>
                      {price(ready.facility.buildCost)} ·{" "}
                      {startingGrid
                        ? "Immediately"
                        : formatBuildMonths(
                            ready.facility.yearsToBuild,
                            "long",
                          )}
                    </dd>
                  </div>
                  <div>
                    <dt>Transmission connection</dt>
                    <dd>
                      {price(connection.price)} ·{" "}
                      {startingGrid
                        ? "Immediately"
                        : `${payment.cash.connects?.month} ${payment.cash.connects?.year}`}
                    </dd>
                  </div>
                </dl>
                {!startingGrid && (
                  <p className="projectLoanTerms">
                    Both start together. The facility comes online when both are
                    ready.
                  </p>
                )}
              </>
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
            {message && (
              <Alert severity="info" role="status">
                {message}
              </Alert>
            )}
          </div>
          {connection && combinedPayment && (
            <div className="projectCandidateActions projectConnectActions">
              {!startingGrid && (
                <RadioGroup
                  className="projectPaymentMethods"
                  aria-label="Project payment"
                  value={combinedMethod}
                  onChange={(_, method) =>
                    setPaymentMethod(method === "loan" ? "loan" : "cash")
                  }
                >
                  <FormControlLabel
                    value="cash"
                    control={<Radio size="small" />}
                    label="Cash"
                    disabled={!!progress}
                  />
                  <FormControlLabel
                    value="loan"
                    control={
                      <Radio
                        size="small"
                        slotProps={{
                          input: {
                            "aria-label": "Loan",
                            "aria-describedby": loanTermsId,
                          },
                        }}
                      />
                    }
                    label="Loan"
                    disabled={!!progress}
                  />
                </RadioGroup>
              )}
              {progress && <span role="status">{progress}</span>}
              {!progress && combinedPayment.remaining < 0 && (
                <span role="status">
                  {money(-combinedPayment.remaining)} more cash needed.
                </span>
              )}
              <Button
                variant="contained"
                data-dialog-primary
                aria-label={`Connect & build · ${price(combinedPayment.required)}`}
                disabled={!!progress || combinedPayment.remaining < 0}
                onClick={() => void confirm(combinedMethod === "loan")}
              >
                Connect &amp; build
              </Button>
            </div>
          )}
          {!connection && payment && (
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
