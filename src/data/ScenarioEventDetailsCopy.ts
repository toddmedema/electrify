import { scenarioEventSource } from "./ScenarioEventDetailsAsset";

type Catalogue = Readonly<
  Record<string, string | { body: string; forecast?: string }>
>;

let catalogue: Catalogue | undefined =
  scenarioEventSource instanceof URL ? undefined : scenarioEventSource;
let pending: Promise<void> | undefined;

function valid(value: unknown): value is Catalogue {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 118 &&
    Object.values(value).every((entry) =>
      typeof entry === "string"
        ? entry.trim()
        : entry &&
          typeof entry.body === "string" &&
          entry.body.trim() &&
          (entry.forecast === undefined ||
            (typeof entry.forecast === "string" && entry.forecast.trim())),
    )
  );
}

export async function prepareScenarioEventDetails(): Promise<void> {
  if (catalogue || !(scenarioEventSource instanceof URL)) return;
  return (pending ??= fetch(scenarioEventSource)
    .then((response) => {
      if (!response.ok)
        throw new Error(`Scenario events: HTTP ${response.status}`);
      return response.json();
    })
    .then((data: unknown) => {
      if (!valid(data)) throw new Error("Invalid scenario event catalogue");
      catalogue = data;
    })
    .finally(() => {
      pending = undefined;
    }));
}

export function scenarioEventDetailsReady() {
  return catalogue !== undefined;
}

export function scenarioEventCopy(key: string) {
  return catalogue && Object.hasOwn(catalogue, key)
    ? catalogue[key]
    : undefined;
}
