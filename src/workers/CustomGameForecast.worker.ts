import { loadSimulationData } from "../data/SimulationData";
import {
  CustomGameForecastRequest,
  CustomGameForecastResponse,
  forecastCoopYearOne,
} from "../helpers/CustomGameForecast";
import { getScenarioLocation } from "../helpers/Locations";

const worker = globalThis as unknown as Worker;
let pending: CustomGameForecastRequest | undefined;
let running = false;

async function calculate(request: CustomGameForecastRequest): Promise<void> {
  const { requestId, scenario, difficulty, seed, seatLocations } = request;
  try {
    const location = getScenarioLocation(scenario);
    if (!location) {
      throw new Error("The custom setup has no playable location");
    }
    // The worker's economy and fuel loads are singletons, so the cities load one at a time;
    // an already loaded city is a no-op, and the request queue keeps requests serial.
    for (const city of [location, ...(seatLocations ?? [])]) {
      await loadSimulationData(city);
    }
    // Seat 0 is the shared setup itself, so a solo forecast is just its first seat.
    const seatOutlooks = forecastCoopYearOne(
      scenario,
      difficulty,
      seed,
      seatLocations ?? [location],
    );
    const response: CustomGameForecastResponse = {
      requestId,
      outlook: seatOutlooks[0],
      ...(seatLocations ? { seatOutlooks } : {}),
    };
    worker.postMessage(response);
  } catch (error) {
    const response: CustomGameForecastResponse = {
      requestId,
      error: error instanceof Error ? error.message : "Forecast failed",
    };
    worker.postMessage(response);
  }
}

async function runPending(): Promise<void> {
  if (running) {
    return;
  }
  running = true;
  while (pending) {
    const request = pending;
    pending = undefined;
    await calculate(request);
  }
  running = false;
}

worker.onmessage = (event: MessageEvent<CustomGameForecastRequest>) => {
  // Finish the calculation in flight, but collapse a burst of edits to its newest request. This
  // also keeps the worker's private, module-global weather data from being loaded concurrently.
  pending = event.data;
  void runPending();
};

export {};
