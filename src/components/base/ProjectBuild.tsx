import { regionalTileCoordinates } from "../../helpers/RegionalMap";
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
import { expectedMonthlyOutputShape } from "../../helpers/ExpectedOutput";
import {
  projectReview,
  projectSiteCapitalCost,
  projectSiteQuote,
  selectProject,
  type ProjectSelection,
  type ReadyProjectSite,
} from "../../helpers/ProjectBuild";
import {
  resilienceBuildOptions,
  resilienceSelection,
  withResilienceOptions,
} from "../../helpers/Hazards";
import { purchaseFacility } from "../../helpers/PurchaseFacility";
import { territoryMapLabel, territoryTileLabel } from "./TerritoryMapLayout";
import { signature } from "./DeferredProjection";
import { useBuildForecast } from "./BuildForecast";
import { useMoney } from "./CurrencyContext";
import { useUnits } from "./UnitsContext";
import { formatMass } from "../../helpers/Units";
import { getTutorialStep } from "../../data/Scenarios";
import { getFuelPricesPerMBTU } from "../../data/FuelPrices";
import { directEmissionsPerMWh } from "./BuildPreviewComparison";
import { useTerritoryTilePurchases } from "./TerritoryTilePurchases";
import ConceptIcon from "./ConceptIcon";
import { MapProjectPanel } from "./MapPanelWindow";
import TileConnectionBuildStatus from "./TileConnectionBuildStatus";
import ManualLink from "./ManualLink";
import { MANUAL_ENTRY } from "./ManualEntries";
import BuildFacilities from "../views/BuildFacilities";
import "./ProjectBuild.scss";

