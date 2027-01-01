import * as React from "react";
import { CurrencyType, USD_CURRENCY } from "../../helpers/Currency";
import { summaryCurrencyFormatters } from "../../helpers/SummaryFormat";

/** Context updates reach labels beneath Compositor's render guard when locations change. */
export const CurrencyContext = React.createContext<CurrencyType>(USD_CURRENCY);

export const SystemCurrencyContext = React.createContext<
  CurrencyType | undefined
>(undefined);

export function useCurrency(preview?: CurrencyType): CurrencyType {
  const system = React.useContext(SystemCurrencyContext);
  const active = React.useContext(CurrencyContext);
  return system ?? preview ?? active;
}

/** Previews and completed results supply their own currency instead of the active game's. */
export function useMoney(override?: CurrencyType) {
  const currency = useCurrency(override);
  return React.useMemo(() => summaryCurrencyFormatters(currency), [currency]);
}
