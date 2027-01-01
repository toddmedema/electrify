import { effectiveHeatRate } from "../../helpers/Financials";
import { currencyForLocation } from "../../helpers/Currency";
import { useMoney } from "./CurrencyContext";
import * as React from "react";
import {
  FacilityOperatingType,
  GameType,
  RetrofitFacilityAction,
} from "../../Types";
import type { gasConversionQuote } from "../../helpers/GasConversion";
import { currentCash } from "../../helpers/GameSelectors";
import {
  formatSummaryPercent,
  formatSummaryNumber,
} from "../../helpers/SummaryFormat";
import ConfirmDialog from "./ConfirmDialog";
import FacilityUpgradeAction from "./FacilityUpgradeAction";
import DecisionImpactPreview from "./DecisionImpactPreview";
import { getInflationIndex } from "../../data/Economy";

export default function GasConversion(props: {
  quote: NonNullable<ReturnType<typeof gasConversionQuote>>;
  facility: FacilityOperatingType;
  game: GameType;
  onRetrofit?: (payload: RetrofitFacilityAction) => void;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const { formatMoneyConcise, formatSummaryRate, formatPurchasePrice } =
    useMoney(currencyForLocation(props.game.location, props.game.startingYear));
  const { facility, game, quote } = props;
  const cash = currentCash(game);
  const shortfall = Math.max(0, quote.cost - cash);
  const escalation =
    getInflationIndex(game.date, game.startingYear, game.seed) /
    (facility.costIndexAtBuild || 1);
  const costChange = (before: number, after: number, unit: string) =>
    `${formatSummaryRate(before * escalation)} → ${formatSummaryRate(after)}/${unit}`;
  return (
    <>
      {shortfall === 0 && (
        <FacilityUpgradeAction
          label="Convert"
          onClick={() => setConfirming(true)}
        />
      )}
      {confirming && (
        <ConfirmDialog
          open
          isolateClicks
          contentClassName="noPadding"
          title={`Convert ${props.facility.name} to combined cycle?`}
          confirmLabel={`Pay (${formatPurchasePrice(quote.cost)})`}
          confirmDisabled={shortfall > 0}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            props.onRetrofit?.({
              facilityId: props.facility.id,
              upgrade: "combinedCycle",
            });
            setConfirming(false);
          }}
        >
          <DecisionImpactPreview
            facts={[
              {
                concept: "money",
                label: "Cash purchase",
                value: `${formatMoneyConcise(cash)} → ${formatMoneyConcise(cash - quote.cost)}`,
                detail:
                  "Existing loans stay payable. Cancel before completion for a full refund.",
              },
              {
                concept: "time",
                label: "Offline for",
                value: "6 months",
                detail: "Capacity and remaining life stay the same.",
              },
              {
                concept: "fuel",
                label: "Fuel use",
                value: `${formatSummaryNumber(effectiveHeatRate(facility, game.date.minute) * 1000)} → ${formatSummaryNumber(effectiveHeatRate(facility, game.date.minute, quote.target.btuPerWh) * 1000)} Btu/kWh`,
              },
              {
                concept: "time",
                label: "Start time",
                value: `${facility.spinMinutes} → ${quote.target.spinMinutes} minutes`,
              },
              {
                concept: "supply",
                label: "Minimum output",
                value: `${formatSummaryPercent(facility.minimumStableOutput ?? 0)} → ${formatSummaryPercent(quote.target.minimumStableOutput ?? 0)}`,
              },
              {
                concept: "money",
                label: "Fixed upkeep",
                value: costChange(
                  facility.annualOperatingCost,
                  quote.target.annualOperatingCost,
                  "year",
                ),
                detail:
                  "Operating costs are at today's prices and follow inflation.",
              },
              {
                concept: "money",
                label: "Variable upkeep",
                value: costChange(
                  facility.variableOperatingCostPerMWh ?? 0,
                  quote.target.variableOperatingCostPerMWh ?? 0,
                  "MWh",
                ),
              },
              {
                concept: "money",
                label: "Start cost",
                value: costChange(
                  facility.costPerStart ?? 0,
                  quote.target.costPerStart ?? 0,
                  "start",
                ),
              },
            ]}
          />
        </ConfirmDialog>
      )}
    </>
  );
}
