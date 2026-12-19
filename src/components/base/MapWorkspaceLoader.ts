import { prepareScenarioEventDetails } from "../../data/ScenarioEventDetailsCopy";
import * as React from "react";
import { lazyView } from "./LazyViewBoundary";

type Module = typeof import("./MapWorkspace");

let pending: Promise<Module> | undefined;
let workspace: Module["default"] | undefined;

/** Mission loading and direct entry share a single download, including on Retry. */
export function loadMapWorkspace() {
  return (pending ??= Promise.all([
    import(/* webpackChunkName: "map-workspace" */ "./MapWorkspace"),
    prepareScenarioEventDetails(),
  ])
    .then(([module]) => {
      workspace = module.default;
      return module;
    })
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

const DeferredWorkspace = lazyView(loadMapWorkspace);

export function LoadedMapWorkspace(
  props: React.ComponentProps<Module["default"]>,
) {
  const [View] = React.useState(() => workspace ?? DeferredWorkspace);
  return React.createElement(View, props);
}
