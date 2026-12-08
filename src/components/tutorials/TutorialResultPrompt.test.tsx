import { configureStore } from "@reduxjs/toolkit";
import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { LOCATIONS } from "../../Constants";
import { EMPTY_HISTORY } from "../../helpers/DateTime";
import TutorialResultPrompt from "./TutorialResultPrompt";

it("reviews the opening and closed January results after practicing into later months", () => {
  const january = {
    ...EMPTY_HISTORY,
    month: 1,
    year: 2019,
    revenue: 7_000_000,
  };
  const february = {
    ...EMPTY_HISTORY,
    month: 2,
    year: 2019,
    expensesOM: 1_000_000,
  };
  const store = configureStore({
    reducer: {
      game: () => ({
        startingYear: 2019,
        location: LOCATIONS.SF,
        monthlyHistory: [february, january],
        tutorialFinanceOpeningProfit: -490_000,
      }),
    },
  });
  render(
    <Provider store={store}>
      <TutorialResultPrompt lesson="finances" />
    </Provider>,
  );

  expect(
    screen.getByText(/The opening forecast for January was -\$490k/),
  ).toHaveTextContent(
    "January closed with $7M in profit. T is this year: it adds January to the later months at your new rate.",
  );
});
