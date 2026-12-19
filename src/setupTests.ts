// jest-dom adds custom jest matchers for asserting on DOM nodes.
// https://github.com/testing-library/jest-dom
import "@testing-library/jest-dom";
import { loadPhysicalWaterFromDisk } from "./testing/PhysicalWater";

loadPhysicalWaterFromDisk();

// Every test starts on real timers, so one that fails before restoring fake timers cannot stall
// the real-timer waits of the tests after it. This runs before each file's own beforeEach, so
// suites that install fake timers there still get them.
beforeEach(() => {
  jest.useRealTimers();
});
jest.mock("./helpers/PolicyPreviewClient", () => ({
  createPolicyPreviewWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

// uPlot watches for device-pixel-ratio changes as soon as it is imported, and jsdom has no
// matchMedia, so merely importing a chart would fail a suite. The charts never render in jsdom
// (they wait for a laid-out width, which jsdom never reports), so a stub that matches nothing
// is enough.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// Every chart watches its container for a width to lay out in, and jsdom has no ResizeObserver.
// One that never reports is the honest stub here: jsdom lays nothing out, so the width stays at
// zero and uPlot is never built, which is exactly what the charts do in a real pane of no width.
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    public observe() {
      return undefined;
    }
    public unobserve() {
      return undefined;
    }
    public disconnect() {
      return undefined;
    }
  };
}

// Browser analytics lives in public/analytics.js, which jsdom does not load. Game tests have
// no analytics bridge or remote script; clear their bounded local event buffer after each test.
afterEach(() => {
  delete window.electrifyAnalyticsQueue;
});

// Webpack recognizes import.meta.url as the entry point for a code-split Web Worker, while Jest's
// CommonJS parser intentionally does not. Component tests replace this browser-only constructor
// with their own workers when they exercise the protocol; everything else gets an inert stub.
jest.mock("./helpers/CustomGameForecastClient", () => ({
  createCustomGameForecastWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

jest.mock("./helpers/CustomGameFleetClient", () => ({
  createCustomGameFleetWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

jest.mock("./helpers/DataCenterSetupClient", () => ({
  createDataCenterSetupWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

jest.mock("./components/base/ProjectionWorkerClient", () => ({
  createProjectionWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

jest.mock("./multiplayer/OutlookWorkerClient", () => ({
  createCoopOutlookWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

jest.mock("./components/base/OutlookWorkerClient", () => ({
  createOutlookWorker: () => ({
    onmessage: null,
    onerror: null,
    postMessage: () => undefined,
    terminate: () => undefined,
  }),
}));

// Use the packaged copy in synchronous component tests. The web loader suite
// supplies a URL instead to exercise download, validation and retry.
jest.mock("./data/ScenarioEventDetailsAsset", () => ({
  scenarioEventSource: require("./data/ScenarioEventDetails.json"),
}));
