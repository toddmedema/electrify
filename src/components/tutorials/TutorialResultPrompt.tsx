import { connect } from "react-redux";
import { MONTH_NAMES } from "../../Constants";
import type { AppStateType } from "../../Types";
import {
  deriveExpandedSummary,
  formatClockTime,
  getDateFromMinute,
} from "../../helpers/DateTime";
import { currencyForLocation } from "../../helpers/Currency";
import { currencyFormatters } from "../../helpers/Format";
import TutorialPrompt from "./TutorialPrompt";

export default connect(
  (
    { game }: AppStateType,
    { lesson }: { lesson: "finances" | "forecasting" },
  ) => {
    if (lesson === "finances") {
      const closed = game.monthlyHistory.find(
        ({ month, year }) => month === 1 && year === game.startingYear,
      );
      if (!closed)
        return { text: "Compare the closed month with its opening forecast." };

      const { formatForecastMoney, formatMoneyConcise } = currencyFormatters(
        currencyForLocation(game.location, game.startingYear),
      );
      const month = MONTH_NAMES[closed.month - 1];
      const opening = game.tutorialFinanceOpeningProfit;
      const actual = formatMoneyConcise(deriveExpandedSummary(closed).profit);
      const earlier =
        opening === undefined
          ? ""
          : `The opening forecast for ${month} was ${formatForecastMoney(opening)}. `;
      return {
        text: `${earlier}After you raised the rate, ${month} closed with ${actual} in profit. T is this year: it adds ${month} to the later months at your new rate.`,
      };
    }

    const firstSupply = game.tutorialForecastFirstSupply;
    if (!firstSupply)
      return { text: "Your grid supplied all of August’s demand." };

    const date = getDateFromMinute(firstSupply.minute, game.startingYear);
    return {
      text: `Your grid supplied all of August’s demand. ${firstSupply.facilityName} first supplied power in ${MONTH_NAMES[date.monthNumber - 1]} ${date.year} at ${formatClockTime(date)}.`,
    };
  },
)(TutorialPrompt);
