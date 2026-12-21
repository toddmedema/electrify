import * as React from "react";
import { useAppSelector } from "../../Store";
import { currencyOverride } from "../../helpers/DisplayCurrency";
import { currencyForLocation } from "../../helpers/Currency";
import { CurrencyContext, SystemCurrencyContext } from "./CurrencyContext";

// Keep the store import out of the context. Tutorial prompts also load during store startup.
export default function CurrencyProvider(props: {
  children: React.ReactNode;
}): React.JSX.Element {
  const location = useAppSelector((state) => state.game.location);
  const startingYear = useAppSelector((state) => state.game.startingYear);
  const system = useAppSelector((state) =>
    currencyOverride(state.settings.displayCurrency),
  );
  const currency = currencyForLocation(location, startingYear);
  return (
    <SystemCurrencyContext.Provider value={system}>
      <CurrencyContext.Provider value={system ?? currency}>
        {props.children}
      </CurrencyContext.Provider>
    </SystemCurrencyContext.Provider>
  );
}
