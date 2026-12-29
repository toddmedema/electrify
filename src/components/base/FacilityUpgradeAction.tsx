import { useMoney } from "./CurrencyContext";
import * as React from "react";
import { Button, Typography } from "@mui/material";

const actionList = new Intl.ListFormat("en-US", { type: "disjunction" });

export function FacilityActionNote({
  actions,
  bulk = false,
}: {
  actions: string[];
  bulk?: boolean;
}) {
  if (!actions.length) return null;
  return (
    <Typography
      variant="caption"
      color="textSecondary"
      className="facilityActionNote"
    >
      {bulk ? "These plants" : "This plant"} can't be{" "}
      {actionList.format(actions)}
      {bulk ? " together" : ""}.
    </Typography>
  );
}

export default function FacilityUpgradeAction(props: {
  label: string;
  cost: number;
  onClick: () => void;
}) {
  const { formatPurchasePrice } = useMoney();
  return (
    <Button variant="outlined" onClick={props.onClick}>
      {props.label} ({formatPurchasePrice(props.cost)})
    </Button>
  );
}
