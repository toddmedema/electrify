import "./CustomerPrograms.scss";
import { useMoney } from "../base/CurrencyContext";
import {
  activeScenario,
  currentCash,
  currentTick,
} from "../../helpers/GameSelectors";
import * as React from "react";
import { useToolState, useToolScroll } from "../base/GameToolMemory";
import { primaryAction } from "../base/dialogFocus";
import { revealControl } from "../base/RevealControl";
import { MapWindowFrontContext } from "../base/GameWorkspaceContext";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Dialog,
  LinearProgress,
  Slider,
  TextField,
  Typography,
} from "@mui/material";
import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import AppIcon from "../base/AppIcon";
import { LeafIcon } from "@phosphor-icons/react/dist/csr/Leaf";
import { SolarPanelIcon } from "@phosphor-icons/react/dist/csr/SolarPanel";
import { ClockIcon } from "@phosphor-icons/react/dist/csr/Clock";
import { RobotIcon } from "@phosphor-icons/react/dist/csr/Robot";
import { ChargingStationIcon } from "@phosphor-icons/react/dist/csr/ChargingStation";
import { BatteryChargingVerticalIcon } from "@phosphor-icons/react/dist/csr/BatteryChargingVertical";
import { useAppDispatch, useAppSelector } from "../../Store";
import NavigableCardRow from "../base/NavigableCardRow";
import ConceptIcon from "../base/ConceptIcon";
import {
  cancelPolicy,
  closePolicyDecision,
  openPolicyDecision,
  schedulePolicy,
} from "../../reducers/GameActions";
import {
  GameType,
  PolicyChangeType,
  PolicyId,
  PolicyProgramType,
  PolicyTier,
  ParticipationTarget,
} from "../../Types";
import { POLICIES, POLICY_IDS } from "../../data/Policies";
import {
  FLEXIBILITY_IDS,
  isFlexibilityPolicy,
  type FlexibilityPolicyId,
  flexibilityAvailable,
  flexibilityMonthlyCost,
  quoteFlexibilityEnrollment,
} from "../../helpers/CustomerFlexibility";
import { electricVehicleEligibility } from "../../data/ElectricVehicles";
import {
  customerBatteryFleet,
  customerBatterySustainedW,
} from "../../helpers/CustomerBatteries";
import { GENERATORS } from "../../data/Facilities";
import {
  BuildoutPolicyId,
  buildoutComplete,
  buildoutCompletionMonth,
  buildoutMonths,
  buildoutMonthsDone,
  buildoutMonthsRemaining,
  efficiencyInEffect,
  emptyPolicies,
  policyAvailable,
  canStartPolicy,
  policyIncrementCost,
  policyRemainingCost,
  programCustomers,
  isOperatingPolicy,
  touIncrease,
  samePolicyChoice,
} from "../../helpers/Policies";
import {
  formatForecastNumber,
  formatNumber,
  formatForecastPercent as formatPercent,
  formatForecastWatts as formatWatts,
  formatForecastWattHours as formatWattHours,
} from "../../helpers/Format";
import { createPolicyPreviewWorker } from "../../helpers/PolicyPreviewClient";
import { useWorkerRequest } from "../base/useWorkerRequest";
import {
  PolicyPreviewResult,
  previewPolicy,
} from "../../helpers/PolicyPreview";
import CatalogTitleBar from "../base/CatalogTitleBar";
import {
  PARTICIPATION_TARGETS,
  scalableProgram,
  participationTarget,
  canFundTarget,
  targetShare,
  targetReached,
} from "../../helpers/ProgramParticipation";
import {
  buildoutImpact,
  choiceStatus,
  labelMonth,
  programStatus,
  pendingLabel,
} from "../../helpers/PolicyStatus";
import PolicyDemandChart, {
  PolicyDemandLegend,
  PolicyDemandChartPlaceholder,
} from "../base/PolicyDemandChart";
import { deriveExpandedSummary } from "../../helpers/DateTime";
import { generateForecastTimeline } from "../../engine/Forecast";
import { HOURS_PER_YEAR_REAL, TICKS_PER_YEAR } from "../../Constants";
import { getSolarOutputFactor } from "../../helpers/Energy";
import {
  policyWindowLabel,
  suggestedPolicyStartHour,
} from "../../helpers/PolicyWindow";
const PROGRAM_ICONS: Record<PolicyId, Icon> = {
  efficiency: LeafIcon,
  solar: SolarPanelIcon,
  timeOfUse: ClockIcon,
  // Not the factory glyph: that one means "generator" throughout the game
  curtailment: RobotIcon,
  evCharging: ChargingStationIcon,
  battery: BatteryChargingVerticalIcon,
};

const BUILDOUT_IDS: BuildoutPolicyId[] = ["efficiency", "solar"];

interface ProgramFact {
  label: string;
  value: string;
  detail?: string;
  wide?: boolean;
}

