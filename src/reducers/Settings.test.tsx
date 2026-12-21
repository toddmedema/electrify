import type { DesktopBridge } from "../Desktop";
import { seatPresentation } from "../couch/Presentation";
import { isDesktopScreen } from "../Globals";

jest.mock("../Globals", () => {
  const actual = jest.requireActual("../Globals");
  return {
    ...actual,
    getLocalStorage: () => globalThis.localStorage,
  };
});

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
}
jest.mock("../data/Audio", () => ({ pause: jest.fn(), resume: jest.fn() }));

function settings() {
  let result!: typeof import("./Settings");
  jest.isolateModules(() => {
    result = require("./Settings");
  });
  return result;
}
beforeEach(() => {
  localStorage.clear();
  delete window.electrifyDesktop;
});
afterEach(() => {
  localStorage.clear();
  delete window.electrifyDesktop;
  jest.restoreAllMocks();
  delete (navigator as Navigator & { standalone?: boolean }).standalone;
});

it("preserves the browser's first-run sound permission and omits desktop defaults", () => {
  const { initialSettings } = settings();
  expect(initialSettings.audioEnabled).toBeUndefined();
  expect(initialSettings.controllerVibrationEnabled).toBeUndefined();
  expect(initialSettings.steamTimelineEnabled).toBeUndefined();
});

it.each(["light", "dark", "system"])(
  "ignores the retired appearance preference %s without changing other display settings",
  (previousTheme) => {
    localStorage.setItem("theme", previousTheme);
    localStorage.setItem("highQualityGraphics", "false");
    const { initialSettings } = settings();
    expect(initialSettings).not.toHaveProperty("theme");
    expect(seatPresentation(initialSettings)).not.toHaveProperty("theme");
    expect(initialSettings).toMatchObject({
      highQualityGraphics: false,
    });
    expect(localStorage.getItem("theme")).toBe(previousTheme);
  },
);

it("ignores the retired Reduce motion override", () => {
  localStorage.setItem("reduceMotion", "true");
  expect(settings().initialSettings).not.toHaveProperty("reduceMotion");
});

it("defaults to pausing on commissioning and persists the choice to keep playing", () => {
  const { default: reducer, initialSettings, change } = settings();
  expect(initialSettings.autoPauseOnFacilityCompletion).toBe(true);
  reducer(initialSettings, change({ autoPauseOnFacilityCompletion: false }));
  expect(settings().initialSettings.autoPauseOnFacilityCompletion).toBe(false);
});

it("defaults Electron sound and controller vibration on, with highlights off", () => {
  window.electrifyDesktop = { apiVersion: 1 } as DesktopBridge;
  const { initialSettings } = settings();
  expect(initialSettings.audioEnabled).toBe(true);
  expect(initialSettings.controllerVibrationEnabled).toBe(true);
  expect(initialSettings.steamTimelineEnabled).toBe(false);
});

it("keeps an explicit controller vibration opt-out across relaunch", () => {
  window.electrifyDesktop = { apiVersion: 1 } as DesktopBridge;
  localStorage.setItem("controllerVibrationEnabled", "false");
  expect(settings().initialSettings.controllerVibrationEnabled).toBe(false);
});

it("keeps an explicit desktop mute and zero effects volume across relaunch", () => {
  window.electrifyDesktop = { apiVersion: 1 } as DesktopBridge;
  localStorage.setItem("audioEnabled", "false");
  localStorage.setItem("soundEffectsVolume", "0");
  const { initialSettings } = settings();
  expect(initialSettings.audioEnabled).toBe(false);
  expect(initialSettings.soundEffectsVolume).toBe(0);
});

it("persists optional desktop preferences independently of the sound switch", () => {
  window.electrifyDesktop = { apiVersion: 1 } as DesktopBridge;
  const { default: reducer, initialSettings, change } = settings();
  const updated = reducer(
    initialSettings,
    change({
      audioEnabled: false,
      controllerVibrationEnabled: true,
      steamTimelineEnabled: true,
    }),
  );
  expect(updated.audioEnabled).toBe(false);
  expect(updated.controllerVibrationEnabled).toBe(true);
  expect(updated.steamTimelineEnabled).toBe(true);
  const restored = settings().initialSettings;
  expect(restored).toMatchObject({
    audioEnabled: false,
    controllerVibrationEnabled: true,
    steamTimelineEnabled: true,
  });
});

it.each([1.5, 2])(
  "restores an explicit stored scale and persists changes to %p",
  (scale) => {
    localStorage.setItem("interfaceScale", "1.75");
    const { default: reducer, initialSettings, change } = settings();
    expect(initialSettings.interfaceScale).toBe(1.75);
    const large = reducer(initialSettings, change({ interfaceScale: scale }));
    expect(large.interfaceScale).toBe(scale);
    expect(settings().initialSettings.interfaceScale).toBe(scale);
    const invalid = reducer(
      large,
      change({ interfaceScale: "300%" } as unknown as Parameters<
        typeof change
      >[0]),
    );
    expect(invalid.interfaceScale).toBe(1);
    expect(localStorage.getItem("interfaceScale")).toBe("1");
  },
);

