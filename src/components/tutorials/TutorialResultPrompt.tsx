import { currencyOverride } from "../../helpers/DisplayCurrency";
import { connect } from "react-redux";
import { MONTH_NAMES } from "../../Constants";
import type { AppStateType } from "../../Types";
import { deriveExpandedSummary } from "../../helpers/DateTime";
import { currencyForLocation } from "../../helpers/Currency";
import { summaryCurrencyFormatters } from "../../helpers/SummaryFormat";
import TutorialPrompt from "./TutorialPrompt";

export default connect(
  (
    { game, settings }: AppStateType,
    { lesson }: { lesson: "finances" | "forecasting" },
  ) => {
    if (lesson === "finances") {
      const closed = game.monthlyHistory.find(
        ({ month, year }) => month === 1 && year === game.startingYear,
      );
      if (!closed)
        return { text: "Compare the closed month with its opening forecast." };

      const { formatForecastMoney, formatSummaryMoney } =
        summaryCurrencyFormatters(
          currencyOverride(settings?.displayCurrency) ??
            currencyForLocation(game.location, game.startingYear),
        );
      const month = MONTH_NAMES[closed.month - 1];
      const opening = game.tutorialFinanceOpeningProfit;
      const actual = formatSummaryMoney(deriveExpandedSummary(closed).profit);
      const earlier =
        opening === undefined
          ? ""
          : `The opening forecast for ${month} was ${formatForecastMoney(opening)}. `;
      return {
        text: `${earlier}After you raised the rate, ${month} closed with ${actual} in profit. ${closed.year} adds ${month} to the later months at your new rate.`,
      };
    }

    return { text: "Your grid supplied all of August’s demand." };
  },
)(TutorialPrompt);
