import { render, screen } from "@testing-library/react";
import { currencyByCode, USD_CURRENCY } from "../../helpers/Currency";
import { currentTick } from "../../helpers/GameSelectors";
import { forecastCompany } from "../../multiplayer/Outlook";
import { createGame } from "../../testing/Simulator";
import CoopScoreOutlook from "./CoopScoreOutlook";
import { SystemCurrencyContext } from "./CurrencyContext";

it("renders one company forecast in each viewer's currency without recomputing it", () => {
  const game = createGame({ scenarioId: 111, seed: 931 });
  currentTick(game)!.cash = -1e12;
  const forecast = forecastCompany(game, 1);
  expect(forecast.status).toBe("loss");
  const original = JSON.stringify(forecast);
  const multiplayer = {
    seat: "north",
    outlook: {
      updating: false,
      companies: [{ id: "north", name: "North", score: 10, forecast }],
    },
  };
  const viewer = (code?: string) => (
    <SystemCurrencyContext.Provider
      value={code ? currencyByCode(code) : undefined}
    >
      <CoopScoreOutlook multiplayer={multiplayer} />
    </SystemCurrencyContext.Provider>
  );
  const { rerender } = render(viewer());
  const scenario = screen.getByText(/^Cash below \$0 by /).textContent!;
  rerender(viewer("EUR"));
  expect(screen.getByRole("region")).toHaveTextContent(
    scenario.replace("$0", "€0"),
  );
  rerender(viewer(USD_CURRENCY.code));
  expect(screen.getByText(scenario)).toBeVisible();
  rerender(viewer());
  expect(screen.getByText(scenario)).toBeVisible();
  expect(JSON.stringify(forecast)).toBe(original);
});
