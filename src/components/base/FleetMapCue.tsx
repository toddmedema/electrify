import * as React from "react";

type CueSource = "pointer" | "focus";
type FleetCue = Record<CueSource, number | null> & { preferred: CueSource };

/** Fleet rows point at their map tiles without putting every hover through Redux. */
const FleetMapCueContext = React.createContext<{
  hoveredFacilityId: number | null;
  updateCue: (source: CueSource, id: number, active: boolean) => void;
}>({
  hoveredFacilityId: null,
  updateCue: () => {},
});

export function FleetMapCueProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [cue, setCue] = React.useState<FleetCue>({
    pointer: null,
    focus: null,
    preferred: "pointer",
  });
  const updateCue = React.useCallback(
    (source: CueSource, id: number, active: boolean) => {
      setCue((current) => {
        if (active) return { ...current, [source]: id, preferred: source };
        return current[source] === id
          ? { ...current, [source]: null }
          : current;
      });
    },
    [],
  );
  const hoveredFacilityId = cue[cue.preferred] ?? cue.pointer ?? cue.focus;
  const value = React.useMemo(
    () => ({ hoveredFacilityId, updateCue }),
    [hoveredFacilityId, updateCue],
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
