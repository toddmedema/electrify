import "./DataCenterSetup.scss";
import * as React from "react";
import {
  Alert,
  Button,
  CircularProgress,
  Slider,
  TextField,
  Typography,
} from "@mui/material";
import { sliderTickToW, wToSliderTick } from "../../helpers/BuildSizing";
import AppIcon from "../base/AppIcon";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { CityType, getCities, initCities } from "../../data/Cities";
import {
  DataCenterCustomerSources,
  getDataCenterCustomerProfile,
  initDataCenterCustomers,
} from "../../data/DataCenterCustomers";
import { getDataCenterPowerMix } from "../../data/DataCenterPowerMix";
import { HYDRO_SITES } from "../../data/HydroSites";
import {
  configureDataCenterGrowth,
  MIN_DATA_CENTER_YEAR as MIN_YEAR,
  MAX_DATA_CENTER_YEAR as MAX_YEAR,
} from "../../helpers/DataCenterScenario";
import {
  DataCenterSetupRequest,
  DataCenterSetupResponse,
} from "../../helpers/DataCenterSetup";
import { createDataCenterSetupWorker } from "../../helpers/DataCenterSetupClient";
import { formatCount, formatWatts, formatNumber } from "../../helpers/Format";
import { prefetchLocationWeather } from "../../OfflineWeatherData";
import { ScenarioType } from "../../Types";
import ScreenPage from "../base/ScreenPage";
import LocationPicker from "../base/LocationPicker";
import { useOfflineWeather } from "../base/useOfflineWeather";
import {
  useWorkerRequest,
  WorkerRequestOptions,
} from "../base/useWorkerRequest";

const SETUP_WORKER: WorkerRequestOptions<
  DataCenterSetupResponse,
  ScenarioType
> = {
  createWorker: () => createDataCenterSetupWorker(),
  debounceMs: 150,
  reuseWorker: true,
  read: (reply) =>
    "scenario" in reply ? { result: reply.scenario } : undefined,
};

export interface Props {
  onBack: () => void;
  onStart: (scenario: ScenarioType) => void;
  onResume?: () => void;
}

const ZERO_DEMAND_TICK = wToSliderTick(10e6) - 1;
const MAX_DEMAND_TICK = wToSliderTick(10e9);
const demandAtTick = (tick: number) =>
  tick === ZERO_DEMAND_TICK ? 0 : sliderTickToW(tick);
const formatDemandPower = (watts: number) =>
  watts === 0 ? "0MW" : formatWatts(watts);
const validYear = (year: number) =>
  Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR;
const validStartingYear = (year: number) => validYear(year) && year < MAX_YEAR;
const YEARS = Array.from(
  { length: MAX_YEAR - MIN_YEAR + 1 },
  (_, index) => MIN_YEAR + index,
);

