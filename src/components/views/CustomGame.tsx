import CoopLeaderboard from "../../multiplayer/LeaderboardTable";
import { coopScoreBoard } from "../../multiplayer/Leaderboard";
import { standardCoopSetup } from "../../multiplayer/StandardSetup";
import UtilityLogoPicker from "../base/UtilityLogoPicker";
import { currencyForLocation } from "../../helpers/Currency";
import { COOP_CUSTOM_FACILITY_LIMIT } from "../../Constants";
import { useMoney } from "../base/CurrencyContext";
import {
  getHydroAvailability,
  resolveStartingHydroSites,
} from "../../data/HydroSites";
import * as React from "react";
import {
  Avatar,
  Button,
  Card,
  CardHeader,
  Checkbox,
  FormControlLabel,
  IconButton,
  MenuItem,
  Select,
  SelectChangeEvent,
  Slider,
  Table,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { WorkspaceLoading } from "./Loading";
import AppIcon from "../base/AppIcon";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { DiceFiveIcon } from "@phosphor-icons/react/dist/csr/DiceFive";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import ScreenPage from "../base/ScreenPage";
import { ScreenHeaderStart } from "../base/ScreenHeader";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "../base/RemovalCollapse";
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash";
import { InfoIcon } from "@phosphor-icons/react/dist/csr/Info";
import { PlayCircleIcon } from "@phosphor-icons/react/dist/csr/PlayCircle";
import LocationPicker from "../base/LocationPicker";
import CouchLocationPicker from "../../couch/LocationPicker";
import { useOfflineWeather } from "../base/useOfflineWeather";
import ConceptIcon from "../base/ConceptIcon";
import InfoDialog from "../base/InfoDialog";
import DifficultyPicker from "../base/DifficultyPicker";
import CoopBrowseBar, {
  CoopStartButton,
  SetupHeaderActions,
  type FirstYearStatus,
} from "../base/CoopBrowseBar";
import { CityType, getCities, initCities } from "../../data/Cities";
import { GENERATORS, STORAGE } from "../../data/Facilities";
import { getViableLocationsRemaining } from "../../data/FacilitySites";
import { WEATHER_STARTING_YEAR } from "../../data/Weather";
import { inEraMoney } from "../../data/FuelPrices";
import {
  prepareCustomSetup,
  standardCustomRate,
} from "../../helpers/CustomSetup";
import { getStartingCustomers } from "../../data/LocationProfiles";
import { regionalMultiplayerLocations } from "../../data/MultiplayerRegions";
import { prefetchLocationWeather } from "../../OfflineWeatherData";
import { createCustomGameForecastWorker } from "../../helpers/CustomGameForecastClient";
import { createCustomGameFleetWorker } from "../../helpers/CustomGameFleetClient";
import {
  CustomGameFleetRequest,
  CustomGameFleetResponse,
} from "../../helpers/CustomGameFleet";
import {
  useWorkerRequest,
  WorkerRequestOptions,
} from "../base/useWorkerRequest";
import {
  CustomGameForecastRequest,
  CustomGameForecastResponse,
  YearOneOutlook,
  firstYearRequirement,
} from "../../helpers/CustomGameForecast";
import { getDateFromMinute } from "../../helpers/DateTime";
import { landmarkFleet, landmarkPlant } from "../../helpers/LandmarkPlants";
import { getScenarioLocation } from "../../helpers/Locations";
import { withRegionalStartingFleet } from "../../helpers/RegionalStartingFleet";
import {
  formatWattHours,
  formatWatts,
  formatForecastWatts,
  formatForecastNumber,
  formatCount,
  formatCustomerCount,
  formatFacilitySize,
} from "../../helpers/Format";
import { formatPricePerLargeMass, largeMassUnit } from "../../helpers/Units";
import { useUnits } from "../base/UnitsContext";
import { newSeed } from "../../helpers/Math";
import {
  readSetupPreferences,
  rememberSetup,
} from "../../multiplayer/SetupPreferences";
import {
  CoopSelectionType,
  DifficultyType,
  FacilityShoppingType,
  GameType,
  ScenarioFacilityType,
  ScenarioType,
} from "../../Types";

export interface StateProps {
  game: GameType;
  unlockedThrough?: DifficultyType;
  scenario: ScenarioType;
  /** Choosing with a co-op lobby: guests see the host's setup and can only mark Ready. */
  coop?: CoopSelectionType;
}

export interface DispatchProps {
  onBack: () => void;
  onDelta: (delta: Partial<GameType>) => void;
  onStart: (
    scenario: ScenarioType,
    buildStartingGrid?: boolean,
    branding?: Pick<GameType, "utilityLogo" | "utilityColor">,
  ) => void;
  /** A co-op host shares each change to the setup, including its preview seed. */
  onScenarioChange?: (
    scenario?: ScenarioType,
    buildStartingGrid?: boolean,
  ) => void;
}

export type Props = StateProps & DispatchProps;

// Only the floor is a real constraint: the recorded weather begins in WEATHER_STARTING_YEAR and
// the fuel prices in 1975, and a year before that has nothing to project forwards from. Forwards
// there is no limit - the weather forecast and the price projection both run indefinitely, so a
// 2100 start just plays eighty years of projection - and this is simply as far ahead as seemed
// worth offering. Stepped by decade because a dropdown is the wrong control for 121 rows.

/** One forecast, and the per-seat outlooks a co-op regional match adds. */
type YearOneForecast = Extract<
  CustomGameForecastResponse,
  { outlook: YearOneOutlook }
>;

const LATEST_STARTING_YEAR = 2100;
const STARTING_YEAR_STEP = 10;
const STARTING_YEARS = Array.from(
  {
    length:
      (LATEST_STARTING_YEAR - WEATHER_STARTING_YEAR) / STARTING_YEAR_STEP + 1,
  },
  (_v: unknown, i: number) => WEATHER_STARTING_YEAR + i * STARTING_YEAR_STEP,
);
const DURATION_YEARS = [1, 5, 10, 20, 40, 60, 100];
const FORECAST_DEBOUNCE_MS = 250;

// One worker for the whole setup screen, since each one has to load the simulation data first
const FORECAST_WORKER: WorkerRequestOptions<
  CustomGameForecastResponse,
  YearOneForecast
> = {
  // Called through, so tests can replace the client's factory
  createWorker: () => createCustomGameForecastWorker(),
  debounceMs: FORECAST_DEBOUNCE_MS,
  reuseWorker: true,
  read: (data) => ("outlook" in data ? { result: data } : undefined),
};

// The same worker pattern sizes the opening fleet; it is quick once simulation data is loaded.
const FLEET_WORKER: WorkerRequestOptions<
  CustomGameFleetResponse,
  ScenarioFacilityType[]
> = {
  // Called through, so tests can replace the client's factory
  createWorker: () => createCustomGameFleetWorker(),
  debounceMs: FORECAST_DEBOUNCE_MS,
  reuseWorker: true,
  read: (data) =>
    "facilities" in data ? { result: data.facilities } : undefined,
};

type OutlookState =
  | { status: "loading" }
  | { status: "invalid" }
  | { status: "error" }
  | { status: "ready"; outlook: YearOneForecast };

// The option nearest a value, used to keep the player's position in a list when the era under it
// moves.
function nearestIndex(options: number[], value: number): number {
  let best = 0;
  options.forEach((option: number, i: number) => {
    if (Math.abs(option - value) < Math.abs(options[best] - value)) {
      best = i;
    }
  });
  return best;
}

const STARTING_CASH = [100000000, 200000000, 500000000, 1000000000];
const FEES_PER_TON = [0, 20, 50, 100];
const GENERATOR_SIZES_W = [
  100000000, 250000000, 500000000, 1000000000, 2000000000,
];
const STORAGE_SIZES_WH = [100000000, 500000000, 1000000000, 2000000000];

interface TechnologyType {
  name: string;
  storage: boolean;
  maxSize: number; // maxPeakW for generators, maxPeakWh for storage
}

/**
 * The technologies buildable in a given year, straight from the same functions initGame resolves
 * starting facilities against - so the picker can't offer something that would be silently dropped
 * on the way into the game (no solar before 1982, no batteries before 2008, and so on).
 */
function technologiesFor(
  scenario: ScenarioType,
  difficulty: DifficultyType,
): TechnologyType[] {
  // Only the fields those two read; a full game state doesn't exist yet at setup time
  const state = {
    date: getDateFromMinute(0, scenario.startingYear),
    startingYear: scenario.startingYear,
    difficulty,
    feePerKgCO2e: scenario.feePerKgCO2e,
    seed: 0,
    facilities: [],
    commissionedHydroSiteIds: [],
    scenarioId: 0,
    customScenario: scenario,
    location: getScenarioLocation(scenario),
  } as unknown as GameType;
  // GENERATORS and STORAGE have already filtered out whatever isn't available in the year
  return [
    ...GENERATORS(state, GENERATOR_SIZES_W[0], [], []).map((g) => ({
      name: g.name,
      storage: false,
      maxSize: g.maxPeakW,
    })),
    ...STORAGE(state, STORAGE_SIZES_WH[0]).map((s) => ({
      name: s.name,
      storage: true,
      maxSize: s.maxPeakWh,
    })),
  ];
}

/**
 * Whether the picker can offer a technology. One can be available in a year and still cap out
 * below the smallest plant on offer - batteries were 50MWh-scale in 2010 - which would leave
 * nothing to pick. A starting fleet may still hold a smaller one (a few megawatts of geothermal).
 */
function offeredInPicker(t: TechnologyType): boolean {
  return (
    t.maxSize >=
    (t.name === "Hydro"
      ? 1000000
      : (t.storage ? STORAGE_SIZES_WH : GENERATOR_SIZES_W)[0])
  );
}

function facilityName(facility: Partial<FacilityShoppingType>): string {
  return (facility.name as string) || "";
}

function facilitySize(facility: Partial<FacilityShoppingType>): string {
  return formatFacilitySize({
    peakW: facility.peakW || 0,
    peakWh: facility.peakWh,
  });
}

function demandServedLabel(outlook: YearOneOutlook): string {
  const percent = outlook.demandServed * 100;
  // Preserve a near-100% annual deficit without hiding surplus generation.
  if (percent >= 99 && percent < 100) {
    return "<100%";
  }
  return `${formatForecastNumber(percent)}%`;
}

function facilitiesForStartingCustomers(
  scenario: ScenarioType,
  startingCustomers: number,
): ScenarioFacilityType[] {
  const previousCustomers =
    scenario.startingCustomers ||
    getStartingCustomers(getScenarioLocation(scenario));
  if (previousCustomers <= 0 || previousCustomers === startingCustomers) {
    return scenario.facilities;
  }
  const scale = startingCustomers / previousCustomers;
  return scenario.facilities.map((facility: ScenarioFacilityType) =>
    facility.peakW && !facility.peakWh
      ? { ...facility, peakW: Math.round(facility.peakW * scale) }
      : facility,
  );
}

export default function CustomGame(props: Props): React.JSX.Element {
  const { game, onBack, onDelta, onStart } = props;
  const [utilityLogo, setLogo] = React.useState<GameType["utilityLogo"]>();
  const [utilityColor, setColor] = React.useState<GameType["utilityColor"]>();
  const units = useUnits();
  const local = !!props.coop?.local;
  // Online and couch share the two setup modes. Location and difficulty stay
  // available in both; the selected mode controls which rules are editable.
  const coop = !!props.coop;
  const host = props.coop?.role === "host";
  const [remembered] = React.useState(() =>
    host ? readSetupPreferences(local) : undefined,
  );
  // Older remembered settings describe an editable game. Keep them as a Custom draft.
  const [editingRules, setEditingRules] = React.useState(
    () =>
      host &&
      (remembered?.customSetup ?? props.scenario.coopSetupMode === "custom"),
  );
  const customDraft = React.useRef(
    remembered?.customDraft ??
      (remembered && remembered.customSetup === undefined
        ? {
            scenario: remembered.scenario,
            buildStartingGrid: remembered.buildStartingGrid,
          }
        : undefined),
  );
  const guest = props.coop?.role === "guest";
  const customRules =
    !coop ||
    (guest ? props.scenario.coopSetupMode !== "standard" : editingRules);
  const warnUnranked = guest
    ? props.scenario.coopSetupMode === "custom"
    : editingRules;
  const [scenario, setScenario] = React.useState<ScenarioType>(() =>
    host && !editingRules
      ? standardCoopSetup(
          getScenarioLocation(remembered?.scenario ?? props.scenario),
        )
      : prepareCustomSetup(
          remembered?.scenario ??
            (local
              ? withRegionalStartingFleet({
                  ...props.scenario,
                  startingCustomers: getStartingCustomers(
                    getScenarioLocation(props.scenario),
                  ),
                })
              : !coop && props.scenario.startingFleetSource === "regional"
                ? withRegionalStartingFleet(props.scenario)
                : props.scenario),
        ),
  );
  const scenarioCurrency = currencyForLocation(
    getScenarioLocation(scenario),
    scenario.startingYear,
  );
  const { currency, formatMoneyConcise } = useMoney(scenarioCurrency);
  const [ownershipDialogOpen, setOwnershipDialogOpen] = React.useState(false);
  const [feeDialogOpen, setFeeDialogOpen] = React.useState(false);
  const [addName, setAddName] = React.useState("");
  const [addSize, setAddSize] = React.useState(GENERATOR_SIZES_W[2]);
  const facilityKeys = React.useRef(
    new WeakMap<ScenarioFacilityType, number>(),
  );
  const nextFacilityKey = React.useRef(0);
  const removedKey = React.useRef<string>();
  const focusAfterRemoval = React.useRef<{ target: HTMLElement | null }>();
  const startingGridControl = React.useRef<HTMLButtonElement>(null);
  const facilityKey = (facility: ScenarioFacilityType) => {
    let key = facilityKeys.current.get(facility);
    if (key === undefined) {
      key = nextFacilityKey.current++;
      facilityKeys.current.set(facility, key);
    }
    return `starting-facility-${key}`;
  };
  const previewSeed = React.useRef(scenario.seed ?? newSeed());
  const [buildOwnGrid, setStartingGrid] = React.useState(
    remembered?.buildStartingGrid ?? true,
  );
  const buildStartingGrid = guest
    ? !!props.coop?.buildStartingGrid
    : coop && (!customRules || buildOwnGrid);
  React.useEffect(() => {
    if (host)
      rememberSetup(local, {
        scenario,
        buildStartingGrid,
        difficulty: game.difficulty,
        customSetup: editingRules,
        customDraft: customDraft.current,
      });
  }, [host, local, scenario, buildStartingGrid, game.difficulty, editingRules]);
  const atCoopFacilityLimit =
    host && scenario.facilities.length >= COOP_CUSTOM_FACILITY_LIMIT;
  const overCoopFacilityLimit =
    host && scenario.facilities.length > COOP_CUSTOM_FACILITY_LIMIT;
  const coopFacilityLimitNoticeId = React.useId();
  const setupModeDescriptionId = React.useId();
  // The starting fleet is the local grid's blend, sized to the customers it serves. It is made
  // again whenever the location, era or customers change, until the player builds their own.
  const [fleetAttempt, setFleetAttempt] = React.useState(0);
  const [fleetStale, setFleetStale] = React.useState(
    () => !guest && scenario.startingFleetSource === "regional",
  );
  // A guest's setup is whatever the host is showing, seed included, so forecasts match too.
  React.useEffect(() => {
    if (!guest) return;
    previewSeed.current = props.scenario.seed ?? previewSeed.current;
    setScenario(prepareCustomSetup(props.scenario));
  }, [guest, props.scenario]);
  const technologies = React.useMemo(
    () => technologiesFor(scenario, game.difficulty),
    [scenario, game.difficulty],
  );
  const offered = React.useMemo(
    () => technologies.filter(offeredInPicker),
    [technologies],
  );
  const adding = offered.find((t) => t.name === addName);
  const hydroSetup = React.useMemo(() => {
    const location = getScenarioLocation(scenario);
    try {
      if (!location)
        throw new Error("Choose a location before starting the game.");
      const fleet =
        scenario.startingFleetSource === "manual" && !scenario.mod
          ? landmarkFleet(
              scenario.facilities,
              location.id,
              scenario.startingYear,
              true,
            )
          : scenario.facilities;
      const assignments = resolveStartingHydroSites(location, fleet);
      const remaining = getHydroAvailability(
        {
          location,
          facilities: [],
          commissionedHydroSiteIds: assignments.filter(
            (id): id is string => !!id,
          ),
          scenarioId: 0,
          customScenario: scenario,
        },
        1000000,
      );
      return {
        error: "",
        maxima:
          remaining.status === "available"
            ? remaining.remaining.map((site) => site.maxPeakW)
            : [],
        fleet,
      };
    } catch (error) {
      return {
        error:
          error instanceof Error
            ? error.message
            : "Invalid starting Hydro fleet.",
        maxima: [],
        fleet: scenario.facilities,
      };
    }
  }, [scenario]);
  const sizesFor = (technology?: TechnologyType) =>
    [
      ...new Set([
        ...(technology?.storage ? STORAGE_SIZES_WH : GENERATOR_SIZES_W),
        ...(technology?.name === "Hydro" ? hydroSetup.maxima : []),
      ]),
    ]
      .filter(
        (size) =>
          !technology ||
          (size <= technology.maxSize &&
            (technology.name !== "Hydro" ||
              hydroSetup.maxima.some((max) => max >= size))),
      )
      .sort((a, b) => a - b);
  const sizes = sizesFor(adding);
  const selectedSize = sizes.includes(addSize) ? addSize : sizes[0];
  // What the utility starts with, what a kilowatt hour may be charged at, and what a ton of CO2e
  // may be feed, in the money of the year the game starts in. All move with the starting year,
  // which is why changing that year has to re-quote whatever was already chosen rather than
  // leaving a 2020 amount on a 2080 game -- see changeStartingYear below.
  const cashOptions = React.useMemo(
    () =>
      STARTING_CASH.map((cash: number) =>
        inEraMoney(cash, scenario.startingYear),
      ),
    [scenario.startingYear],
  );
  const feeOptions = React.useMemo(
    () => FEES_PER_TON.map((f: number) => inEraMoney(f, scenario.startingYear)),
    [scenario.startingYear],
  );

  // Every place that can be picked: the six in the bundle to begin with, and every city with
  // downloaded weather once the index arrives, which is a download rather than a rebuild
  const [cities, setCities] = React.useState<CityType[]>(getCities);
  const [citiesLoading, setCitiesLoading] = React.useState(true);
  React.useEffect(() => {
    let live = true;
    initCities().then((loaded: CityType[]) => {
      if (live) {
        setCities(loaded);
        setCitiesLoading(false);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  // Plus, if the scenario is being played somewhere the index doesn't list, that place too -- a
  // custom game may carry a location no catalogue has heard of, and a picker whose value isn't
  // one of its options renders blank and drops the choice on the next edit. Listed last, under
  // its own heading, so it doesn't shuffle the rest of the list around.
  const current = getScenarioLocation(scenario);
  const landmark = current && landmarkPlant(current.id, scenario.startingYear);
  const selectableLocations = React.useMemo(
    () =>
      current && !cities.some((c: CityType) => c.id === current.id)
        ? [...cities, { ...current, region: "Custom" }]
        : cities,
    [current, cities],
  );
  const location = selectableLocations.find(
    (c: CityType) => c.id === current?.id,
  );
  const isLocationUnavailable = useOfflineWeather(selectableLocations, current);
  const weatherUnavailable = !!current && !!isLocationUnavailable?.(current);
  const players = props.coop?.players;
  const gridCount = Math.max(2, players?.length ?? 0);
  const board =
    coop &&
    !customRules &&
    coopScoreBoard(
      {
        ...scenario,
        coopSetupMode: "standard",
      },
      game.difficulty,
      gridCount,
    );
  const leaderboard = board && current && (
    <CoopLeaderboard
      key={JSON.stringify(board)}
      board={board}
      locationName={current.name}
    />
  );
  const plannedLocations = React.useMemo(
    () =>
      coop && !guest
        ? regionalMultiplayerLocations(current, gridCount, cities)
        : undefined,
    [coop, guest, current, gridCount, cities],
  );
  const guestLocations = props.coop?.regionalLocations;
  const regionBlocked =
    coop &&
    (guest ? guestLocations?.length === 0 : citiesLoading || !plannedLocations);

  // The match's starting cities, for a first-year forecast per seat: the host quotes the
  // assignment it will make, and each guest receives the host's.
  const seatLocations = React.useMemo(() => {
    if (!coop || local) return undefined;
    const seats = guest ? guestLocations : plannedLocations;
    return seats?.length ? [...seats] : undefined;
  }, [coop, local, guest, guestLocations, plannedLocations]);

  // Retained plants use the selected year's technology limits and their actual capacities.
  // Conventional Hydro is checked against individual sites above.
  const claimedSites: Array<{ name: string }> = [];
  const unavailable = scenario.facilities.filter(
    (f: Partial<FacilityShoppingType>) => {
      const name = facilityName(f);
      const technology = technologies.find((t) => t.name === name);
      if (!technology) return true;
      if (name === "Hydro") return false;
      const capacity = (technology.storage ? f.peakWh : f.peakW) ?? 0;
      if (capacity > technology.maxSize) return true;
      const sitesRemaining = getViableLocationsRemaining(
        location,
        claimedSites,
        name,
      );
      claimedSites.push({ name });
      return sitesRemaining === 0;
    },
  );

  const forecastInvalid = unavailable.length > 0 || !!hydroSetup.error;
  const [customFacilities, setCustomFacilities] = React.useState(false);
  const facilitiesHidden =
    (coop && !customRules) ||
    (!coop && !customFacilities) ||
    local ||
    (buildStartingGrid && !forecastInvalid && !overCoopFacilityLimit);
  React.useLayoutEffect(() => {
    const pending = focusAfterRemoval.current;
    if (!pending) return;
    focusAfterRemoval.current = undefined;
    (facilitiesHidden ? startingGridControl.current : pending.target)?.focus();
  });
  const forecastLocation = getScenarioLocation(scenario);
  // While the grid is being sized the fleet on screen is about to be replaced, so there is
  // nothing worth forecasting or starting yet.
  const fleetSizing =
    fleetStale && !guest && !!forecastLocation && !weatherUnavailable;
  const fleet = useWorkerRequest(
    fleetSizing && forecastLocation
      ? {
          // Only the grid itself changes what it takes to serve it
          key: [
            forecastLocation.id,
            fleetAttempt,
            scenario.startingYear,
            scenario.startingCustomers ||
              getStartingCustomers(forecastLocation),
            scenario.seed ?? previewSeed.current,
          ].join(":"),
          message: (requestId: number): CustomGameFleetRequest => ({
            requestId,
            scenario: {
              ...scenario,
              locationId: forecastLocation.id,
              location: forecastLocation,
            },
            seed: scenario.seed ?? previewSeed.current,
          }),
        }
      : undefined,
    FLEET_WORKER,
  );
  React.useEffect(() => {
    if (!fleetSizing) return;
    if (fleet.status === "ready") {
      setScenario((current: ScenarioType) => ({
        ...current,
        facilities: fleet.result,
      }));
      setFleetStale(false);
    } else if (!local && (!coop || customRules) && fleet.status === "error") {
      // Keep the fleet it had; the outlook says whether it serves the grid.
      setFleetStale(false);
    }
  }, [fleet, fleetSizing, local, coop, customRules]);
  const setupBlocked =
    fleetSizing ||
    forecastInvalid ||
    weatherUnavailable ||
    overCoopFacilityLimit ||
    (local && !scenario.facilities.length);
  const startDisabled = setupBlocked || regionBlocked;
  const currentSetup = React.useMemo(
    () => ({
      ...scenario,
      ...(coop && {
        coopSetupMode: customRules
          ? ("custom" as const)
          : ("standard" as const),
      }),
      seed: scenario.seed ?? previewSeed.current,
    }),
    [scenario, coop, customRules],
  );
  const resetFleet = () => {
    setFleetStale(true);
    setScenario(prepareCustomSetup(withRegionalStartingFleet(scenario)));
  };
  const startGame = () => {
    if (guest || startDisabled) return;
    const setup = currentSetup;
    if (!coop && (utilityLogo || utilityColor))
      onStart(setup, undefined, { utilityLogo, utilityColor });
    else if (buildStartingGrid) onStart(setup, true);
    else onStart(setup);
  };
  const addBlocked =
    guest || fleetSizing || atCoopFacilityLimit || !adding || !selectedSize;
  const { onScenarioChange } = props;
  React.useEffect(() => {
    if (!guest)
      onScenarioChange?.(
        setupBlocked || fleetStale || (coop && citiesLoading)
          ? undefined
          : currentSetup,
        ...(buildStartingGrid ? [true] : []),
      );
  }, [
    buildStartingGrid,
    fleetStale,
    guest,
    setupBlocked,
    coop,
    citiesLoading,
    currentSetup,
    onScenarioChange,
  ]);
  const forecast = useWorkerRequest(
    facilitiesHidden ||
      buildStartingGrid ||
      forecastInvalid ||
      weatherUnavailable ||
      !forecastLocation ||
      fleetSizing
      ? undefined
      : {
          // Anything that changes the scenario is a new request
          key: `${game.difficulty}:${(seatLocations ?? [])
            .map((city) => city.id)
            .join(",")}`,
          scope: scenario,
          message: (requestId: number): CustomGameForecastRequest => ({
            requestId,
            scenario: {
              ...scenario,
              locationId: forecastLocation.id,
              location: forecastLocation,
            },
            difficulty: game.difficulty,
            seed: scenario.seed ?? previewSeed.current,
            ...(seatLocations && { seatLocations }),
          }),
        },
    FORECAST_WORKER,
  );
  // The outlook is optional: a worker failure reads as unavailable without blocking Play
  const outlook: OutlookState = fleetSizing
    ? { status: "loading" }
    : forecastInvalid
      ? { status: "invalid" }
      : weatherUnavailable || !forecastLocation || forecast.status === "error"
        ? { status: "error" }
        : forecast.status === "ready"
          ? { status: "ready", outlook: forecast.result }
          : { status: "loading" };

  // A regional co-op seat reads its own city's forecast, not the anchor's; solo and the host
  // read the shared setup itself.
  const viewerSeatIndex = props.coop?.selfId
    ? props.coop.players.findIndex((player) => player.id === props.coop?.selfId)
    : -1;
  const viewerOutlook =
    outlook.status === "ready"
      ? (outlook.outlook.seatOutlooks?.[viewerSeatIndex] ??
        outlook.outlook.outlook)
      : undefined;

  // The bar's setup line and the Ready gate, in the words the co-op bar reads: a forecast that
  // is still running must settle first, one that cannot run does not hold Ready, and a finished
  // forecast stands against the difficulty's share of demand. "Build your own" runs no setup
  // forecast at all, so it is unverifiable rather than forever pending.
  const firstYear: FirstYearStatus | undefined = (() => {
    if (!coop || local) return undefined;
    if (outlook.status === "ready" && viewerOutlook)
      return {
        status: "ready",
        served: viewerOutlook.demandServed,
        required: firstYearRequirement(game.difficulty),
      };
    if (
      buildStartingGrid ||
      fleetSizing ||
      forecastInvalid ||
      weatherUnavailable ||
      !forecastLocation
    )
      return { status: "unavailable" };
    return forecast.status === "error"
      ? { status: "unavailable" }
      : { status: "loading" };
  })();

  // A guest's setup only ever changes when the host's does.
  const change = (delta: Partial<ScenarioType>) => {
    if (guest) return;
    const next = { ...scenario, ...delta };
    setScenario(
      prepareCustomSetup(
        next.startingFleetSource === "regional" &&
          delta.startingYear !== undefined
          ? withRegionalStartingFleet(next)
          : next,
      ),
    );
  };

  const changeStartingCustomers = (
    startingCustomers: number,
    delta: Partial<ScenarioType> = {},
  ) => {
    if (guest) return;
    if (scenario.startingFleetSource === "regional") setFleetStale(true);
    setScenario((currentScenario: ScenarioType) => {
      const next = { ...currentScenario, ...delta, startingCustomers };
      return prepareCustomSetup(
        next.startingFleetSource === "regional"
          ? withRegionalStartingFleet(next)
          : {
              ...next,
              facilities: facilitiesForStartingCustomers(
                currentScenario,
                startingCustomers,
              ),
            },
      );
    });
  };

  /**
   * Moving the game's era, and carrying the prices that are quoted in it along.
   *
   * The player picked "the cheapest rate" or "the middling carbon fee", not a literal number of
   * cents, so the same position in each list is what survives the move. Rolling 2020 forward to
   * 2080 and leaving seven cents behind would silently hand back a game that cannot be won.
   */
  const changeStartingYear = (startingYear: number) => {
    const cash = coop ? undefined : nearestIndex(cashOptions, scenario.cash);
    const fee = nearestIndex(feeOptions, scenario.feePerKgCO2e * 1000);
    if (scenario.startingFleetSource === "regional") setFleetStale(true);
    change({
      startingYear,
      cash:
        cash === undefined
          ? inEraMoney(
              props.scenario.cash,
              startingYear,
              props.scenario.startingYear,
            )
          : inEraMoney(STARTING_CASH[cash], startingYear),
      dollarsPerkWh: standardCustomRate({ ...scenario, startingYear }),
      feePerKgCO2e: inEraMoney(FEES_PER_TON[fee], startingYear) / 1000,
    });
  };

  const addFacility = () => {
    if (addBlocked) return;
    const facility = adding.storage
      ? { name: adding.name, peakWh: selectedSize }
      : { name: adding.name, peakW: selectedSize };
    setFleetStale(false);
    change({
      startingFleetSource: "manual",
      facilities: [...scenario.facilities, facility],
    });
  };

  const removeFacility = (index: number, trigger: HTMLButtonElement) => {
    if (guest) return;
    // The player now owns the fleet: a pending sizing must not replace what they just changed.
    setFleetStale(false);
    removedKey.current = facilityKey(scenario.facilities[index]);
    const row = trigger.closest(".startingFacility");
    const activeRows = Array.from(
      row?.parentElement?.querySelectorAll(".startingFacility:not([inert])") ??
        [],
    );
    const position = row ? activeRows.indexOf(row) : -1;
    const neighbor = activeRows[position + 1] ?? activeRows[position - 1];
    focusAfterRemoval.current = {
      target: neighbor
        ? neighbor.querySelector<HTMLButtonElement>("button")
        : document.getElementById("addFacilityName"),
    };
    change({
      startingFleetSource: "manual",
      facilities: scenario.facilities.filter(
        (_f: Partial<FacilityShoppingType>, i: number) => i !== index,
      ),
    });
  };

  const difficultyRow = (
    <TableRow>
      <TableCell>Difficulty</TableCell>
      <TableCell>
        {/* Difficulty lives on the game, as it does on scenario details. */}
        <DifficultyPicker
          id="difficulty"
          variant="select"
          value={game.difficulty}
          onChange={(difficulty) => onDelta({ difficulty })}
          readOnly={guest}
          unlockedThrough={props.unlockedThrough}
        />
      </TableCell>
    </TableRow>
  );
  const chooseLocation = (picked: CityType) => {
    if (!isLocationUnavailable) void prefetchLocationWeather(picked);
    changeStartingCustomers(getStartingCustomers(picked), {
      locationId: picked.id,
      location: picked,
    });
  };
  // Keep the picker mounted on subsequent edits so controller focus stays put.
  const [setupOpened, setSetupOpened] = React.useState(false);
  const preparingSetup = coop && fleetSizing && fleet.status !== "error";
  React.useEffect(() => {
    if (!preparingSetup) setSetupOpened(true);
  }, [preparingSetup]);
  const loadingSetup = !setupOpened && preparingSetup;

  const regionalGridNote = players &&
    location &&
    regionBlocked &&
    (guest || !citiesLoading) && (
      <Typography
        component="p"
        variant="body2"
        color="textSecondary"
        role="status"
        sx={{ mt: 1 }}
      >
        {guest ? "The host needs to choose" : "Choose"} a location with enough
        nearby cities for {gridCount} players.
      </Typography>
    );

  const changeSetupMode = (mode: "standard" | "custom") => {
    if (guest || (mode === "custom") === editingRules) return;
    if (editingRules) {
      customDraft.current = { scenario, buildStartingGrid: buildOwnGrid };
      setScenario(standardCoopSetup(getScenarioLocation(scenario)));
    } else {
      const rememberedDraft = customDraft.current;
      setScenario(rememberedDraft?.scenario ?? scenario);
      setStartingGrid(rememberedDraft?.buildStartingGrid ?? true);
    }
    setFleetStale(
      mode === "standard" ||
        (customDraft.current?.scenario ?? scenario).startingFleetSource ===
          "regional",
    );
    setEditingRules(mode === "custom");
  };
  const setupMode =
    coop &&
    (guest ? (
      <Typography variant="h6" component="h2" sx={{ mx: 2 }}>
        {props.scenario.coopSetupMode === "standard"
          ? "Standard"
          : warnUnranked
            ? "Custom"
            : "—"}
      </Typography>
    ) : (
      <ToggleButtonGroup
        className="coopModes"
        exclusive
        value={customRules ? "custom" : "standard"}
        aria-label="Game mode"
        disabled={props.coop?.starting}
        onChange={(_event, mode) => {
          if (mode === "standard" || mode === "custom") changeSetupMode(mode);
        }}
      >
        <ToggleButton
          value="standard"
          aria-label="Standard"
          aria-describedby={setupModeDescriptionId + "-standard"}
        >
          <strong>Standard</strong>
          <Typography
            component="span"
            variant="body2"
            id={setupModeDescriptionId + "-standard"}
          >
            Set a high score together
          </Typography>
        </ToggleButton>
        <ToggleButton
          value="custom"
          aria-label="Custom"
          aria-describedby={setupModeDescriptionId + "-custom"}
        >
          <strong>Custom</strong>
          <Typography
            component="span"
            variant="body2"
            id={setupModeDescriptionId + "-custom"}
          >
            Play by your own rules
          </Typography>
        </ToggleButton>
      </ToggleButtonGroup>
    ));

  const startAction = props.coop ? (
    <CoopStartButton
      coop={props.coop}
      disabled={startDisabled}
      firstYear={firstYear}
      onStart={startGame}
      size="medium"
    />
  ) : (
    <Button
      className="screenHeaderStart"
      data-dialog-primary
      size="medium"
      variant="contained"
      color="primary"
      startIcon={<AppIcon glyph={PlayCircleIcon} />}
      disabled={startDisabled}
      onClick={startGame}
    >
      Start
    </Button>
  );
  const editor = loadingSetup ? (
    <WorkspaceLoading />
  ) : (
    <div className={local ? undefined : "scrollable"}>
      {setupMode}
      {!local && (
        <div className="customSetupHeader">
          <Typography variant="h6" component="h2">
            Location
          </Typography>
        </div>
      )}
      <fieldset className="coopFieldset" disabled={guest}>
        {!local && (
          <>
            <LocationPicker
              showHeading={false}
              locations={selectableLocations}
              value={location}
              loading={citiesLoading}
              isLocationUnavailable={isLocationUnavailable}
              onChange={chooseLocation}
            />
            {regionalGridNote}
          </>
        )}
      </fieldset>
      <div className={leaderboard ? "coopStandardSetup" : undefined}>
        <fieldset className="coopFieldset" disabled={guest}>
          <div
            className={
              local
                ? "customSetupColumns couchCustomSetup"
                : "customSetupColumns"
            }
          >
            <section
              className="customSetupSettings"
              aria-labelledby={
                local ? undefined : "custom-setup-settings-heading"
              }
            >
              {!local && (
                <Typography
                  id="custom-setup-settings-heading"
                  variant="h6"
                  component="h2"
                  className="customSetupSectionHeading"
                >
                  Game setup
                </Typography>
              )}
              {!coop && (
                <UtilityLogoPicker
                  logo={utilityLogo}
                  utilityColor={utilityColor}
                  onChange={(logo) => setLogo(logo ?? undefined)}
                  onColor={(color) => setColor(color ?? undefined)}
                />
              )}
              <Table size="small" id="gameSetupTable">
                <TableBody>
                  {coop && !local && difficultyRow}
                  {local && (
                    <>
                      <TableRow>
                        <TableCell>Location</TableCell>
                        <TableCell>
                          <CouchLocationPicker
                            cities={selectableLocations}
                            value={location}
                            loading={citiesLoading}
                            isUnavailable={isLocationUnavailable}
                            onChange={chooseLocation}
                          />
                          {regionalGridNote}
                        </TableCell>
                      </TableRow>
                      {difficultyRow}
                    </>
                  )}
                  <TableRow hidden={coop}>
                    <TableCell>Customers</TableCell>
                    <TableCell>
                      <Slider
                        disabled={guest}
                        aria-label="Starting customers"
                        min={100000}
                        max={5000000}
                        step={50000}
                        value={
                          scenario.startingCustomers ||
                          getStartingCustomers(getScenarioLocation(scenario))
                        }
                        valueLabelDisplay="auto"
                        valueLabelFormat={(value: number) =>
                          `${formatCustomerCount(value)} customers`
                        }
                        onChange={(_event: Event, value: number | number[]) =>
                          changeStartingCustomers(
                            Array.isArray(value) ? value[0] : value,
                          )
                        }
                      />
                      <Typography variant="caption" color="textSecondary">
                        {formatCount(
                          scenario.startingCustomers ||
                            getStartingCustomers(getScenarioLocation(scenario)),
                        )}
                      </Typography>
                    </TableCell>
                  </TableRow>
                  <TableRow hidden={!customRules}>
                    <TableCell>Start year</TableCell>
                    <TableCell>
                      <Select
                        disabled={guest}
                        id="startingYear"
                        inputProps={{ "aria-label": "Starting year" }}
                        value={scenario.startingYear}
                        onChange={(e: SelectChangeEvent<number>) =>
                          changeStartingYear(Number(e.target.value))
                        }
                      >
                        {STARTING_YEARS.map((y: number) => {
                          return (
                            <MenuItem value={y} key={y}>
                              {y}
                            </MenuItem>
                          );
                        })}
                      </Select>
                    </TableCell>
                  </TableRow>
                  <TableRow hidden={!customRules}>
                    <TableCell>Duration</TableCell>
                    <TableCell>
                      <Select
                        disabled={guest}
                        id="duration"
                        inputProps={{ "aria-label": "Duration" }}
                        value={scenario.durationMonths}
                        onChange={(e: SelectChangeEvent<number>) =>
                          change({ durationMonths: Number(e.target.value) })
                        }
                      >
                        {Array.from(
                          new Set([
                            ...DURATION_YEARS,
                            scenario.durationMonths / 12,
                          ]),
                        )
                          .sort((a, b) => a - b)
                          .map((y: number) => {
                            return (
                              <MenuItem value={y * 12} key={y}>
                                {y} {y === 1 ? "year" : "years"}
                              </MenuItem>
                            );
                          })}
                      </Select>
                    </TableCell>
                  </TableRow>
                  <TableRow hidden={!customRules}>
                    <TableCell>
                      <span className="customSetupLabel">
                        Ownership
                        <IconButton
                          onClick={() => setOwnershipDialogOpen(true)}
                          data-controller-secondary
                          aria-label="Compare ownership types"
                          color="primary"
                          size="small"
                        >
                          <AppIcon glyph={InfoIcon} weight="fill" />
                        </IconButton>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Select
                        disabled={guest}
                        id="ownership"
                        inputProps={{ "aria-label": "Ownership" }}
                        value={scenario.ownership}
                        onChange={(
                          e: SelectChangeEvent<ScenarioType["ownership"]>,
                        ) =>
                          change({
                            ownership: e.target
                              .value as ScenarioType["ownership"],
                          })
                        }
                      >
                        <MenuItem value="Investor">
                          Investor-owned utility
                        </MenuItem>
                        <MenuItem value="Public">
                          Publicly owned utility
                        </MenuItem>
                      </Select>
                    </TableCell>
                  </TableRow>
                  <TableRow hidden={coop}>
                    <TableCell>Cash</TableCell>
                    <TableCell>
                      <Select
                        disabled={guest}
                        id="cash"
                        inputProps={{ "aria-label": "Starting cash" }}
                        value={scenario.cash}
                        onChange={(e: SelectChangeEvent<number>) =>
                          change({ cash: Number(e.target.value) })
                        }
                      >
                        {cashOptions.map((c: number) => {
                          return (
                            <MenuItem value={c} key={c}>
                              {formatMoneyConcise(c)}
                            </MenuItem>
                          );
                        })}
                      </Select>
                    </TableCell>
                  </TableRow>
                  <TableRow hidden={!customRules}>
                    <TableCell>
                      <span className="customSetupLabel">
                        Carbon fee
                        <IconButton
                          onClick={() => setFeeDialogOpen(true)}
                          data-controller-secondary
                          aria-label="What is a carbon fee?"
                          color="primary"
                          size="small"
                        >
                          <AppIcon glyph={InfoIcon} weight="fill" />
                        </IconButton>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Select
                        disabled={guest}
                        id="feePerKgCO2e"
                        inputProps={{ "aria-label": "Carbon fee" }}
                        value={scenario.feePerKgCO2e}
                        onChange={(e: SelectChangeEvent<number>) =>
                          change({ feePerKgCO2e: Number(e.target.value) })
                        }
                      >
                        {feeOptions.map((f: number) => {
                          return (
                            <MenuItem value={f / 1000} key={f}>
                              {/* The options are set per tonne, and the value stays per kilogram
                            whichever way it is quoted - only the label moves */}
                              {formatPricePerLargeMass(
                                f / 1000,
                                units,
                                currency,
                              )}
                            </MenuItem>
                          );
                        })}
                      </Select>
                    </TableCell>
                  </TableRow>
                  {!coop && difficultyRow}
                  <TableRow hidden={coop}>
                    <TableCell>Seed</TableCell>
                    <TableCell>
                      {/* Everything random in a run - weather, fuel prices - comes from the seed, so
                    the same seed and settings produce the same game */}
                      <div className="customSeedField">
                        <TextField
                          id="seed"
                          disabled={guest}
                          variant="standard"
                          placeholder="Random"
                          slotProps={{
                            htmlInput: {
                              "aria-label": "Seed",
                              inputMode: "numeric",
                              pattern: "[0-9]*",
                            },
                          }}
                          value={
                            scenario.seed === undefined ? "" : scenario.seed
                          }
                          onChange={(
                            e: React.ChangeEvent<HTMLInputElement>,
                          ) => {
                            const digits = e.target.value.replace(
                              /[^0-9]/g,
                              "",
                            );
                            change({
                              seed: digits === "" ? undefined : Number(digits),
                            });
                          }}
                        />
                        <IconButton
                          onClick={() => change({ seed: newSeed() })}
                          aria-label="Random seed"
                          color="primary"
                          size="small"
                        >
                          <AppIcon glyph={DiceFiveIcon} />
                        </IconButton>
                      </div>
                    </TableCell>
                  </TableRow>
                  {coop && customRules && (
                    <TableRow>
                      <TableCell>Starting grid</TableCell>
                      <TableCell>
                        <ToggleButtonGroup
                          exclusive
                          disabled={guest || props.coop?.starting}
                          value={buildStartingGrid ? "own" : "blend"}
                          aria-label="Starting grid"
                          onChange={(_event, value) => {
                            if (value === "own" || value === "blend")
                              setStartingGrid(value === "own");
                          }}
                        >
                          <ToggleButton
                            value="own"
                            ref={
                              buildStartingGrid
                                ? startingGridControl
                                : undefined
                            }
                          >
                            Build your own
                          </ToggleButton>
                          <ToggleButton
                            value="blend"
                            ref={
                              !buildStartingGrid
                                ? startingGridControl
                                : undefined
                            }
                          >
                            Regional blend
                          </ToggleButton>
                        </ToggleButtonGroup>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              {coop && !customRules && (
                <Typography sx={{ my: 1 }}>
                  Build your own grids and run your utilities for{" "}
                  {scenario.durationMonths / 12} years starting in{" "}
                  {scenario.startingYear}. Finish together to qualify for the
                  leaderboard.
                </Typography>
              )}
              {coop && warnUnranked && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                >
                  Custom games don’t count toward high scores or achievements.
                </Typography>
              )}
              {!coop && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={customFacilities}
                      onChange={(_, checked) => {
                        setCustomFacilities(checked);
                        if (
                          !checked &&
                          scenario.startingFleetSource !== "regional"
                        )
                          resetFleet();
                      }}
                    />
                  }
                  label="Custom starting facilities"
                />
              )}
            </section>

            <section
              className="customSetupFacilities"
              hidden={facilitiesHidden}
              aria-labelledby="custom-setup-facilities-heading"
            >
              <Typography
                id="custom-setup-facilities-heading"
                variant="h6"
                component="h2"
                className="customSetupSectionHeading"
              >
                Facilities
              </Typography>
              {landmark && (
                <Typography variant="body2">
                  You start with {landmark.label} (
                  {facilitySize(
                    hydroSetup.fleet.find(
                      (f) => f.assetId === landmark.facility.assetId,
                    ) ?? landmark.facility,
                  )}
                  ).{" "}
                  {landmark.paused
                    ? "It starts paused. You can resume it or sell it."
                    : scenario.startingFleetSource === "manual"
                      ? "You keep the plants you choose below. You can sell the landmark during play."
                      : "It replaces capacity in the regional fleet. You can sell it during play."}
                </Typography>
              )}
              {scenario.startingFleetSource !== "regional" && (
                <Button disabled={guest} onClick={resetFleet}>
                  Use regional fleet
                </Button>
              )}
              {!fleetSizing && hydroSetup.error && (
                <Typography color="error" role="alert">
                  {hydroSetup.error}
                </Typography>
              )}
              {!fleetSizing && unavailable.length > 0 && (
                <Typography variant="body2" color="error">
                  {unavailable.map(facilityName).join(", ")} can't be built with
                  this location and year, or exceeds the number of suitable
                  build sites. Remove {unavailable.length === 1 ? "it" : "them"}{" "}
                  or change the setup.
                </Typography>
              )}
              {atCoopFacilityLimit && (
                <Typography
                  id={coopFacilityLimitNoticeId}
                  variant="body2"
                  color={overCoopFacilityLimit ? "error" : "textSecondary"}
                  role={overCoopFacilityLimit ? "alert" : undefined}
                >
                  Co-op games support up to {COOP_CUSTOM_FACILITY_LIMIT}{" "}
                  starting facilities.{" "}
                  {overCoopFacilityLimit
                    ? "Remove facilities to start."
                    : "Remove a facility to add another."}
                </Typography>
              )}

              {!buildStartingGrid && (
                <section
                  className={`customSetupOutlook customSetupOutlook-${outlook.status}${
                    outlook.status === "ready" && viewerOutlook
                      ? viewerOutlook.worstShortfallW > 0
                        ? " customSetupOutlook-deficit"
                        : " customSetupOutlook-covered"
                      : ""
                  }`}
                  aria-labelledby="custom-setup-outlook-heading"
                  aria-busy={outlook.status === "loading"}
                >
                  <Typography
                    id="custom-setup-outlook-heading"
                    variant="subtitle2"
                    component="h3"
                  >
                    Year 1 outlook
                  </Typography>
                  <div role="status" aria-live="polite" aria-atomic="true">
                    {outlook.status === "loading" && (
                      <Typography variant="body2">
                        {fleetSizing
                          ? "Sizing the starting grid to local demand…"
                          : "Calculating Year 1 outlook…"}
                      </Typography>
                    )}
                    {outlook.status === "invalid" && (
                      <Typography variant="body2">
                        Fix the facility issue to calculate an outlook.
                      </Typography>
                    )}
                    {outlook.status === "error" && (
                      <Typography variant="body2">
                        Year 1 outlook unavailable.
                      </Typography>
                    )}
                    {outlook.status === "ready" && viewerOutlook && (
                      <>
                        <div className="customSetupOutlookState">
                          {viewerOutlook.worstShortfallW > 0 ? (
                            <ConceptIcon
                              concept="danger"
                              fontSize="small"
                              color="inherit"
                              decorative
                            />
                          ) : (
                            <AppIcon
                              glyph={CheckCircleIcon}
                              fontSize="small"
                              aria-hidden="true"
                            />
                          )}
                          <strong>
                            {viewerOutlook.worstShortfallW > 0
                              ? "Deficit forecast"
                              : "Demand covered"}
                          </strong>
                        </div>
                        <div className="customSetupOutlookMetrics">
                          <div>
                            <strong>{demandServedLabel(viewerOutlook)}</strong>
                            <span>annual demand served</span>
                          </div>
                          <div>
                            <strong>
                              {viewerOutlook.worstShortfallW > 0
                                ? `Up to ${formatForecastWatts(viewerOutlook.worstShortfallW)} short`
                                : "No forecast shortfall"}
                            </strong>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </section>
              )}

              <TransitionGroup
                className="customStartingFleet"
                childFactory={(
                  child: React.ReactElement<
                    React.ComponentProps<typeof RemovalCollapse>
                  >,
                ) =>
                  React.cloneElement(child, {
                    animate: child.props.id === removedKey.current,
                  })
                }
              >
                {(fleetSizing ? [] : scenario.facilities).map((f, i) => {
                  const key = facilityKey(f);
                  return (
                    <RemovalCollapse
                      key={key}
                      id={key}
                      className="startingFacility"
                    >
                      <Card className="build-list-item">
                        <CardHeader
                          avatar={
                            <Avatar
                              alt=""
                              src={`/images/${facilityName(f).toLowerCase()}.svg`}
                            />
                          }
                          title={facilityName(f)}
                          subheader={facilitySize(f)}
                          action={
                            <IconButton
                              onClick={(event) =>
                                removeFacility(i, event.currentTarget)
                              }
                              aria-label={`Remove ${facilityName(f)}`}
                              color="primary"
                              size="large"
                            >
                              <AppIcon glyph={TrashIcon} />
                            </IconButton>
                          }
                        />
                      </Card>
                    </RemovalCollapse>
                  );
                })}
              </TransitionGroup>

              <div className="customFacilityPicker">
                <Select
                  disabled={guest || fleetSizing}
                  id="addFacilityName"
                  inputProps={{ "aria-label": "Facility type" }}
                  displayEmpty
                  value={adding ? adding.name : ""}
                  onChange={(e: SelectChangeEvent<string>) => {
                    const next = offered.find((t) => t.name === e.target.value);
                    setAddName(e.target.value);
                    // Sizes differ between generators and storage, so carrying the old one over would
                    // offer a watt-hour capacity for a generator. Opens on a middling plant rather
                    // than the biggest one the year allows, which is a lot to hand someone by default
                    if (next) {
                      const options = sizesFor(next);
                      setAddSize(
                        options[
                          Math.min(next.storage ? 1 : 2, options.length - 1)
                        ],
                      );
                    }
                  }}
                >
                  <MenuItem value="" disabled>
                    Add a facility
                  </MenuItem>
                  {offered.map((t: TechnologyType) => {
                    return (
                      <MenuItem value={t.name} key={t.name}>
                        {t.name}
                      </MenuItem>
                    );
                  })}
                </Select>
                <Select
                  id="addFacilitySize"
                  inputProps={{ "aria-label": "Facility size" }}
                  value={selectedSize ?? ""}
                  disabled={
                    guest || fleetSizing || !adding || sizes.length === 0
                  }
                  onChange={(e) => setAddSize(Number(e.target.value))}
                >
                  {sizes.map((size: number) => {
                    return (
                      <MenuItem value={size} key={size}>
                        {adding?.storage
                          ? formatWattHours(size)
                          : formatWatts(size)}
                      </MenuItem>
                    );
                  })}
                </Select>
                <IconButton
                  onClick={addFacility}
                  aria-label="Add facility"
                  aria-describedby={
                    atCoopFacilityLimit ? coopFacilityLimitNoticeId : undefined
                  }
                  color="primary"
                  disabled={addBlocked}
                  size="large"
                >
                  <AppIcon glyph={PlusIcon} weight="bold" />
                </IconButton>
              </div>
            </section>
          </div>
        </fieldset>
        {leaderboard}
      </div>
      {((local && !fleetSizing && setupBlocked) ||
        (!guest &&
          (local || (coop && !customRules)) &&
          fleet.status === "error")) && (
        <div className="customSetupActions couchSetupActions">
          <Typography role="alert">
            Couldn’t prepare the starting grid. Try again or choose a different
            location{customRules ? " or year." : "."}
          </Typography>
          <Button
            onClick={() => {
              setFleetStale(true);
              setFleetAttempt((attempt) => attempt + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {local ? (
        <div className="coopSetupStart">{startAction}</div>
      ) : !props.coop ? (
        <ScreenHeaderStart>{startAction}</ScreenHeaderStart>
      ) : null}
      <InfoDialog
        open={ownershipDialogOpen}
        onClose={() => setOwnershipDialogOpen(false)}
        title="Ownership"
      >
        <p>
          With an <strong>investor-owned utility</strong>, you compete for
          customers and earn points for growing your net worth. High rates and
          blackouts can drive customers to rivals.
        </p>
        <p>
          With a <strong>publicly owned utility</strong>, customers can’t switch
          providers. You earn points for keeping your average rate below the
          target and lose points for going above it.
        </p>
      </InfoDialog>

      <InfoDialog
        open={feeDialogOpen}
        onClose={() => setFeeDialogOpen(false)}
        title="Carbon fee"
      >
        A carbon fee charges for greenhouse gas emissions. The game measures
        them in {largeMassUnit(units)} of carbon dioxide equivalent (CO2e), a
        common unit for comparing different greenhouse gases.
      </InfoDialog>
    </div>
  );

  if (local) return editor;
  return (
    <ScreenPage
      id="listCard"
      title={coop ? "Co-op setup" : "Custom setup"}
      onBack={onBack}
      trailing={<SetupHeaderActions coop={props.coop} />}
    >
      <CoopBrowseBar coop={props.coop} firstYear={firstYear} />
      {editor}
      {props.coop && !loadingSetup && (
        <div className="coopSetupStart">{startAction}</div>
      )}
    </ScreenPage>
  );
}