function ProgramFacts({
  facts,
  secondary = false,
}: {
  facts: ProgramFact[];
  secondary?: boolean;
}) {
  return (
    <Box
      component="dl"
      className={
        secondary
          ? "customerProgramFacts customerProgramFactsSecondary"
          : "customerProgramFacts"
      }
    >
      {facts.map(({ label, value, detail, wide }) => (
        <div
          key={label}
          className="customerProgramFact"
          data-wide={wide || undefined}
        >
          <Typography component="dt" variant="body2">
            {label}
          </Typography>
          <Typography component="dd">
            {value}
            {detail && (
              <Typography
                component="span"
                variant="body2"
                className="customerProgramFactDetail"
              >
                {detail}
              </Typography>
            )}
          </Typography>
        </div>
      ))}
    </Box>
  );
}

function ProgramDetails({
  children,
  label = "Program details",
}: {
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <Box component="details" className="customerProgramDetails">
      <summary>{label}</summary>
      <div>{children}</div>
    </Box>
  );
}

function FlexibilitySummary({
  game,
  id,
  program,
  month,
  target,
}: {
  game: GameType;
  id: FlexibilityPolicyId;
  program: PolicyProgramType;
  month: number;
  target: ParticipationTarget;
}) {
  const { formatMoneyConcise } = useMoney();
  const year = game.startingYear + Math.floor(month / 12);
  const available = flexibilityAvailable(game, id, month);
  const { proposed, finish } = quoteFlexibilityEnrollment(
    program,
    id,
    month,
    target,
  );
  const fullRollout: GameType = {
    ...game,
    policies: {
      month: game.date.monthsElapsed,
      programs: {
        ...(game.policies?.programs ?? emptyPolicies().programs),
        [id]: proposed,
      },
    },
  };
  const battery =
    id === "battery"
      ? customerBatteryFleet(
          program,
          month,
          game.startingYear,
          programCustomers(game),
          game.location,
        )
      : undefined;
  const facts: ProgramFact[] = [
    {
      label: "Payments now",
      value: `${formatMoneyConcise(program.spending)}/mo`,
    },
    {
      label: `At ${target}% target`,
      value: `${formatMoneyConcise(flexibilityMonthlyCost(fullRollout, id, finish))}/mo`,
      detail: "While on",
    },
  ];
  const equipment: ProgramFact[] = [
    {
      label: "Local equipment",
      value: `${year} · ${available ? "Available" : "Not yet available"}`,
    },
    {
      label: "Rollout",
      value: formatPercent(program.adoption),
      detail: targetReached(program.adoption, target / 100)
        ? "Target reached"
        : `${finish - month + 1} months to target`,
    },
  ];
  if (id === "evCharging")
    equipment.push({
      label: "Electric-car fleet",
      value: `${formatPercent(electricVehicleEligibility(year, game.location).fleetShare)} of local cars`,
      detail: "Compatible chargers only",
    });
  if (battery)
    equipment.push({
      label: "Enrolled storage",
      value: `${formatWatts(customerBatterySustainedW(battery))} / ${formatWattHours(battery.capacityWh)}`,
      detail: "Four-hour power · 20% household reserve",
    });
  return (
    <>
      {!available && (
        <Alert severity="info">This program is unavailable in {year}.</Alert>
      )}
      <ProgramFacts facts={facts} />
      <ProgramDetails label="Equipment & rollout">
        <ProgramFacts facts={equipment} secondary />
      </ProgramDetails>
    </>
  );
}

function BuildoutProgress({
  game,
  id,
  program,
}: {
  game: GameType;
  id: BuildoutPolicyId;
  program: PolicyProgramType;
}) {
  const { formatMoneyConcise } = useMoney();
  const months = Math.ceil(buildoutMonths(id) * targetShare(program));
  const complete = buildoutComplete(program.adoption);
  const done = buildoutMonthsDone(id, program.adoption);
  const progress = complete
    ? programStatus(game, id, program)
    : program.participationTarget !== undefined &&
        program.participationTarget < 100
      ? `${programStatus(game, id, program)} · ${formatMoneyConcise(program.spent)} spent`
      : `${program.tier === "On" ? "In progress · Month" : "Paused after month"} ${done} of ${months} · ${formatMoneyConcise(program.spent)} spent`;
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <LinearProgress
        variant="determinate"
        value={Math.min(
          100,
          Math.round((program.adoption / targetShare(program)) * 100),
        )}
        aria-label={`${POLICIES[id].name} build-out progress`}
        aria-valuetext={progress}
        color={
          targetReached(program.adoption, targetShare(program))
            ? "success"
            : "primary"
        }
        sx={{ height: 8, borderRadius: 1 }}
      />
      {!complete && <Typography variant="body2">{progress}</Typography>}
    </Box>
  );
}

