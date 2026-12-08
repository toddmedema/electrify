import * as React from "react";

/** Fleet rows point at their map tiles without putting every hover through Redux. */
const FleetMapCueContext = React.createContext<{
  hoveredFacilityId: number | null;
  setHoveredFacilityId: React.Dispatch<React.SetStateAction<number | null>>;
}>({
  hoveredFacilityId: null,
  setHoveredFacilityId: () => {},
});

export function FleetMapCueProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [hoveredFacilityId, setHoveredFacilityId] = React.useState<
    number | null
  >(null);
  const value = React.useMemo(
    () => ({ hoveredFacilityId, setHoveredFacilityId }),
    [hoveredFacilityId],
  );
  return (
    <FleetMapCueContext.Provider value={value}>
      {children}
    </FleetMapCueContext.Provider>
  );
}

export function useFleetMapCue() {
  return React.useContext(FleetMapCueContext);
}
