import { GENERATORS, STORAGE } from "../data/Facilities";
import { createGame } from "../testing/Simulator";
import { coopBoardGame } from "../testing/CoopBoardFixtures";
import { regionalMapViews, regionalProjectSites } from "../helpers/RegionalMap";
import { forecastWorkerSnapshot } from "../components/base/ForecastWorkerSnapshot";
import {
  computeOutlook,
  OutlookReply,
  OutlookRequest,
} from "../components/base/OutlookForecast";

jest.mock("../data/SimulationData", () => ({
  loadSimulationData: async () => undefined,
}));

const worker = globalThis as unknown as Worker;
const originalHandler = worker.onmessage;
let postMessage: jest.SpyInstance;

beforeEach(() => {
  postMessage = jest
    .spyOn(worker, "postMessage")
    .mockImplementation(() => undefined);
  require("./Outlook.worker");
});

afterAll(() => {
  worker.onmessage = originalHandler;
});

afterEach(() => postMessage.mockRestore());

it.each(["generator", "storage"] as const)(
  "keeps the selected regional site in a %s worker forecast and matches the page fallback",
  async (kind) => {
    const game = createGame({ scenarioId: 116, seed: 188 });
    game.date.year = 2020;
    game.timeline.forEach((tick) => {
      tick.cash = 1e12;
    });
    const facility =
      kind === "generator"
        ? GENERATORS(game, 100e6, [], []).find(
            (quote) => quote.name === "Wind",
          )!
        : STORAGE(game, 100e6).find((quote) => quote.name === "Battery")!;
    const [site] = regionalProjectSites(regionalMapViews(game), facility);
    const snapshot = forecastWorkerSnapshot(game);
    const expected = computeOutlook(
      "buildImpact",
      snapshot,
      facility,
      undefined,
      site.id,
    );
    expect(expected).toBeDefined();
    expect(expected).toEqual(
      computeOutlook("buildImpact", game, facility, undefined, site.id),
    );
    const result = await new Promise<OutlookReply>((resolve) => {
      postMessage.mockImplementationOnce(resolve);
      const request: OutlookRequest = {
        requestId: 1,
        kind: "buildImpact",
        game: snapshot,
        facility,
        tileId: site.id,
      };
      worker.onmessage?.({ data: request } as MessageEvent<OutlookRequest>);
    });
    expect(result).toEqual({ requestId: 1, result: expected });
  },
);

it("forecasts the explicit non-default co-op site", async () => {
  const { game, tiles } = coopBoardGame(["plains", "mountain"]);
  const facility = GENERATORS(game, 50e6, [], []).find(
    ({ name }) => name === "Wind",
  )!;
  const snapshot = forecastWorkerSnapshot(game);
  const expected = computeOutlook(
    "buildImpact",
    snapshot,
    facility,
    undefined,
    tiles.mountain,
  );
  expect(expected).toBeDefined();
  expect(expected).not.toEqual(
    computeOutlook("buildImpact", snapshot, facility, undefined, tiles.plains),
  );
  const reply = await new Promise<OutlookReply>((resolve) => {
    postMessage.mockImplementationOnce(resolve);
    const request: OutlookRequest = {
      requestId: 2,
      kind: "buildImpact",
      game: snapshot,
      facility,
      tileId: tiles.mountain,
    };
    worker.onmessage?.({ data: request } as MessageEvent<OutlookRequest>);
  });
  expect(reply).toEqual({ requestId: 2, result: expected });
});