/** Project facts for a finite rebate build-out. */
function BuildoutSummary({
  game,
  id,
  program,
  effective,
  end,
  target,
}: {
  game: GameType;
  id: BuildoutPolicyId;
  program: PolicyProgramType;
  effective: number;
  end: number;
  target: number;
}) {
  const { formatMoneyConcise } = useMoney();
  const snapshot = useEstimateSnapshot(game);
  // Persist the annual weather analysis across target changes; don't replay a whole year on every selection.
  const solarWeather = React.useMemo(() => {
    const now = currentTick(snapshot);
    if (id !== "solar" || !now) return undefined;
    const ticks = generateForecastTimeline(
      snapshot,
      now.cash,
      now.customers,
      TICKS_PER_YEAR,
    );
    return {
      irradiance: ticks.map((t) => t.solarIrradianceWM2),
      annualWhPerW:
        (HOURS_PER_YEAR_REAL *
          ticks.reduce(
            (sum, tick) =>
              sum +
              getSolarOutputFactor(tick.solarIrradianceWM2, tick.temperatureC),
            0,
          )) /
        ticks.length,
    };
  }, [snapshot, id]);
  const solar = React.useMemo(() => {
    if (!solarWeather) return undefined;
    const peakW = POLICIES.solar.cap * programCustomers(snapshot) * target;
    const facility = GENERATORS(
      snapshot,
      peakW,
      [],
      solarWeather.irradiance,
    ).find((g) => g.name === "Solar");
    if (!facility) return undefined;
    const annualWh = peakW * solarWeather.annualWhPerW;
    const energy = (wh: number) => `${formatWattHours(wh)}/yr`;
    return {
      impact: `${formatWatts(peakW)} (est ${energy(annualWh * POLICIES.solar.derate)}) of rooftop panels`,
      label: `Facility comparable (${formatWatts(peakW)}/${energy(annualWh)})`,
      cost: `${formatMoneyConcise(facility.buildCost)} upfront + ${formatMoneyConcise(facility.annualOperatingCost / 12)}/mo`,
    };
  }, [snapshot, solarWeather, formatMoneyConcise, target]);
  const months = Math.ceil(buildoutMonths(id) * target);
  const complete = buildoutComplete(program.adoption);
  const remaining = policyRemainingCost(
    game,
    id,
    effective,
    program.adoption,
    target,
  );
  const finish = buildoutCompletionMonth(
    id,
    program.adoption,
    effective,
    target,
  );
  const reached = targetReached(program.adoption, target);
  // A partial or completed efficiency project may have aged. Quote the still-working
  // cohorts at the actual finish date plus only the newly funded share.
  const impactShare =
    id === "efficiency"
      ? efficiencyInEffect(
          program,
          reached ? game.date.monthsElapsed : finish,
        ) + Math.max(0, target - program.adoption)
      : target;
  const impact = solar?.impact ?? buildoutImpact(game, id, impactShare);
  // The finish row follows the plan: a scheduled pause has no finish month to promise.
  const planned = program.pending?.tier ?? program.tier;
  const proposedChange =
    !program.pending &&
    program.tier === "On" &&
    target !== targetShare(program);
  const quotedAction =
    planned === "Off"
      ? program.adoption > 0
        ? "resumed"
        : "started"
      : proposedChange
        ? "updated"
        : undefined;
  const finishLabel =
    planned === "On"
      ? proposedChange
        ? "If updated now"
        : "Finishes"
      : program.tier === "On"
        ? undefined
        : "If resumed now";
  const facts: ProgramFact[] =
    complete || reached
      ? [
          { label: "Total spent", value: formatMoneyConcise(program.spent) },
          { label: "Result", value: impact, wide: true },
        ]
      : [
          {
            label: "Monthly cost",
            value: `${formatMoneyConcise(policyIncrementCost(game, id, effective, program.adoption, target))}/mo`,
            detail: quotedAction
              ? `Next month if ${quotedAction}`
              : "Next month · rises with participation",
          },
          {
            label: program.adoption > 0 ? "Remaining cost" : "Total cost",
            value: formatMoneyConcise(remaining),
            detail: "Estimate at today’s prices",
          },
          {
            label: "Duration",
            value: `${program.adoption > 0 ? buildoutMonthsRemaining(id, program.adoption, target) : months} months`,
            ...(program.adoption > 0 ? { label: "Months remaining" } : {}),
            detail:
              program.adoption === 0
                ? finish < end
                  ? `Finishes ${labelMonth(game, finish)}`
                  : "Ends after this run"
                : undefined,
          },
          { label: "At completion", value: impact, wide: true },
        ];
  if (!complete && !reached && program.adoption > 0 && finishLabel)
    facts.splice(3, 0, {
      label: finishLabel,
      value: finish < end ? labelMonth(game, finish) : "After this run ends",
    });
  return (
    <Box className="customerProgramProject" sx={{ display: "grid", gap: 1.5 }}>
      <ProgramFacts facts={facts} />
      {solar && (
        <ProgramDetails label="Compare utility solar">
          <ProgramFacts
            facts={[{ label: solar.label, value: solar.cost, wide: true }]}
            secondary
          />
        </ProgramDetails>
      )}
    </Box>
  );
}

