import * as React from "react";
import type { SparklineInspection } from "./InteractiveSparkline";

export const BuildOutputMonth = React.createContext<
  SparklineInspection | undefined
>(undefined);

/** Limit the month updates to the chart leaves, not the surrounding Build quote and controls. */
export function BuildOutputMonthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [selection, setSelection] = React.useState<{
    index: number | null;
    owner: string | null;
  }>({ index: null, owner: null });
  const select = React.useCallback((owner: string, index: number | null) => {
    setSelection((previous) => {
      if (index === null && previous.owner !== owner) return previous;
      if (index === previous.index && owner === previous.owner) return previous;
      return { index, owner: index === null ? null : owner };
    });
  }, []);
  const inspection = React.useMemo(
    () => ({ ...selection, select }),
    [selection, select],
  );
  return (
    <BuildOutputMonth.Provider value={inspection}>
      {children}
    </BuildOutputMonth.Provider>
  );
}
