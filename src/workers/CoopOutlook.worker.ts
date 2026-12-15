import { loadSimulationData } from "../data/SimulationData";
import type { GameType } from "../Types";
import { forecastCompany, type CompanyForecast } from "../multiplayer/Outlook";

const worker = globalThis as unknown as Worker;

worker.onmessage = async ({
  data,
}: MessageEvent<{ id: string; game: GameType }[]>) => {
  const forecasts: Record<string, CompanyForecast> = {};
  for (const { game, id } of data) {
    try {
      await loadSimulationData(game.location);
      forecasts[id] = forecastCompany(game);
    } catch (_error) {
      forecasts[id] = { status: "unknown", reasons: [] };
    }
  }
  worker.postMessage(forecasts);
};