/**
 * The game the estimates are computed against. While paused that is simply the live game; while
 * the clock runs it moves on once a month, or when a program, story answer or fleet changes, so
 * an estimate can settle instead of restarting on every tick.
 */
function useEstimateSnapshot(game: GameType): GameType {
  const snapshot = React.useRef(game);
  const previous = snapshot.current;
  if (
    previous !== game &&
    (game.speed === "PAUSED" ||
      game.date.monthsElapsed !== previous.date.monthsElapsed ||
      game.policies !== previous.policies ||
      game.worldEvents.occurrences !== previous.worldEvents.occurrences ||
      game.facilities.length !== previous.facilities.length)
  )
    snapshot.current = game;
  return snapshot.current;
}

interface EstimateRequest<T> {
  key: string;
  message: { game: GameType; month: number; change: PolicyChangeType };
  estimate: () => T;
}

/**
 * Runs one estimate in the preview worker. A result only counts for the request and snapshot it
 * answers, so a stale reply can never enable an action. The worker reloads its data over the
 * network, which fails offline; the page already has that data loaded, so a failed worker falls
 * back to estimating here.
 */
function useEstimate<T>(
  request: EstimateRequest<T> | undefined,
  snapshot: GameType,
): { result?: T; error?: string } {
  const state = useWorkerRequest(
    request && {
      key: request.key,
      scope: snapshot,
      message: () => request.message,
      fallback: request.estimate,
    },
    {
      createWorker: () => createPolicyPreviewWorker(),
      debounceMs: 250,
      read: (data: { result?: T; error?: string } | undefined) =>
        data && !data.error ? { result: data.result as T } : undefined,
    },
  );
  if (state.status === "ready") return { result: state.result };
  if (state.status === "error") {
    return {
      error:
        state.reason === "startup"
          ? "Couldn't start the preview. Reopen the program to retry."
          : "Couldn't estimate this change. Reopen the program to retry.",
    };
  }
  return {};
}

/** The catalog of programs, grouped by the problem each one helps solve. */
function ProgramList({
  game,
  programs,
  policiesOn,
  onOpen,
}: {
  game: GameType;
  programs: Record<PolicyId, PolicyProgramType>;
  policiesOn: boolean;
  onOpen: (id: PolicyId) => void;
}) {
  const finished = (id: PolicyId) =>
    !isOperatingPolicy(id) &&
    !isFlexibilityPolicy(id) &&
    buildoutComplete(programs[id].adoption);
  // Rows share the scenario pick list's card, so both catalogs scan the same way.
  const row = ({
    id,
    name,
    status,
    glyph,
    done,
    active,
    onOpen: open,
  }: {
    id: string;
    name: string;
    status: string;
    glyph: Icon;
    done?: boolean;
    active?: boolean;
    onOpen: () => void;
  }) => (
    <NavigableCardRow
      key={id}
      className="customerProgramItem"
      done={done}
      active={active}
      ariaLabel={`${name} · ${status}`}
      onOpen={open}
      avatar={
        <Avatar className="customerProgramIcon">
          <AppIcon glyph={glyph} />
        </Avatar>
      }
      title={
        <span className="customerProgramTitle">
          <span>{name}</span>
          <span className="customerProgramStatus">{status}</span>
        </span>
      }
    />
  );
  const choice = (id: PolicyId) => {
    const done = finished(id);
    return row({
      id,
      name: POLICIES[id].name,
      status: choiceStatus(game, id, programs[id]),
      glyph: PROGRAM_ICONS[id],
      done,
      active: !done && (programs[id].tier === "On" || !!programs[id].pending),
      onOpen: () => onOpen(id),
    });
  };
  const section = (title: string, rows: React.ReactNode[]) =>
    rows.length > 0 && (
      <Box
        component="section"
        aria-label={title}
        className="customerProgramSection"
      >
        <Typography component="h3" variant="subtitle2">
          {title}
        </Typography>
        {rows}
      </Box>
    );
  return (
    <Box className="customerProgramList">
      {policiesOn &&
        section(
          "Reduce overall demand",
          BUILDOUT_IDS.filter(
            (id) =>
              canStartPolicy(game, id, game.date.monthsElapsed + 1) &&
              !finished(id),
          ).map(choice),
        )}
      {policiesOn &&
        section(
          "Offset peak demand",
          [...POLICY_IDS.filter(isOperatingPolicy), ...FLEXIBILITY_IDS]
            .filter(
              (id) =>
                programs[id].tier === "On" ||
                programs[id].pending ||
                canStartPolicy(game, id, game.date.monthsElapsed + 1),
            )
            .map(choice),
        )}
      {policiesOn &&
        section("Completed", POLICY_IDS.filter(finished).map(choice))}
    </Box>
  );
}

