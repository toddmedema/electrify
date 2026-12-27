import * as React from "react";
import { getTimeFromTimeline } from "../../helpers/DateTime";
import { connect } from "react-redux";
import { AppStateType } from "../../Types";
import TutorialPrompt from "./TutorialPrompt";

const customerCount = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

function customersAdded(gain: number) {
  return gain >= 10_000 && gain % 1000 === 0
    ? `${gain / 1000}k`
    : customerCount.format(gain);
}

function CustomerGrowthChallenge({
  startingCustomers,
  currentCustomers,
}: {
  startingCustomers: number;
  currentCustomers: number;
}) {
  const target = Math.ceil(startingCustomers * 1.05);
  return (
    <>
      <TutorialPrompt
        text={`Customers now ${customerCount.format(currentCustomers)}. Reach ${customerCount.format(target)} (+${customersAdded(target - startingCustomers)}) in six months.`}
      />
      <TutorialPrompt
        text="Finish with a profitable last month and no blackouts."
        controllerText="Select 12× to run the clock. Finish with a profitable last month and no blackouts."
      />
    </>
  );
}

// Authored scenarios import this component during reducer initialization. Avoid importing Store
// (including its hooks) across that boundary; the connection reads state only when rendered.
export default connect(({ game }: AppStateType) => {
  const startingCustomers = game.customerMarketSize / 2;
  const currentCustomers =
    getTimeFromTimeline(game.date.minute, game.timeline)?.customers ??
    startingCustomers;
  return { startingCustomers, currentCustomers: Math.floor(currentCustomers) };
})(CustomerGrowthChallenge);