export default function DataCenterSetup({ onBack, onStart, onResume }: Props) {
  const [startingYearInput, setStartingYearInput] = React.useState(() =>
    String(
      Math.max(MIN_YEAR, Math.min(MAX_YEAR - 1, new Date().getFullYear())),
    ),
  );
  const startingYear = Number(startingYearInput);
  const [arrivalInput, setArrivalInput] = React.useState<string>();
  const arrivalYear =
    arrivalInput === undefined
      ? Math.min(MAX_YEAR, startingYear + 6)
      : Number(arrivalInput);
  const [cities, setCities] = React.useState(getCities);
  const [loading, setLoading] = React.useState(true);
  const [cityError, setCityError] = React.useState(false);
  const [location, setLocation] = React.useState<CityType | null>(null);
  const [demandTick, setDemandTick] = React.useState(wToSliderTick(100e6));
  const [accountsInput, setAccountsInput] = React.useState<string>();
  const [attempt, setAttempt] = React.useState(0);
  const [customerSources, setCustomerSources] =
    React.useState<DataCenterCustomerSources>();
  const [customerError, setCustomerError] = React.useState(false);
  const [customerAttempt, setCustomerAttempt] = React.useState(0);
  const customerProfile =
    location && customerSources
      ? getDataCenterCustomerProfile(location, customerSources)
      : undefined;
  const powerMix =
    location && validStartingYear(startingYear)
      ? getDataCenterPowerMix(location, startingYear)
      : undefined;
  const startingCustomers =
    accountsInput === undefined
      ? customerProfile?.customers
      : Number(accountsInput);
  const validAccounts =
    startingCustomers !== undefined &&
    Number.isInteger(startingCustomers) &&
    startingCustomers >= 1 &&
    startingCustomers <= 100000000;

  React.useEffect(() => {
    let active = true;
    initCities()
      .then((loaded) => {
        if (active) setCities(loaded);
      })
      .catch(() => {
        if (active) setCityError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    let active = true;
    setCustomerError(false);
    initDataCenterCustomers()
      .then((loaded) => {
        if (active) setCustomerSources(loaded);
      })
      .catch(() => {
        if (active) setCustomerError(true);
      });
    return () => {
      active = false;
    };
  }, [customerAttempt]);

  const isLocationUnavailable = useOfflineWeather(cities);
  const weatherUnavailable = !!location && !!isLocationUnavailable?.(location);
  const preparation = useWorkerRequest(
    location &&
      !weatherUnavailable &&
      customerProfile &&
      validStartingYear(startingYear) &&
      validAccounts
      ? {
          key: `${location.id}:${startingYear}:${startingCustomers}:${attempt}`,
          scope: location,
          message: (requestId: number): DataCenterSetupRequest => ({
            requestId,
            location,
            startingYear,
            customerProfile,
            startingCustomers,
          }),
        }
      : undefined,
    SETUP_WORKER,
  );
  const growthScenario =
    !weatherUnavailable && preparation.status === "ready"
      ? preparation.result
      : undefined;
  const demandW = demandAtTick(demandTick);
  const validArrival = validYear(arrivalYear) && arrivalYear > startingYear;
  const scenario = React.useMemo(
    () =>
      growthScenario && validArrival
        ? configureDataCenterGrowth(growthScenario, demandW, arrivalYear)
        : undefined,
    [growthScenario, validArrival, demandW, arrivalYear],
  );

  return (
    <ScreenPage
      id="listCard"
      className="screenDataCenterSetup"
      controllerEntry=".locationPicker input[role=combobox]"
      title="Explore data center growth"
      onBack={onBack}
    >
      <div className="scrollable">
        <div className="dataCenterSetupContent">
          {onResume && (
            <div className="dataCenterSetupResume">
              <Typography>Resume your current save?</Typography>
              <Button
                variant="outlined"
                data-dialog-primary={!scenario || undefined}
                onClick={onResume}
              >
                Resume game
              </Button>
            </div>
          )}
          <Typography>
            Explore what new data centers could mean for your local grid.
          </Typography>
          <LocationPicker
            showHeading={false}
            allowNearest
            searchLabel="Select a city"
            locations={cities}
            value={location || undefined}
            loading={loading}
            isLocationUnavailable={isLocationUnavailable}
            onChange={(selected) => {
              if (!isLocationUnavailable)
                void prefetchLocationWeather(selected);
              setLocation(selected);
              setDemandTick(wToSliderTick(100e6));
              setAccountsInput(undefined);
            }}
          />
          {location && (
            <div className="dataCenterSetupYears">
              <TextField
                select
                label="Start year"
                value={startingYearInput}
                slotProps={{ select: { native: true } }}
                onChange={(event) => {
                  const year = Number(event.target.value);
                  if (!validStartingYear(year)) return;
                  setStartingYearInput(String(year));
                  if (
                    arrivalInput !== undefined &&
                    Number(arrivalInput) <= year
                  ) {
                    setArrivalInput(String(year + 1));
                  }
                }}
              >
                {YEARS.slice(0, -1).map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </TextField>
              <span aria-hidden="true">-</span>
              <TextField
                select
                label="Data centers open"
                value={arrivalYear}
                slotProps={{ select: { native: true } }}
                onChange={(event) => {
                  const year = Number(event.target.value);
                  if (validYear(year) && year > startingYear)
                    setArrivalInput(String(year));
                }}
              >
                {YEARS.filter((year) => year > startingYear).map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </TextField>
            </div>
          )}
          {cityError && (
            <Alert severity="warning">
              The full city list couldn’t load. You can choose an available city
              or reload to try again.
            </Alert>
          )}
          {location && customerError && (
            <Alert
              severity="error"
              action={
                <Button
                  onClick={() => setCustomerAttempt((value) => value + 1)}
                >
                  Retry
                </Button>
              }
            >
              We couldn’t load local utility data. Check your connection and
              retry.
            </Alert>
          )}
          {(preparation.status === "loading" ||
            (location && !customerSources && !customerError)) && (
            <div className="dataCenterSetupProgress" role="status">
              <CircularProgress size={24} />
              <Typography>Preparing your example grid…</Typography>
            </div>
          )}
          {preparation.status === "error" && (
            <Alert
              severity="error"
              action={
                <Button onClick={() => setAttempt((value) => value + 1)}>
                  Retry preparation
                </Button>
              }
            >
              We couldn’t prepare this grid. Try a smaller account count or
              retry.
            </Alert>
          )}
          {location && (
            <section
              className="dataCenterSetupSummary"
              aria-labelledby="data-center-demand-label"
              aria-live="polite"
            >
              <div className="dataCenterSetupControls">
                <div className="dataCenterSetupPowerHeader">
                  <Typography
                    component="h2"
                    variant="h6"
                    id="data-center-demand-label"
                  >
                    How much extra power?
                  </Typography>
                  {growthScenario && (
                    <Typography
                      component="strong"
                      className="dataCenterSetupPowerValue"
                    >
                      {formatDemandPower(demandW)}
                    </Typography>
                  )}
                </div>
                {growthScenario && (
                  <div className="dataCenterSetupPower">
                    <Slider
                      aria-label="Power needed"
                      value={demandTick}
                      min={ZERO_DEMAND_TICK}
                      max={MAX_DEMAND_TICK}
                      step={1}
                      getAriaValueText={(tick) =>
                        formatDemandPower(demandAtTick(tick))
                      }
                      valueLabelFormat={(tick) =>
                        formatDemandPower(demandAtTick(tick))
                      }
                      valueLabelDisplay="auto"
                      onChange={(_event, value) =>
                        setDemandTick(Array.isArray(value) ? value[0] : value)
                      }
                    />
                    <div
                      className="dataCenterSetupPowerRange"
                      aria-hidden="true"
                    >
                      <span>0</span>
                      <span>
                        {formatDemandPower(demandAtTick(MAX_DEMAND_TICK))}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              {growthScenario?.facilities.some(
                (facility) => facility.label === "Modeled balancing reserve",
              ) && (
                <Typography
                  variant="body2"
                  color="textSecondary"
                  className="dataCenterSetupCaveat"
                >
                  Includes modeled gas backup where the game cannot reproduce
                  the regional supply.
                </Typography>
              )}
              <div className="dataCenterSetupDisclosures">
                {customerProfile && (
                  <details className="dataCenterSetupAssumptions dataCenterSetupGridSize">
                    <summary>
                      <span>
                        {accountsInput !== undefined
                          ? "Your grid size"
                          : "Grid size"}
                      </span>
                      {validAccounts && (
                        <span className="dataCenterSetupAccountCount">
                          {formatCount(startingCustomers!)} accounts
                        </span>
                      )}
                    </summary>
                    <div className="dataCenterSetupDisclosureBody dataCenterSetupGridSizeBody">
                      <TextField
                        label="Homes and businesses served"
                        value={(
                          accountsInput ?? String(startingCustomers ?? "")
                        ).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
                        slotProps={{ htmlInput: { inputMode: "numeric" } }}
                        error={!validAccounts}
                        helperText={
                          validAccounts
                            ? "Customer accounts, not population."
                            : "Enter a whole number from 1 to 100M."
                        }
                        onChange={(event) => {
                          const digits = event.target.value.replace(/,/g, "");
                          if (/^\d*$/.test(digits)) setAccountsInput(digits);
                        }}
                      />
                      <Typography variant="body2" color="textSecondary">
                        {accountsInput !== undefined
                          ? `Published reference: ${formatCount(customerProfile.customers)} accounts from `
                          : customerProfile.basis === "reference-utility"
                            ? "Example size based on "
                            : "Based on "}
                        <a
                          href={customerProfile.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {customerProfile.serviceArea}
                        </a>
                        {customerProfile.sourceYear
                          ? ` (${customerProfile.sourceYear})`
                          : ""}
                        .
                      </Typography>
                    </div>
                  </details>
                )}
                {growthScenario && (
                  <details className="dataCenterSetupAssumptions">
                    <summary>Assumptions</summary>
                    <div className="dataCenterSetupDisclosureBody">
                      <dl className="dataCenterSetupFacts">
                        <div>
                          <dt>Demand</dt>
                          <dd>
                            <p>
                              {customerProfile?.annualMWh ? (
                                <>
                                  Background electricity use is sized to{" "}
                                  {formatNumber(
                                    customerProfile.annualMWh / 1000000,
                                  )}{" "}
                                  TWh per year for {customerProfile.serviceArea}
                                  , using{" "}
                                  <a
                                    href={
                                      customerProfile.energySourceUrl ||
                                      customerProfile.sourceUrl
                                    }
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    published {customerProfile.energySourceYear}{" "}
                                    electricity sales
                                  </a>
                                  . Changing the account count scales this
                                  total.
                                </>
                              ) : (
                                <>
                                  Annual electricity use has no verified local
                                  reference; demand per account uses the game’s
                                  regional assumptions.
                                </>
                              )}
                            </p>
                            <p className="dataCenterSetupNote">
                              Published totals include existing data centers.
                              Their share and future growth use regional model
                              assumptions, rather than a measured local
                              inventory. Starting years use the same published
                              snapshot, shaped by local weather.
                              {customerProfile?.observedPeakW &&
                                " The demand curve also matches the territory’s reported annual peak."}
                            </p>
                          </dd>
                        </div>
                        <div>
                          <dt>Power mix</dt>
                          <dd>
                            {powerMix && (
                              <p>
                                Based on{" "}
                                <a
                                  href={powerMix.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {powerMix.geography} capacity data (
                                  {powerMix.year})
                                </a>
                                {powerMix.geothermalSourceUrl && (
                                  <>
                                    , supplemented by{" "}
                                    <a
                                      href={powerMix.geothermalSourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      IRENA geothermal capacity data
                                    </a>
                                  </>
                                )}
                                .
                              </p>
                            )}
                            <p className="dataCenterSetupNote">
                              Uses the region’s mix of power-generating
                              equipment, not its electricity output or your
                              city’s actual power plants.
                              {powerMix && startingYear > powerMix.year
                                ? " Later starts use the latest available mix, not a prediction."
                                : ""}
                            </p>
                          </dd>
                        </div>
                        <div>
                          <dt>Starting plants</dt>
                          <dd>
                            <p>
                              Sized to serve existing demand with a 5% model
                              supply margin, before your new data centers
                              arrive.
                            </p>
                            <table className="dataCenterSetupPlants">
                              <thead>
                                <tr>
                                  <th scope="col">Source</th>
                                  <th scope="col">Capacity</th>
                                </tr>
                              </thead>
                              <tbody>
                                {growthScenario.facilities.map(
                                  (facility, index) => (
                                    <tr key={`${facility.name}-${index}`}>
                                      <td>
                                        {facility.label
                                          ? `${facility.label} (${facility.name})`
                                          : facility.name ||
                                            (facility.fuel === "Sun"
                                              ? "Solar"
                                              : facility.fuel === "Uranium"
                                                ? "Nuclear"
                                                : facility.fuel)}
                                        {facility.hydroSiteId &&
                                          ` (${HYDRO_SITES[facility.hydroSiteId]?.name || facility.hydroSiteId})`}
                                      </td>
                                      <td>
                                        {formatWatts(facility.peakW || 0)}
                                      </td>
                                    </tr>
                                  ),
                                )}
                              </tbody>
                            </table>
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </details>
                )}
              </div>
            </section>
          )}
          {scenario && (
            <footer className="dataCenterSetupStart">
              <Button
                variant="contained"
                color="primary"
                size="large"
                endIcon={<AppIcon glyph={ArrowRightIcon} weight="bold" />}
                data-dialog-primary
                onClick={() => onStart(scenario)}
              >
                Start exploring
              </Button>
            </footer>
          )}
        </div>
      </div>
    </ScreenPage>
  );
}
