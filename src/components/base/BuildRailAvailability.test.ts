import { buildRailSiteReason } from "./BuildRailAvailability";

test.each([
  ["No geothermal sites near Burlington.", "No suitable sites."],
  [
    "You've used all 12 sites near a city with a very long name.",
    "All suitable sites are taken.",
  ],
  ["No suitable Hydro sites.", "No suitable sites."],
  ["All Hydro sites are used or reserved.", "All suitable sites are taken."],
  ["New Hydro is prohibited here.", "New hydro isn't allowed here."],
  ["Hydro site data unavailable.", "No hydro site data."],
  [
    "No vacant owned sites support this facility.",
    "No suitable sites you own.",
  ],
  ["No free tile supports this technology.", "No suitable sites."],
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
