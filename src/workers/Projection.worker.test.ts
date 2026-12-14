import fs from "fs";
import path from "path";
import { PHYSICAL_WATER_ASSET_PATHS } from "../data/PhysicalSoloWaterAsset";
import type {
  GameType,
  PowerAgreementReceipt,
  TickPresentFutureType,
} from "../Types";

const mockEconomy = jest.fn();
const mockFuelPrices = jest.fn();
const mockWeather = jest.fn();
const mockProjection = jest.fn();
const mockAgreementForecast = jest.fn();
jest.mock("../helpers/AgreementForecast", () => ({
  computeAgreementForecast: (...args: unknown[]) =>
    mockAgreementForecast(...args),
}));
const mockPackProjection = jest.fn((projection: unknown) => ({
  transport: projection,
  transfers: [],
}));
jest.mock("../components/base/ProjectionTransport", () => ({
  packProjection: (projection: unknown) => mockPackProjection(projection),
}));
jest.mock("../helpers/Projection", () => ({
  selectProjection: (...args: unknown[]) => mockProjection(...args),
}));

const worker = globalThis as unknown as Worker;
const originalHandler = worker.onmessage;
const originalFetch = global.fetch;
let requestId = 0;
let reply: jest.SpyInstance;

beforeEach(() => {
  const data = path.join(process.cwd(), "public/data");
  const csv = (file: string) => ({
    ok: true,
    text: async () => fs.readFileSync(path.join(data, file), "utf8"),
  });
  mockEconomy.mockReset().mockImplementation(async () => csv("EconomyRaw.csv"));
  mockFuelPrices
    .mockReset()
    .mockImplementation(async () => csv("FuelPricesRaw.csv"));
  mockWeather.mockReset().mockImplementation(async () => ({
    ok: true,
    arrayBuffer: async () => {
      const bytes = fs.readFileSync(path.join(data, "weather/PIT.bin"));
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      );
    },
  }));
  global.fetch = jest.fn((input) => {
    const url = String(input);
    if (PHYSICAL_WATER_ASSET_PATHS.some((path) => path === url))
      return Promise.resolve({
        ok: true,
        json: async () =>
          JSON.parse(
            fs.readFileSync(path.join(data, path.basename(url)), "utf8"),
          ),
      } as Response);
    return url.endsWith(".bin")
      ? mockWeather(url)
      : url.includes("Economy")
        ? mockEconomy()
        : mockFuelPrices();
  });
  mockProjection.mockReset().mockReturnValue({ forecast: [] });
  mockAgreementForecast.mockReset().mockReturnValue({ cashDifference: -100 });
  mockPackProjection.mockReset().mockImplementation((projection) => ({
    transport: projection,
    transfers: [],
  }));
  reply = jest.spyOn(worker, "postMessage").mockImplementation(() => undefined);
  jest.isolateModules(() => require("./Projection.worker"));
});

afterEach(() => {
  global.fetch = originalFetch;
  worker.onmessage = originalHandler;
  reply.mockRestore();
});

async function request(location = "london", seed = 7, watershedId?: string) {
  const game = { seed, location: { id: location, watershedId } } as GameType;
  const now = { minute: 0 } as TickPresentFutureType;
  return new Promise<{ requestId: number; error?: boolean }>((resolve) => {
    reply.mockImplementationOnce(resolve);
    worker.onmessage?.({
      data: { requestId: ++requestId, game, now },
    } as MessageEvent);
  });
}

it("keeps initialized data and its forecast caches between requests for the same run", async () => {
  await request();
  await request();
  expect(mockEconomy).toHaveBeenCalledTimes(1);
  expect(mockFuelPrices).toHaveBeenCalledTimes(1);
  expect(mockWeather).toHaveBeenCalledTimes(1);
  expect(mockProjection).toHaveBeenCalledTimes(2);
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.map(([url]) => url)
      .filter((url) => PHYSICAL_WATER_ASSET_PATHS.some((path) => path === url)),
  ).toEqual(PHYSICAL_WATER_ASSET_PATHS);
  expect(mockPackProjection).toHaveBeenCalledTimes(2);
  expect(reply).toHaveBeenLastCalledWith(
    { requestId, transport: { forecast: [] } },
    [],
  );
});

it("reloads weather when either the city or watershed changes", async () => {
  await request();
  await request("paris");
  await request("paris", 7, "basin");
  await request("paris", 7, "basin");
  expect(mockWeather).toHaveBeenCalledTimes(3);
  expect(mockEconomy).toHaveBeenCalledTimes(1);
  expect(mockFuelPrices).toHaveBeenCalledTimes(1);
});

it("reuses the recorded inputs when a different run seed arrives", async () => {
  await request();
  await request("london", 8);
  await request("london", 8);
  expect(mockEconomy).toHaveBeenCalledTimes(1);
  expect(mockFuelPrices).toHaveBeenCalledTimes(1);
  expect(mockWeather).toHaveBeenCalledTimes(1);
});

it("retries failed initialization without reloading successful data", async () => {
  mockWeather.mockRejectedValueOnce(new Error("offline"));
  expect((await request()).error).toBe(true);
  expect(mockProjection).not.toHaveBeenCalled();
  expect((await request()).error).toBeUndefined();
  expect(mockEconomy).toHaveBeenCalledTimes(1);
  expect(mockFuelPrices).toHaveBeenCalledTimes(1);
  expect(mockWeather).toHaveBeenCalledTimes(2);
  expect(mockProjection).toHaveBeenCalledTimes(1);
});

it("retries an unsuccessful economy load", async () => {
  mockEconomy.mockRejectedValueOnce(new Error("offline"));
  expect((await request()).error).toBe(true);
  expect((await request()).error).toBeUndefined();
  expect(mockEconomy).toHaveBeenCalledTimes(2);
  expect(mockFuelPrices).toHaveBeenCalledTimes(1);
  expect(mockWeather).toHaveBeenCalledTimes(1);
});

it("uses the existing serialized data loader for paired agreement forecasts without packing a second projection", async () => {
  const game = { seed: 7, location: { id: "london" } } as GameType;
  const offer: PowerAgreementReceipt = {
    termsVersion: 3,
    blockId: "champlain-nuclear",
    cycle: 0,
    acceptedMinute: 224640,
    startMinute: 259200,
    endMinute: 276480,
    durationYears: 1,
    signingMarketPricePerMWh: 98.2,
    signingTemperatureC: -5.8,
  };
  const response = new Promise((resolve) =>
    reply.mockImplementationOnce(resolve),
  );
  worker.onmessage?.({
    data: {
      kind: "agreement",
      requestId: ++requestId,
      game,
      offer,
      cacheEpoch: "new-session",
    },
  } as MessageEvent);
  await response;
  expect(mockAgreementForecast).toHaveBeenCalledWith(
    game,
    offer,
    "new-session",
  );
  expect(mockProjection).not.toHaveBeenCalled();
  expect(mockPackProjection).not.toHaveBeenCalled();
  expect(reply).toHaveBeenCalledWith({
    requestId,
    agreementForecast: { cashDifference: -100 },
  });
});
