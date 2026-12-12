import { NEW_VALLEY_DAM_REASON } from "../../helpers/SiteLimitCopy";

/** Short, actionable reasons for the hover card; keep full reasons in the build flow. */
export function buildRailSiteReason(
  reason: string,
  sizeControl: "Generators" | "Storage",
): string {
  if (reason.startsWith("Waiting for upstream connection"))
    return "Waiting for upstream connection.";
  if (reason.startsWith("Connection under construction"))
    return "Connection under construction.";
  switch (reason) {
    case "New Hydro is prohibited here.":
      return "New hydro isn't allowed here.";
    case "Hydro site data unavailable.":
      return "No hydro site data.";
    case "All Hydro sites are used or reserved.":
    case "No sites of this type remain in this territory.":
      return "All suitable sites are taken.";
    case "This tile already has a facility or construction project.":
      return "This tile is occupied.";
    case "This named site has already been used.":
      return "This site is already used.";
    case "Cities add demand and have no building slot.":
      return "Can't build on cities.";
    case "Not available here yet.":
      return "Not available here yet.";
    case NEW_VALLEY_DAM_REASON:
      return NEW_VALLEY_DAM_REASON;
    case "No suitable connected or adjacent sites are available.":
      return "No suitable nearby sites.";
    case "No vacant owned sites support this facility.":
      return "No suitable sites you own.";
    case "No free tile supports this technology.":
    case "No sites available":
    case "No suitable Hydro sites.":
    case "No suitable sites are available.":
      return "No suitable sites.";
    case "Connect an adjacent site first, or choose a highlighted site.":
      return "Connect a nearby site first.";
    case "Acquire this tile before building.":
    case "Claim this tile before building.":
      return "Claim this tile first.";
    case "This technology or project size does not fit this tile.":
    case "This technology or size is unavailable at this site.":
      return "This project doesn't fit here.";
    case "This facility exceeds the available site capacity.":
    case "This project exceeds the territory’s per-site power limit.":
    case "Too large for any remaining site.":
      return `Choose a smaller size in ${sizeControl}.`;
    case "Choose a discovered site.":
    case "Choose a valid tile in this territory.":
    case "Choose a valid territory.":
      return "Choose an available site.";
    default:
      if (reason.startsWith("Reduce "))
        return `Choose a smaller size in ${sizeControl}.`;
      if (reason.startsWith("You've used all "))
        return "All suitable sites are taken.";
      if (/^No .+ sites near /.test(reason)) return "No suitable sites.";
      return "Can’t build here.";
  }
}
