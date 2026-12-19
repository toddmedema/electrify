import {
  prepareScenarioEventDetails,
  scenarioEventDetailsReady,
} from "../../data/ScenarioEventDetailsCopy";
import * as React from "react";
import { lazyView } from "./LazyViewBoundary";

type Module = typeof import("./MapWorkspace");

let pending: Promise<Module> | undefined;
let workspace: Module["default"] | undefined;

/** Mission loading and direct entry share a single download, including on Retry. */
export function loadMapWorkspace() {
  return (pending ??= Promise.all([
    import(/* webpackChunkName: "map-workspace" */ "./MapWorkspace"),
    prepareScenarioEventDetails().catch((error: unknown) => {
      console.warn("Scenario details unavailable. Using base events.", error);
    }),
  ])
    .then(([module]) => {
      workspace = module.default;
      if (!scenarioEventDetailsReady()) pending = undefined;
      return module;
    })
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

let DeferredWorkspace = lazyView(loadMapWorkspace);

export function LoadedMapWorkspace(
  props: React.ComponentProps<Module["default"]>,
) {
  const [View] = React.useState(() => workspace ?? DeferredWorkspace);
  React.useEffect(() => {
    // Keep the fallback for this mount, including its initial Suspense retry.
    // A new direct entry needs a fresh lazy type to retry the catalogue.
    if (!scenarioEventDetailsReady()) {
      workspace = undefined;
      DeferredWorkspace = lazyView(loadMapWorkspace);
    }
  }, []);
  return React.createElement(View, props);
}
