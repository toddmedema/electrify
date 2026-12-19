// Couch seats can open Events without mounting MapWorkspace. Keep their copy
// local to the desktop renderer. Webpack fingerprints the web JSON separately
// and includes it in the static asset manifest used by the offline installer.
export const scenarioEventSource:
  URL | typeof import("./ScenarioEventDetails.json") =
  process.env.REACT_APP_DESKTOP === "true"
    ? require("./ScenarioEventDetails.json")
    : new URL("./ScenarioEventDetails.json", import.meta.url);