/** One demand program: what it does, its settings, and an estimate of the change. */
function PolicyProgramDetail({
  game,
  selected,
  current,
  buildout,
  complete,
  cancelling,
  effective,
  end,
  month,
  tier,
  target,
  onTarget,
  startHour,
  onStartHourChange,
  increase,
  onIncrease,
  result,
  error,
}: {
  game: GameType;
  selected: PolicyId;
  current: PolicyProgramType;
  buildout: BuildoutPolicyId | undefined;
  complete: boolean;
  cancelling: boolean;
  effective: number;
  end: number;
  month: number;
  tier: PolicyTier;
  target: ParticipationTarget;
  onTarget: (target: ParticipationTarget) => void;
  startHour: number;
  onStartHourChange: (hour: number) => void;
  increase: number;
  onIncrease: (percent: number) => void;
  result: PolicyPreviewResult | undefined;
  error: string | undefined;
}) {
  return (
    <>
      {buildout && current.adoption > 0 && (
        <BuildoutProgress game={game} id={buildout} program={current} />
      )}
      <Typography>
        {complete
          ? `Installed ${selected === "solar" ? "rooftop panels keep generating" : "upgrades keep saving energy"} with no further cost.`
          : POLICIES[selected].description}
        {scalableProgram(selected) &&
          current.adoption > 0 &&
          !complete &&
          (buildout
            ? " Pausing stops new installations, not existing savings."
            : " Turning off stops payments and participation, but retains enrollment.")}
        {selected === "timeOfUse" &&
          (activeScenario(game)?.ownership === "Public"
            ? " Your customers can’t switch providers."
            : " Higher peak prices can drive customers away.")}
      </Typography>
      {current.pending && (
        // A standing notice, not an interruption: it is already true when the card opens.
        <Alert severity="info" role="status">
          {pendingLabel(game, selected, current)}
        </Alert>
      )}
      {scalableProgram(selected) && !complete && tier !== "Off" && (
        <TextField
          select
          fullWidth
          label="Target participation"
          value={target}
          disabled={cancelling}
          onChange={(event) =>
            onTarget(Number(event.target.value) as ParticipationTarget)
          }
          slotProps={{
            select: { native: true },
            htmlInput: { style: { minHeight: 44 } },
          }}
          helperText={
            current.adoption > 0
              ? `${formatPercent(current.adoption)} ${buildout ? "installed. Existing installations stay." : "enrolled. Existing enrollment stays."}`
              : `Share of ${buildout ? "eligible customers" : selected === "evCharging" ? "available charging enrollments" : "available battery enrollments"}. Later participants cost more.`
          }
        >
          {PARTICIPATION_TARGETS.map((percent) => (
            <option
              key={percent}
              value={percent}
              disabled={!canFundTarget(current.adoption, percent / 100)}
            >
              {percent}%
            </option>
          ))}
        </TextField>
      )}
      {isFlexibilityPolicy(selected) && (
        <FlexibilitySummary
          game={game}
          id={selected}
          program={current}
          month={effective}
          target={target}
        />
      )}
      {buildout ? (
        <BuildoutSummary
          game={game}
          id={buildout}
          program={current}
          effective={effective}
          end={end}
          target={target / 100}
        />
      ) : (
        <>
          <Box className="customerProgramSettings">
            <Typography variant="body2" color="text.secondary">
              Changes start {labelMonth(game, effective)}
            </Typography>
            {tier !== "Off" && (
              <TextField
                select
                fullWidth
                label="Daily window"
                value={startHour}
                onChange={(event) =>
                  onStartHourChange(Number(event.target.value))
                }
                slotProps={{
                  select: { native: true },
                  htmlInput: { style: { minHeight: 44 } },
                }}
                helperText={
                  selected === "timeOfUse"
                    ? `Use shifts to ${policyWindowLabel((startHour + 4) % 24, POLICIES.timeOfUse.recoveryHours)}`
                    : undefined
                }
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <option key={hour} value={hour}>
                    {policyWindowLabel(hour)}
                  </option>
                ))}
              </TextField>
            )}
            {selected === "timeOfUse" && tier === "On" && (
              <>
                <Box>
                  <Typography component="div">
                    TOU rate increase <strong>{increase}%</strong>
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ color: "var(--font-color-faded)" }}
                  >
                    Above your base rate during the daily window
                  </Typography>
                  <Box sx={{ mx: 1.5 }}>
                    <Slider
                      sx={{ py: "20px" }}
                      aria-label="TOU rate increase"
                      value={increase}
                      getAriaValueText={(value) => `${value}% above base rate`}
                      max={POLICIES.timeOfUse.maxIncreasePercent}
                      onChange={(_, value) => {
                        if (typeof value === "number") onIncrease(value);
                      }}
                    />
                  </Box>
                </Box>
                {effective < end && !error && (
                  <TariffImpact
                    month={labelMonth(game, month)}
                    result={result}
                  />
                )}
              </>
            )}
          </Box>
        </>
      )}
      {complete || cancelling ? null : effective >= end ? (
        <Alert severity="info">
          This run ends before another program change could take effect.
        </Alert>
      ) : (
        <>
          <Typography component="h3" variant="subtitle1">
            Estimated demand · {labelMonth(game, month)}
          </Typography>
          {scalableProgram(selected) &&
          result &&
          result.current.length &&
          result.changed.length ? (
            <ProgramFacts
              facts={[
                {
                  label: "Peak demand",
                  value: `${formatWatts(Math.max(...result.current))} → ${formatWatts(Math.max(...result.changed))}`,
                  wide: true,
                },
              ]}
              secondary
            />
          ) : null}
          {error ? (
            <Alert severity="error">{error}</Alert>
          ) : (
            <>
              <PolicyDemandLegend />
              {result ? (
                <PolicyDemandChart
                  current={result.current}
                  changed={result.changed}
                />
              ) : (
                <PolicyDemandChartPlaceholder />
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

function TariffImpact({
  month,
  result,
}: {
  month: string;
  result?: PolicyPreviewResult;
}) {
  const { formatForecastMoney } = useMoney();
  const profit =
    result &&
    deriveExpandedSummary(result.after).profit -
      deriveExpandedSummary(result.before).profit;
  const customerChange =
    result && result.after.customers - result.before.customers;
  const customers =
    customerChange === undefined ? undefined : Math.round(customerChange);
  const percentage =
    result && result.before.customers > 0 && customerChange !== undefined
      ? formatNumber(customerChange / result.before.customers, {
          style: "percent",
          notation: "standard",
          signDisplay: "exceptZero",
          minimumSignificantDigits: customerChange === 0 ? 1 : 2,
          maximumSignificantDigits: 2,
        })
      : undefined;
  const signed = (value: number | undefined, format: (n: number) => string) =>
    value === undefined ? "…" : `${value > 0 ? "+" : ""}${format(value)}`;
  return (
    <table className="tariffImpact" aria-live="polite" aria-busy={!result}>
      <caption>Estimated change vs. current plan · {month}</caption>
      <tbody>
        <tr>
          <th scope="row">Profit/month</th>
          <td>{signed(profit, formatForecastMoney)}</td>
        </tr>
        <tr>
          <th scope="row">Customers/month</th>
          <td>
            {signed(customers, formatForecastNumber)}
            {percentage && ` (${percentage})`}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

type Selection = PolicyId;

export function ProgramsScreen({
  onClose,
  embedded = false,
  pricing,
  onBackChange,
}: {
  onClose: () => void;
  embedded?: boolean;
  pricing?: React.ReactNode;
  onBackChange?: React.Dispatch<React.SetStateAction<(() => void) | undefined>>;
}) {
  const game = useAppSelector((s) => s.game);
  const dispatch = useAppDispatch();
  const manualOpen = useAppSelector((s) => !!s.ui.manualHelpEntry);
  const activeCard = useAppSelector((s) => s.card?.name);
  const token = React.useId();
  const mapWindowFront = React.useContext(MapWindowFrontContext);
  const inMapWindow = mapWindowFront !== undefined;
  const [selected, setSelected] = useToolState<Selection | undefined>(
    "programs.selection",
    undefined,
  );
  const [tier, setTier] = useToolState<PolicyTier>("programs.tier", "Off");
  const [target, setTarget] = useToolState<ParticipationTarget>(
    "programs.target",
    100,
  );
  const [increase, setIncrease] = useToolState<number>(
    "programs.touIncrease",
    POLICIES.timeOfUse.defaultIncreasePercent,
  );
  const [startHour, setStartHour] = useToolState("programs.startHour", 17);
  const bodyRef = useToolScroll<HTMLDivElement>(
    `programs.scroll.${selected ?? "list"}`,
  );
  React.useLayoutEffect(() => {
    onBackChange?.(() => (selected ? () => setSelected(undefined) : undefined));
    return () => onBackChange?.(undefined);
  }, [onBackChange, selected, setSelected]);
  const screenRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  // null means the workspace just mounted. Only a transition from the list
  // (undefined) should focus an action. A restored decision uses focus memory.
  const lastSelection = React.useRef<Selection | undefined | null>(null);
  React.useLayoutEffect(() => {
    const previous = lastSelection.current;
    lastSelection.current = selected;
    if (!embedded || mapWindowFront === false || previous === selected) return;
    if (selected) {
      const action =
        previous === undefined &&
        document.documentElement.dataset.controllerInput === "true"
          ? primaryAction(
              screenRef.current,
              ".customerProgramsActions .MuiButton-contained",
            )
          : undefined;
      (action ?? headingRef.current)?.focus({ preventScroll: true });
      if (action) revealControl(action);
    } else if (previous) {
      const name = POLICIES[previous].name;
      Array.from(
        bodyRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
      )
        .find((button) =>
          button.getAttribute("aria-label")?.startsWith(`${name} ·`),
        )
        ?.focus({ preventScroll: true });
    }
  }, [bodyRef, embedded, mapWindowFront, selected]);
  React.useEffect(() => {
    if (inMapWindow || (embedded && !selected)) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        embedded &&
        event.target instanceof Node &&
        !screenRef.current?.contains(event.target)
      ) {
        const otherTool =
          event.target instanceof Element &&
          event.target.closest("[data-game-tool]");
        if (otherTool || activeCard !== "PROGRAMS") return;
      }
      if (event.key === "Escape" && !manualOpen && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        if (embedded) setSelected(undefined);
        else onClose();
      }
    };
    // Foreground menus and dialogs consume Escape before it reaches the decision behind them.
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [
    onClose,
    manualOpen,
    embedded,
    selected,
    activeCard,
    setSelected,
    inMapWindow,
  ]);
  // A docked overview may stay open while playing. Freeze time only while reviewing an
  // individual decision; the standalone screen retains its existing pause behavior.
  const reviewingDecision = !embedded || !!selected;
  React.useEffect(() => {
    if (!reviewingDecision) return;
    dispatch(openPolicyDecision(token));
    return () => {
      dispatch(closePolicyDecision(token));
    };
  }, [dispatch, token, reviewingDecision]);
  const snapshot = useEstimateSnapshot(game);
  const policiesOn = policyAvailable(game);
  const cash = currentCash(game);
  const effective = game.date.monthsElapsed + 1;
  const end = activeScenario(game)?.durationMonths ?? 0;
  const programs = game.policies?.programs ?? emptyPolicies().programs;
  const policy = selected;
  const current = policy ? programs[policy] : undefined;
  const buildout =
    policy && !isOperatingPolicy(policy) && !isFlexibilityPolicy(policy)
      ? (policy as BuildoutPolicyId)
      : undefined;
  // The estimate always shows the end of the program rather than its first month. For a
  // build-out that is its unpaused completion from next month (when a start or resume would
  // finish, or when a pause cuts off what would otherwise have finished then); an operating
  // offer has no end, so its first effective month. Either way it is capped at the run's last
  // month.
  const completion =
    policy && isFlexibilityPolicy(policy)
      ? quoteFlexibilityEnrollment(current!, policy, effective, target).finish
      : buildout
        ? buildoutCompletionMonth(
            buildout,
            current!.adoption,
            effective,
            target / 100,
          )
        : effective;
  const month = Math.max(effective, Math.min(completion, end - 1));
  const operating = policy
    ? isOperatingPolicy(policy) || isFlexibilityPolicy(policy)
    : false;
  const choice = {
    tier,
    month: effective,
    ...(operating ? { startHour } : {}),
    ...(policy && scalableProgram(policy) && tier === "On"
      ? { participationTarget: target }
      : {}),
    ...(policy === "timeOfUse" && tier === "On"
      ? { touIncreasePercent: increase }
      : {}),
  };
  const policyEstimate = useEstimate<PolicyPreviewResult>(
    policy &&
      effective < end &&
      // Undoing a scheduled build-out change needs no estimate.
      !(buildout && (buildoutComplete(current!.adoption) || current!.pending))
      ? (() => {
          const change = { id: policy, ...choice };
          return {
            key: `${policy}/${tier}/${target}/${startHour}/${increase}/${month}/${snapshot.date.minute}`,
            message: { game: snapshot, change, month },
            estimate: () => previewPolicy(snapshot, change, month),
          };
        })()
      : undefined,
    snapshot,
  );
  const complete = !!buildout && buildoutComplete(current!.adoption);
  const cancelling = !!buildout && !!current!.pending;
  const planned = current?.pending?.tier ?? current?.tier ?? "Off";
  const { result, error } = policyEstimate;
  const unchanged =
    !!policy &&
    !!current &&
    (tier === "Off"
      ? planned === "Off"
      : samePolicyChoice(policy, choice, current.pending ?? current));
  const open = (id: PolicyId) => {
    const program = programs[id];
    setSelected(id);
    setTarget(
      participationTarget(
        program.pending?.tier === "On" ? program.pending : program,
      ),
    );
    // A funded build-out can raise its target without discarding the previous cohorts.
    setTier(
      isOperatingPolicy(id) || isFlexibilityPolicy(id)
        ? (program.pending?.tier ?? "On")
        : "On",
    );
    setIncrease(touIncrease(program.pending ?? program));
    setStartHour(
      program.pending?.startHour ??
        program.startHour ??
        (program.tier !== "Off" ? 17 : suggestedPolicyStartHour(game)),
    );
  };
  const title = selected ? POLICIES[selected].name : undefined;
  const content = (
    <>
      {!embedded && (
        <header className="constructionHeader">
          <CatalogTitleBar
            disableGutters
            icon={
              <ConceptIcon concept="customers" fontSize="small" decorative />
            }
            title={
              // Phones abbreviate the title so it still shares a line with close
              <>
                <span className="programsTitleLong">Customer programs</span>
                <span className="programsTitleShort">Programs</span>
              </>
            }
            compactCash
            titleComponent="h1"
            titleId="program-title"
            cash={cash}
            onClose={onClose}
            closeLabel="Close customer programs"
          />
        </header>
      )}
      <div
        ref={bodyRef}
        className="customerProgramsBody"
        role="region"
        aria-label={
          embedded
            ? title
              ? "Program details"
              : "Customer programs"
            : (title ?? "Programs")
        }
      >
        {!selected && pricing}
        {!selected ? (
          <ProgramList
            game={game}
            programs={programs}
            policiesOn={policiesOn}
            onOpen={open}
          />
        ) : (
          <Box className="customerProgramDetail">
            <Box className="customerProgramHeading">
              <Typography
                component="h2"
                variant="h6"
                tabIndex={-1}
                ref={headingRef}
              >
                {title}
              </Typography>
              {(!buildout ||
                complete ||
                !current!.adoption ||
                current!.tier !== "On") && (
                <Typography
                  component="span"
                  variant="body2"
                  className="customerProgramState"
                >
                  {operating
                    ? current!.tier
                    : programStatus(game, selected, current!)}
                </Typography>
              )}
            </Box>
            <PolicyProgramDetail
              game={game}
              selected={selected}
              current={current!}
              buildout={buildout}
              complete={complete}
              cancelling={cancelling}
              effective={effective}
              end={end}
              month={month}
              tier={tier}
              target={target}
              onTarget={setTarget}
              startHour={startHour}
              onStartHourChange={setStartHour}
              increase={increase}
              onIncrease={setIncrease}
              result={result}
              error={error}
            />
          </Box>
        )}
      </div>
      {selected && (
        <div className="customerProgramsActions">
          <Button onClick={() => setSelected(undefined)}>Back</Button>
          {game.multiplayer?.buildingStartingGrid && (
            <Typography variant="body2" color="textSecondary">
              Available once the clock starts.
            </Typography>
          )}
          {policy && operating && current!.pending && (
            <Button
              onClick={() => {
                dispatch(cancelPolicy({ id: policy, ...current!.pending! }));
                setSelected(undefined);
              }}
            >
              Cancel scheduled change
            </Button>
          )}
          {policy &&
            operating &&
            current!.tier === "On" &&
            !current!.pending && (
              <Button
                variant={unchanged ? "contained" : "outlined"}
                disabled={effective >= end}
                onClick={() => {
                  dispatch(
                    schedulePolicy({
                      id: policy,
                      tier: "Off",
                      month: effective,
                      startHour,
                    }),
                  );
                  setSelected(undefined);
                }}
              >
                Turn off next month
              </Button>
            )}
          {policy &&
            buildout &&
            !complete &&
            !current!.pending &&
            current!.tier === "On" &&
            !targetReached(current!.adoption, targetShare(current)) && (
              <Button
                variant={unchanged ? "contained" : "outlined"}
                disabled={
                  effective >= end || game.multiplayer?.buildingStartingGrid
                }
                onClick={() => {
                  dispatch(
                    schedulePolicy({
                      id: policy,
                      tier: "Off",
                      month: effective,
                    }),
                  );
                  setSelected(undefined);
                }}
              >
                Pause new installations next month
              </Button>
            )}
          {!game.multiplayer?.buildingStartingGrid &&
            !complete &&
            (cancelling || !unchanged) && (
              <Button
                variant="contained"
                disabled={
                  // Undoing a scheduled change needs no estimate.
                  (!cancelling && (unchanged || !result)) ||
                  effective >= end ||
                  (policy &&
                    tier === "On" &&
                    !canStartPolicy(game, policy, effective))
                }
                onClick={() => {
                  if (cancelling)
                    dispatch(
                      cancelPolicy({ id: policy!, ...current!.pending! }),
                    );
                  else
                    dispatch(
                      schedulePolicy({
                        id: policy!,
                        ...choice,
                      }),
                    );
                  setSelected(undefined);
                }}
              >
                {operating
                  ? tier === "Off"
                    ? "Turn off next month"
                    : planned !== "Off"
                      ? "Update next month"
                      : "Turn on next month"
                  : current!.pending
                    ? current!.pending.tier === "Off"
                      ? "Cancel scheduled pause"
                      : current!.tier === "On"
                        ? "Cancel scheduled update"
                        : current!.adoption > 0
                          ? "Cancel scheduled resume"
                          : "Cancel scheduled start"
                    : tier === "Off"
                      ? "Pause new installations next month"
                      : current!.tier === "On"
                        ? "Update target next month"
                        : current!.adoption > 0
                          ? "Resume build-out next month"
                          : "Start next month"}
              </Button>
            )}
        </div>
      )}
    </>
  );
  return embedded ? (
    <div
      ref={screenRef}
      className="customerProgramsEmbedded"
      data-customer-programs="true"
      data-program-decision={selected ? "true" : undefined}
    >
      {content}
    </div>
  ) : (
    <Dialog
      open
      fullScreen
      onClose={onClose}
      aria-labelledby="program-title"
      data-customer-programs="true"
      className="customerProgramsScreen"
    >
      {content}
    </Dialog>
  );
}
