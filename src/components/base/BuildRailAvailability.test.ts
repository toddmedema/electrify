import { buildRailSiteReason } from "./BuildRailAvailability";

test.each([
  ["No geothermal sites near Burlington.", "No sites available"],
  [
    "You've used all 12 sites near a city with a very long name.",
    "No sites available",
  ],
  ["No suitable Hydro sites.", "No sites available"],
  ["All Hydro sites are used or reserved.", "No sites available"],
  ["New Hydro is prohibited here.", "New hydro isn't allowed here."],
  ["Hydro site data unavailable.", "No hydro site data."],
  ["No vacant owned sites support this facility.", "No sites available"],
  ["No free tile supports this technology.", "No sites available"],
  ["Unexpected local condition", "Can’t build here."],
  [
    "This tile already has a facility or construction project.",
    "This tile is occupied.",
  ],
  [
    "This facility exceeds the available site capacity.",
    "Choose a smaller size in Storage.",
  ],
  [
    "Waiting for upstream connection · Connects October 2043",
    "Waiting for upstream connection.",
  ],
])("rail shortens %s", (original, compact) => {
  expect(buildRailSiteReason(original, "Storage")).toBe(compact);
});
