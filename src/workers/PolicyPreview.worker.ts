import { createForecastDataLoader } from "./ForecastData";
import { previewPolicy } from "../helpers/PolicyPreview";
import { GameType, PolicyChangeType } from "../Types";

const loadData = createForecastDataLoader();
const worker = globalThis as unknown as Worker;
worker.onmessage = async (
  event: MessageEvent<{
    game: GameType;
    change: PolicyChangeType;
    month: number;
  }>,
) => {
  try {
    const { game, change, month } = event.data;
    await loadData(game.location);
    worker.postMessage({
      result: previewPolicy(game, change, month),
    });
  } catch (_error) {
    worker.postMessage({
      error:
        "Couldn't estimate this change. Try another choice or reopen the program.",
    });
  }
};
export {};
