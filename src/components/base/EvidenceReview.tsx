import { Box, Button, Typography } from "@mui/material";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import * as React from "react";
import { VictoryDebriefType, VictoryType } from "../../Types";
import type { CurrencyType } from "../../helpers/Currency";
import { formatWatts, formatWattHours } from "../../helpers/Format";
import AppIcon from "./AppIcon";
import { useMoney } from "./CurrencyContext";
import "./ProjectImpact.scss";

export function EvidenceReview({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  return (
    <Box sx={{ gridColumn: "1 / -1", minWidth: 0, overflowWrap: "anywhere" }}>
      <Button
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        endIcon={
          <AppIcon
            glyph={CaretDownIcon}
            sx={{ transform: open ? "rotate(180deg)" : undefined }}
          />
        }
        sx={{
          minHeight: 44,
          textTransform: "none",
          justifyContent: "flex-start",
          pl: 0,
        }}
      >
        {label}
      </Button>
      <Box id={id} component="section" aria-label={label} hidden={!open}>
        {open && children}
      </Box>
    </Box>
  );
}

export function RecordedReview({
  debrief,
  currency,
  outcome,
  children,
}: {
  debrief: VictoryDebriefType;
  currency: CurrencyType;
  outcome?: VictoryType["outcome"];
  children?: React.ReactNode;
}) {
  const { formatMoneyConcise } = useMoney(currency);
  const start = new Map(
    debrief.startingFleet.map(({ fuel, watts }) => [fuel, watts]),
  );
  const end = new Map(
    debrief.finalFleet.map(({ fuel, watts }) => [fuel, watts]),
  );
  const fuels = Array.from(new Set([...start.keys(), ...end.keys()]));
  const shortfall = debrief.unservedWh > 0;
  return (
    <EvidenceReview
      label={outcome === undefined ? "Review this term" : "Review this run"}
    >
      <Typography variant="body2">
        {shortfall
          ? `${formatWattHours(debrief.unservedWh)} of demand went unmet.`
          : debrief.demandWh === 0
            ? "No demand recorded."
            : "No unmet demand recorded."}
      </Typography>
      <div className="projectImpact">
        <table aria-label="Recorded balances and generation capacity">
          <thead>
            <tr>
              <th scope="col">Recorded</th>
              <th scope="col">Start</th>
              <th scope="col">End</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Cash</th>
              <td>{formatMoneyConcise(debrief.startingCash)}</td>
              <td>{formatMoneyConcise(debrief.finalCash)}</td>
            </tr>
            {fuels.map((fuel) => (
              <tr key={fuel}>
                <th scope="row">{fuel}</th>
                <td>{formatWatts(start.get(fuel) ?? 0)}</td>
                <td>{formatWatts(end.get(fuel) ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!!fuels.length && (
          <Typography component="p" variant="body2" color="text.secondary">
            Capacity is rated power. The end column excludes plants still under
            construction.
          </Typography>
        )}
      </div>
      {children}
      {!!debrief.highlights.length && (
        <>
          <Typography component="h3" variant="subtitle1">
            Key events
          </Typography>
          <Box component="ol" sx={{ pl: 2.5, mt: 0.5, "li + li": { mt: 1 } }}>
            {debrief.highlights.map(({ label, message }, index) => (
              <Typography variant="body2" component="li" key={index}>
                <b>{label}</b> · {message}
              </Typography>
            ))}
          </Box>
        </>
      )}
      {outcome !== undefined && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          {outcome === "bankrupt"
            ? "Next time, compare paying upfront with borrowing. Check how each option changes cash at month end."
            : shortfall
              ? "Next time, pin a shortage month and compare two projects. Which can start in time and leave less demand unmet?"
              : "Next time, compare two plans for the same month. Can you keep demand covered with more cash left over?"}
        </Typography>
      )}
    </EvidenceReview>
  );
}
