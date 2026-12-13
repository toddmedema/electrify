import { LocationType } from "../Types";
import { prefetchLocationWeather } from "../OfflineWeatherData";
import { prefetchBuild, prefetchIcons } from "./OfflineData";

describe("prefetchLocationWeather", () => {
  const originalServiceWorker = navigator.serviceWorker;

  afterEach(() => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: originalServiceWorker,
    });
  });

  it("sends the current build’s hashes for the location, watershed and atlas", async () => {
    const postMessage = jest.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({ active: { postMessage } }),
      },
    });
    const location = {
      id: "PIT",
      watershedId: "AlleghenyUpper",
    } as LocationType;

    await prefetchLocationWeather(location);

    expect(postMessage).toHaveBeenCalledWith({
      type: "CACHE_SCENARIO_DATA",
      locationIds: ["PIT", "AlleghenyUpper"],
      physicalWaterIntegrity: {
        "/data/physical-solo-water-v4.json": expect.stringMatching(/^sha256-/),
        "/data/physical-solo-water-v5.json": expect.stringMatching(/^sha256-/),
        "/data/physical-shared-water-v5.json":
          expect.stringMatching(/^sha256-/),
        "/data/physical-shared-water-v6.json":
          expect.stringMatching(/^sha256-/),
      },
      weather: [
        { id: "PIT", integrity: expect.stringMatching(/^sha256-/) },
        { id: "AlleghenyUpper", integrity: expect.stringMatching(/^sha256-/) },
      ],
    });
  });

  it("caches every Vermont service area's record before an offline expansion run", async () => {
    const postMessage = jest.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve({ active: { postMessage } }) },
    });
    await prefetchLocationWeather({ id: "BurlingtonVT" } as LocationType);
    expect(postMessage).toHaveBeenCalledWith({
      type: "CACHE_SCENARIO_DATA",
      locationIds: ["BurlingtonVT"],
      weather: [
        { id: "BurlingtonVT", integrity: expect.stringMatching(/^sha256-/) },
      ],
      physicalWaterIntegrity: {
        "/data/physical-solo-water-v4.json": expect.stringMatching(/^sha256-/),
        "/data/physical-solo-water-v5.json": expect.stringMatching(/^sha256-/),
        "/data/physical-shared-water-v5.json":
          expect.stringMatching(/^sha256-/),
        "/data/physical-shared-water-v6.json":
          expect.stringMatching(/^sha256-/),
      },
    });
  });

  it("does nothing when no worker controls the app", async () => {
    const postMessage = jest.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({ active: null, postMessage }),
      },
    });

    await expect(
      prefetchLocationWeather({ id: "SF" } as LocationType),
    ).resolves.toBeUndefined();
    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe("prefetchIcons", () => {
  const originalServiceWorker = navigator.serviceWorker;

  afterEach(() => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: originalServiceWorker,
    });
  });

  it("asks the active worker to download every icon", async () => {
    const postMessage = jest.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({ active: { postMessage } }),
      },
    });

    await prefetchIcons();

    expect(postMessage).toHaveBeenCalledWith({ type: "CACHE_ICONS" });
  });

  it("asks the active worker to store the deployed build", async () => {
    const postMessage = jest.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve({ active: { postMessage } }) },
    });

    await prefetchBuild();

    expect(postMessage).toHaveBeenCalledWith({ type: "CACHE_BUILD" });
  });

  it("does nothing when the worker has not activated", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve({ active: null }) },
    });

    await expect(prefetchIcons()).resolves.toBeUndefined();
  });

  it("swallows a failed worker lookup, since prefetching is only an optimization", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.reject(new Error("worker unavailable")) },
    });

    await expect(prefetchIcons()).resolves.toBeUndefined();
  });

  it("swallows a worker that rejects the message", async () => {
    const postMessage = jest.fn(() => {
      throw new Error("DataCloneError");
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve({ active: { postMessage } }) },
    });

    await expect(prefetchIcons()).resolves.toBeUndefined();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it("does nothing in a browser without service workers", async () => {
    // Removing the property is what makes `"serviceWorker" in navigator` false.
    const descriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "serviceWorker",
    );
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    try {
      expect("serviceWorker" in navigator).toBe(false);
      await expect(prefetchIcons()).resolves.toBeUndefined();
    } finally {
      if (descriptor) {
        Object.defineProperty(navigator, "serviceWorker", descriptor);
      }
    }
  });
});