export default function ProjectBuild({
  game,
  project,
  candidate,
  compatibleSites,
  siteConstructionMonths,
  catalogue,
  buildCategory,
  onCategoryChange,
  onProject,
  onUpdateProject,
  onClose,
  onBusy,
  onConnectedBuild,
}: {
  game: GameType;
  project?: ProjectSelection;
  candidate?: TerritoryTileId;
  compatibleSites: number;
  siteConstructionMonths?: string;
  catalogue: boolean;
  buildCategory?: CardNameType;
  onCategoryChange?: (category: CardNameType) => void;
  onProject: (project: ProjectSelection) => void;
  /** Update options without discarding the chosen geographic site. */
  onUpdateProject?: (project: ProjectSelection) => void;
  onClose: (dismissedBy?: KeyboardEvent) => void;
  onBusy: (busy: boolean) => void;
  onConnectedBuild: (site: ReadyProjectSite) => void;
}) {
  const dispatch = useAppDispatch();
  const network = hasTerritoryNetwork(game);
  const store = useStore<RootState>();
  const { availableCash, readAvailableCash } = useTerritoryTilePurchases();
  const { formatMoneyConcise: money, formatPurchasePrice: price } = useMoney();
  const forecast = useBuildForecast(game);
  const units = useUnits();
  const [message, setMessage] = React.useState("");
  const [progress, setProgress] = React.useState("");
  const [paymentMethod, setPaymentMethod] = React.useState<"cash" | "loan">();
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
  }, [candidate, project, catalogue]);
  const pricingKey = `${signature(game)}|${game.interestRate}|${JSON.stringify(game.multiplayer?.tileOwners)}|${JSON.stringify(game.multiplayer?.landOwners)}|${game.multiplayer?.territorial?.claims.length ?? 0}`;
  const quote = React.useMemo(
    () =>
      project && candidate
        ? projectSiteQuote(game, project, candidate)
        : undefined,
    // The shared planning signature tracks fleet, date, rules and economics without repricing on every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pricingKey, project, candidate],
  );
  const ready = quote?.facility ? (quote as ReadyProjectSite) : undefined;
  const connection = ready?.connection;
  const payment = ready && {
    cash: projectReview(game, ready, false, availableCash),
    loan: projectReview(game, ready, true, availableCash),
  };
  const proposedFacility = ready?.facility ?? project;
  const title = proposedFacility
    ? `${proposedFacility.name} · ${formatWatts(proposedFacility.peakW)}`
    : "Build";
  const confirm = async (financed: boolean) => {
    if (lock.current || !project || !candidate) return;
    const shown = payment && (financed ? payment.loan : payment.cash);
    const initial = store.getState();
    const latest = projectSiteQuote(initial.game, project, candidate);
    const details = latest.facility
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
      if (!latest.facility) return;
      setProgress("Starting construction…");
      const result = await dispatch(
        purchaseFacility(
          latest.facility,
          financed,
          network ? latest.tile.territoryId : undefined,
          candidate,
          details.buildKey,
          latest.connection?.quoteKey,
        ),
      );
      if (!sameRun()) return;
      if (result.status === "accepted") {
        onBusy(false);
        if (latest.connection) onConnectedBuild(latest);
        else onClose();
      } else setMessage(result.message);
    } finally {
      lock.current = false;
      onBusy(false);
      if (alive.current) setProgress("");
    }
  };
  const facility = ready?.facility;
  const shape =
    facility && !isStorage(facility)
      ? expectedMonthlyOutputShape(facility, forecast?.timeline ?? [], {
          game,
          tileId:
            network || game.multiplayer?.territorial ? candidate : undefined,
        })
      : undefined;
  const output = !facility
    ? undefined
    : isStorage(facility)
      ? `Discharge ${formatWatts(facility.peakW)} · Stores ${formatWattHours(facility.peakWh)} · ${Math.round(facility.peakWh / facility.peakW)} h at full power`
      : shape?.kind === "on-demand"
        ? `Up to ${formatWatts(facility.peakW)} · on demand`
        : shape
          ? `${formatWatts(facility.peakW * shape.mean)} average${shape.kind === "water-inflow" ? " inflow potential" : " output"}`
          : forecast
            ? "Estimate unavailable"
            : "Estimating…";
  const oil =
    facility?.fuel === "Oil" &&
    getTutorialStep(game)?.phase === "FORECASTING_BUILD"
      ? facility
      : undefined;
  const emitsWhenOperating =
    facility && !isStorage(facility) && directEmissionsPerMWh(facility) > 0;
  const loanLeads =
    !!payment && payment.cash.remaining < 0 && payment.loan.remaining >= 0;
  const combinedMethod = paymentMethod ?? (loanLeads ? "loan" : "cash");
  const combinedPayment = payment?.[combinedMethod];
  const loanLabel = payment && (
    <span className="projectLoanLabel">
      Loan
      <span id={loanTermsId}>
        <span>
          {(payment.loan.interestRate * 100).toFixed(2)}%/yr ·{" "}
          {payment.loan.loanMonths / 12} yr
        </span>
        <span>
          {!connection && <>{price(payment.loan.required)} now + </>}
          {money(payment.loan.terms.monthlyPayment)}/mo
        </span>
      </span>
    </span>
  );
  return (
    <MapProjectPanel
      catalogue={catalogue}
      title={catalogue ? "Build" : title}
      focusKey={`${catalogue}:${candidate ?? "sites"}`}
      onClose={(dismissedBy) => {
        if (!lock.current) onClose(dismissedBy);
      }}
    >
      {catalogue ? (
        <BuildFacilities
          category={buildCategory}
          onCategoryChange={onCategoryChange}
          onPickSite={(option) => onProject(selectProject(option))}
        />
      ) : (
        <div className="projectCandidateContent">
          {payment && (
            <dl className="projectFacts projectQuoteTiming">
              <div>
                <dt>Estimated online</dt>
                <dd>
                  {payment.cash.online.month} {payment.cash.online.year}
                </dd>
              </div>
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
          <div className="projectCandidateScroll">
            {ready && !regionalTileCoordinates(ready.tile.id) && (
              <p className="projectLocation">
                {territoryTileLabel(ready.tile)}
                {network && territoryMapLabel(ready.tile.territoryId)
                  ? ` · ${territoryMapLabel(ready.tile.territoryId)}`
                  : ""}
              </p>
            )}
            {!candidate && compatibleSites > 0 && (
              <p
                className="projectSitePrompt"
                data-storage={project?.peakWh !== undefined || undefined}
              >
                Choose a highlighted site.
                {project?.peakWh !== undefined && (
                  <> Stores {formatWattHours(project.peakWh)}.</>
                )}
              </p>
            )}
            {!candidate && compatibleSites > 0 && siteConstructionMonths && (
              <p className="projectSiteEstimate">
                Estimated construction: {siteConstructionMonths} mo
              </p>
            )}
            {!candidate && compatibleSites === 0 && (
              <Alert severity="info">
                {network
                  ? "No compatible connected or adjacent sites are available for this project. Change the technology or size, or connect another site."
                  : "No compatible sites are available for this project. Change the technology or size."}
              </Alert>
            )}
            {quote?.pendingConnection ? (
              <TileConnectionBuildStatus
                connection={quote.pendingConnection}
                announce
                minute={game.date.minute}
                paused={game.speed === "PAUSED"}
              />
            ) : (
              candidate &&
              !ready && <Alert severity="info">{quote?.reason}</Alert>
            )}
            {ready && payment && (
              <>
                <dl className="projectFacts">
                  {connection && (
                    <>
                      <div>
                        <dt>Total project cost</dt>
                        <dd>{price(projectSiteCapitalCost(ready))}</dd>
                      </div>
                      <div>
                        <dt>Facility construction</dt>
                        <dd>
                          {price(ready.facility.buildCost)} ·{" "}
                          {formatBuildMonths(
                            ready.facility.yearsToBuild,
                            "long",
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Transmission connection</dt>
                        <dd>
                          {price(connection.price)} ·{" "}
                          {payment.cash.connects?.month}{" "}
                          {payment.cash.connects?.year}
                        </dd>
                      </div>
                    </>
                  )}
                  {!connection && (
                    <div>
                      <dt>Cash purchase</dt>
                      <dd>{price(payment.cash.required)} now</dd>
                    </div>
                  )}
                  {!connection && (
                    <div>
                      <dt>Build cost</dt>
                      <dd>{price(ready.facility.buildCost)}</dd>
                    </div>
                  )}
                  <div className="projectOutput">
                    <dt>Expected output</dt>
                    <dd>{output}</dd>
                  </div>
                </dl>
                {emitsWhenOperating && (
                  <p className="projectLocation">
                    Greenhouse gases from this plant count toward your utility’s
                    grid-wide emissions total. Terrain and grid access can
                    change project cost, timing, and output.
                  </p>
                )}
                {connection && (
                  <p className="projectLoanTerms">
                    Both start together. The facility comes online when both are
                    ready.
                  </p>
                )}
                <p className="manual-help-region projectLoanTerms projectLoanHelp">
                  <ManualLink
                    entry={MANUAL_ENTRY.INTEREST_RATES}
                    label="interest rate"
                    region
                  >
                    How loan interest works
                  </ManualLink>
                </p>
                {!isStorage(ready.facility) && onUpdateProject && (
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
                                    withResilienceOptions(
                                      ready.facility,
                                      game,
                                      {
                                        ...resilienceSelection(
                                          ready.facility,
                                          game,
                                        ),
                                        [option.upgrade]: event.target.checked,
                                      },
                                    ),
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
                {!connection && payment.cash.remaining < 0 && (
                  <p role="status">
                    {payment.loan.remaining < 0
                      ? `${money(-payment.loan.remaining)} more cash needed for a loan.`
                      : `${money(-payment.cash.remaining)} more cash needed to pay in full.`}
                  </p>
                )}
              </>
            )}
            {message && (
              <Alert severity="info" role="status">
                {message}
              </Alert>
            )}
          </div>
          {connection && combinedPayment && (
            <div className="projectCandidateActions projectConnectActions">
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
                  label={loanLabel}
                  disabled={!!progress}
                />
              </RadioGroup>
              {progress && <span role="status">{progress}</span>}
              {!progress && combinedPayment.remaining < 0 && (
                <span role="status">
                  {money(-combinedPayment.remaining)} more cash needed.
                </span>
              )}
              <Button
                variant="contained"
                disabled={!!progress || combinedPayment.remaining < 0}
                onClick={() => void confirm(combinedMethod === "loan")}
              >
                Connect &amp; build · {price(combinedPayment.required)}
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
                disabled={!!progress || payment.cash.remaining < 0}
                onClick={() => void confirm(false)}
                startIcon={<ConceptIcon concept="money" fontSize="small" />}
              >
                Cash
              </Button>
              <Button
                variant={loanLeads ? "contained" : "outlined"}
                disabled={!!progress || payment.loan.remaining < 0}
                onClick={() => void confirm(true)}
                className="projectLoanPayment"
                aria-label="Loan"
                aria-describedby={loanTermsId}
                startIcon={<ConceptIcon concept="finances" fontSize="small" />}
              >
                {loanLabel}
              </Button>
            </div>
          )}
        </div>
      )}
    </MapProjectPanel>
  );
}