it.each(["", "NaN", '"1.5"', "{}", "0.5", "3", "1.5junk"])(
  "rejects a malformed stored interface scale: %p",
  (stored) => {
    localStorage.setItem("interfaceScale", stored);
    expect(settings().initialSettings.interfaceScale).toBe(1);
  },
);

it.each(["standalone", "ios"])(
  "defaults installed %s PWA sound on and remembers an explicit mute after relaunch",
  (platform) => {
    if (platform === "ios") {
      Object.defineProperty(navigator, "standalone", {
        configurable: true,
        value: true,
      });
    } else {
      const matchMedia = window.matchMedia;
      jest.spyOn(window, "matchMedia").mockImplementation((query) => ({
        ...matchMedia(query),
        matches: query === "(display-mode: standalone)",
      }));
    }
    const { default: reducer, initialSettings, change } = settings();
    expect(initialSettings.audioEnabled).toBe(true);
    expect(initialSettings.controllerVibrationEnabled).toBeUndefined();
    expect(initialSettings.steamTimelineEnabled).toBeUndefined();
    expect(initialSettings.screenEdgePadding).toBe(0);
    reducer(initialSettings, change({ audioEnabled: false }));
    expect(settings().initialSettings.audioEnabled).toBe(false);
    reducer(initialSettings, change({ audioEnabled: true }));
    expect(settings().initialSettings.audioEnabled).toBe(true);
  },
);

it.each(["", "NaN", '"4"', "-2", "3", "4.1", "4junk"])(
  "rejects a malformed stored padding: %p",
  (padding) => {
    localStorage.setItem("screenEdgePadding", padding);
    expect(settings().initialSettings.screenEdgePadding).toBe(0);
  },
);

it("persists independent padding choices and rejects invalid runtime values", () => {
  const { default: reducer, initialSettings, change } = settings();
  expect(initialSettings.screenEdgePadding).toBe(0);
  for (const padding of [4, 2, 0] as const) {
    const updated = reducer(
      initialSettings,
      change({ screenEdgePadding: padding }),
    );
    expect(updated.screenEdgePadding).toBe(padding);
    expect(settings().initialSettings.screenEdgePadding).toBe(padding);
    expect(updated.interfaceScale).toBe(1);
  }
  const invalid = reducer(
    initialSettings,
    change({ screenEdgePadding: -4 } as unknown as Parameters<
      typeof change
    >[0]),
  );
  expect(invalid.screenEdgePadding).toBe(0);
  expect(localStorage.getItem("screenEdgePadding")).toBe("0");
});

it("projects zero padding to seats without overwriting shared shell preferences", () => {
  const {
    default: reducer,
    initialSettings,
    change,
    applyPresentation,
  } = settings();
  const shell = reducer(
    initialSettings,
    change({
      screenEdgePadding: 4,
      interfaceScale: 1.5,
      audioEnabled: true,
    }),
  );
  const seat = reducer(shell, applyPresentation(seatPresentation(shell)));
  expect(seat).toMatchObject({
    screenEdgePadding: 0,
    interfaceScale: 1.5,
    audioEnabled: false,
  });
  expect(settings().initialSettings).toMatchObject({
    screenEdgePadding: 4,
    interfaceScale: 1.5,
    audioEnabled: true,
  });
});

it("defaults graphics quality from the screen and remembers an explicit choice", () => {
  setViewportWidth(1280);
  expect(isDesktopScreen()).toBe(true);
  expect(settings().initialSettings.highQualityGraphics).toBe(false);

  setViewportWidth(1299);
  expect(settings().initialSettings.highQualityGraphics).toBe(false);

  setViewportWidth(1300);
  expect(settings().initialSettings.highQualityGraphics).toBe(true);

  localStorage.setItem("highQualityGraphics", "unrecognized");
  const {
    default: reducer,
    initialSettings,
    change,
    applyPresentation,
  } = settings();
  expect(initialSettings.highQualityGraphics).toBe(false);

  const high = reducer(initialSettings, change({ highQualityGraphics: true }));
  expect(high.highQualityGraphics).toBe(true);
  expect(settings().initialSettings.highQualityGraphics).toBe(true);
  expect(
    reducer(initialSettings, applyPresentation(seatPresentation(high))),
  ).toMatchObject({ highQualityGraphics: true, audioEnabled: false });

  reducer(high, change({ highQualityGraphics: false }));
  setViewportWidth(1300);
  expect(settings().initialSettings.highQualityGraphics).toBe(false);
});

it("defaults the clock to analog and restores an explicit digital choice", () => {
  localStorage.setItem("clockType", "24-hour");
  const { default: reducer, initialSettings, change } = settings();
  expect(initialSettings.clockType).toBe("analog");
  reducer(initialSettings, change({ clockType: "digital" }));
  expect(settings().initialSettings.clockType).toBe("digital");
});
