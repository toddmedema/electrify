import { login } from "../../Globals";
import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import Settings, { Props } from "./Settings";
import { clearAppCache } from "../../helpers/Cache";
import settingsReducer from "../../reducers/Settings";
import type { DesktopBridge } from "../../Desktop";
import { updateInputPresentation } from "../../desktop/InputPresentation";

jest.mock("../../Globals", () => ({
  ...jest.requireActual("../../Globals"),
  login: jest.fn(async () => true),
}));

jest.mock("../../AppVersion", () => ({ APP_VERSION: "26sept26-1507" }));

jest.mock("../../helpers/Cache", () => ({
  clearAppCache: jest.fn(async () => undefined),
}));

const mockedClearAppCache = clearAppCache as jest.MockedFunction<
  typeof clearAppCache
>;

function renderSettings(overrides: Partial<Props> = {}) {
  const props: Props = {
    settings: {
      musicVolume: 1,
      soundEffectsVolume: 1,
      units: "metric",
      theme: "system",
    },
    loggedIn: false,
    onLogout: () => undefined,
    onChangeName: () => undefined,
    onAudioChange: () => undefined,
    onMusicVolumeChange: () => undefined,
    onSoundEffectsVolumeChange: () => undefined,
    onUnitsChange: () => undefined,
    onThemeChange: () => undefined,
    onHighQualityGraphicsChange: () => undefined,
    onReduceMotionChange: () => undefined,
    onClockTypeChange: () => undefined,
    onCompletionPauseChange: () => undefined,
    onInterfaceScaleChange: () => undefined,
    onScreenEdgePaddingChange: () => undefined,
    onBack: () => undefined,
    ...overrides,
  };
  const store = configureStore({
    reducer: { settings: settingsReducer },
    preloadedState: { settings: props.settings },
  });
  return render(
    <Provider store={store}>
      <Settings {...props} />
    </Provider>,
  );
}

// Fake timers and nodes added outside React must not leak into later tests when one fails.
const attached: Element[] = [];
function attach(...nodes: Element[]) {
  document.body.append(...nodes);
  attached.push(...nodes);
}
afterEach(() => {
  jest.useRealTimers();
  attached.splice(0).forEach((node) => node.remove());
});

describe("Settings", () => {
  it.each(["google", "apple"] as const)(
    "passes only the current mailing-list choice to %s sign-in",
    async (provider) => {
      const onLogin = login as jest.Mock;
      renderSettings();
      const region = screen.getByLabelText("Leaderboard", {
        selector: "section",
      });
      expect(region).toHaveRole("region");
      const leaderboard = within(region);
      const checkbox = leaderboard.getByRole("checkbox", {
        name: "Join the Electrify mailing list",
      });
      const signIn = leaderboard.getByRole("button", {
        name: `Sign in with ${provider === "google" ? "Google" : "Apple"}`,
      });

      async function signInAndWait() {
        fireEvent.click(signIn);
        await waitFor(() => expect(signIn).toBeEnabled());
      }
      expect(checkbox).not.toBeChecked();
      await signInAndWait();
      fireEvent.click(checkbox);
      await signInAndWait();
      fireEvent.click(checkbox);
      await signInAndWait();
      expect(onLogin.mock.calls).toEqual([
        [{ provider, mailingList: false }],
        [{ provider, mailingList: true }],
        [{ provider, mailingList: false }],
      ]);
    },
  );

  it("resets mailing-list consent when Settings reopens", () => {
    const getConsent = () =>
      within(screen.getByRole("region", { name: "Leaderboard" })).getByRole(
        "checkbox",
        { name: "Join the Electrify mailing list" },
      );
    const view = renderSettings();
    const checkbox = getConsent();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    view.unmount();
    renderSettings();
    expect(getConsent()).not.toBeChecked();
  });

  afterEach(() => {
    act(() => updateInputPresentation({ active: false }));
    delete window.electrifyDesktop;
    localStorage.removeItem("controllerVibrationEnabled");
    localStorage.removeItem("steamTimelineEnabled");
  });

  it("keeps desktop feedback preferences out of the browser edition", () => {
    renderSettings();
    expect(
      screen.queryByRole("switch", { name: "Controller vibration" }),
    ).toBeNull();
    expect(
      screen.queryByRole("switch", { name: "Recorded highlights" }),
    ).toBeNull();
  });

  it("offers independent saved opt-ins while muted and explains unsupported recording", async () => {
    window.electrifyDesktop = {
      apiVersion: 1,
      getState: jest.fn(async () => ({
        display: {
          fullscreen: true,
          width: 1280,
          height: 720,
          resolutions: [],
        },
        steam: {
          available: false,
          online: false,
          cloudEnabled: false,
          timelineSupported: false,
        },
      })),
      onStateChanged: jest.fn(() => () => {}),
    } as unknown as DesktopBridge;
    // Preload the real lazy controls so a cold module transform cannot consume findBy's timeout.
    await import("../base/DesktopFeedbackSettings");
    renderSettings({
      settings: {
        audioEnabled: false,
        musicVolume: 1,
        soundEffectsVolume: 0,
        units: "metric",
        theme: "system",
      },
    });
    const vibration = await screen.findByLabelText("Controller vibration");
    const recording = await screen.findByLabelText("Recorded highlights");
    expect(vibration).toHaveRole("switch");
    expect(recording).toHaveRole("switch");
    // MUI's native switch inputs are transparent; their labels carry the visible choice.
    expect(
      screen.getByText("Controller vibration", { selector: "label" }),
    ).toBeVisible();
    expect(
      screen.getByText("Recorded highlights", { selector: "label" }),
    ).toBeVisible();
    expect(vibration).not.toBeChecked();
    expect(recording).not.toBeChecked();
    const sound = screen.getByRole("switch", { name: "Sound" });
    expect(sound).not.toBeChecked();
    expect(screen.queryByRole("slider", { name: "Effects volume" })).toBeNull();
    expect(
      await screen.findByText(/Steam Game Recording is unavailable right now/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/does not start video recording/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByText("Controller vibration", { selector: "label" }),
    );
    fireEvent.click(
      screen.getByText("Recorded highlights", { selector: "label" }),
    );
    expect(vibration).toBeChecked();
    expect(recording).toBeChecked();
    expect(localStorage.getItem("controllerVibrationEnabled")).toBe("true");
    expect(localStorage.getItem("steamTimelineEnabled")).toBe("true");
    expect(sound).toBeInTheDocument();
    expect(sound).not.toBeChecked();
  });
  it("keeps mod management and quitting out of Settings even with a desktop bridge", async () => {
    const state = {
      display: { fullscreen: true, width: 1, height: 1, resolutions: [] },
      steam: { available: false, online: false, cloudEnabled: false },
    };
    window.electrifyDesktop = {
      apiVersion: 1,
      getState: jest.fn(async () => state),
      onStateChanged: jest.fn(() => () => {}),
      mods: jest.fn(async () => ({ entries: [] })),
      quit: jest.fn(),
    } as unknown as DesktopBridge;
    renderSettings();
    await screen.findByRole("switch", { name: "Controller vibration" });
    expect(screen.queryByText("Manage mods")).toBeNull();
    expect(screen.queryByRole("region", { name: "Mods" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Quit" })).toBeNull();
    expect(window.electrifyDesktop.mods).not.toHaveBeenCalled();
    expect(screen.getByText("26sept26-1507")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "26sept26-1507" })).toBeNull();
  });

  it("changes appearance and units with direct choices", () => {
    const onThemeChange = jest.fn();
    const onUnitsChange = jest.fn();
    renderSettings({ onThemeChange, onUnitsChange });

    const appearance = screen.getByLabelText("Appearance");
    const units = screen.getByLabelText("Units");
    expect(appearance).toHaveRole("group");
    expect(units).toHaveRole("group");
    fireEvent.click(within(appearance).getByRole("button", { name: "Dark" }));
    fireEvent.click(within(units).getByRole("button", { name: "Imperial" }));

    expect(onThemeChange).toHaveBeenCalledWith("dark");
    expect(onUnitsChange).toHaveBeenCalledWith("imperial");
  });

  it("changes graphics quality and clock type with side-by-side choices", () => {
    const onHighQualityGraphicsChange = jest.fn();
    const onClockTypeChange = jest.fn();
    renderSettings({ onHighQualityGraphicsChange, onClockTypeChange });

    const graphics = screen.getByRole("group", { name: "Graphics quality" });
    const clock = screen.getByRole("group", { name: "Clock type" });
    expect(
      screen.queryByText("More detailed 3D maps and weather. Best on desktop."),
    ).toBeNull();
    expect(
      within(graphics).getByRole("button", { name: "Low" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(clock).getByRole("button", { name: "Analog" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(graphics).getByRole("button", { name: "High" }));
    fireEvent.click(within(clock).getByRole("button", { name: "Digital" }));
    expect(onHighQualityGraphicsChange).toHaveBeenCalledWith(true);
    expect(onClockTypeChange).toHaveBeenCalledWith("digital");
  });

  it("shows a saved high graphics choice and can return to Low", () => {
    const onHighQualityGraphicsChange = jest.fn();
    renderSettings({
      onHighQualityGraphicsChange,
      settings: {
        musicVolume: 1,
        soundEffectsVolume: 1,
        units: "metric",
        theme: "system",
        highQualityGraphics: true,
      },
    });
    const graphics = screen.getByRole("group", { name: "Graphics quality" });
    expect(
      within(graphics).getByRole("button", { name: "High" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(graphics).getByRole("button", { name: "Low" }));
    expect(onHighQualityGraphicsChange).toHaveBeenCalledWith(false);
  });

  it("offers explicit interface scales from 100% through 200%", async () => {
    const onInterfaceScaleChange = jest.fn();
    renderSettings({ onInterfaceScaleChange });
    const scale = screen.getByRole("combobox", { name: "Interface scale" });
    expect(scale).toHaveValue("1");
    expect(
      within(scale)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["100%", "125%", "150%", "175%", "200%"]);
    await userEvent.selectOptions(scale, "1.5");
    await userEvent.selectOptions(scale, "2");
    expect(onInterfaceScaleChange.mock.calls).toEqual([[1.5], [2]]);
  });

  it("offers independent screen-edge padding in advanced Display settings outside the desktop app", async () => {
    const onScreenEdgePaddingChange = jest.fn();
    const onInterfaceScaleChange = jest.fn();
    renderSettings({
      onScreenEdgePaddingChange,
      onInterfaceScaleChange,
    });
    const region = screen.getByLabelText("Display", { selector: "section" });
    expect(region).toHaveRole("region");
    const display = within(region);
    const advanced = display.getByRole("button", { name: "Advanced display" });
    // The browser suite checks visibility of each choice through the real accordion transition.
    // Here, exercise the callbacks and the settings that must remain independent.
    const padding = display.getByLabelText("Screen-edge padding");
    const scale = display.getByLabelText("Interface scale");
    const appearance = display.getByRole("group", { name: "Appearance" });
    expect(appearance.compareDocumentPosition(scale)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(scale.compareDocumentPosition(advanced)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    act(() => scale.focus());
    await userEvent.tab();
    expect(advanced).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("switch", { name: "Sound" })).toHaveFocus();
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(advanced);
    expect(advanced).toHaveAttribute("aria-expanded", "true");
    expect(padding).toHaveRole("group");
    expect(padding).toHaveAccessibleName("Screen-edge padding");
    const choices = within(padding);
    const defaultPadding = choices.getByText("0%", { selector: "button" });
    expect(defaultPadding).toHaveAccessibleName("0%");
    expect(defaultPadding).toHaveAttribute("aria-pressed", "true");
    for (const value of [2, 4]) {
      const choice = choices.getByText(`${value}%`, { selector: "button" });
      expect(choice).toHaveAccessibleName(`${value}%`);
      fireEvent.click(choice);
    }
    expect(onScreenEdgePaddingChange.mock.calls).toEqual([[2], [4]]);
    expect(onInterfaceScaleChange).not.toHaveBeenCalled();
    expect(scale).toHaveRole("combobox");
    expect(scale).toHaveAccessibleName("Interface scale");
    expect(scale).toHaveValue("1");
    expect(display.queryByLabelText("Workspace")).not.toBeInTheDocument();
  });

  it("displays an exact stored intermediate scale", () => {
    renderSettings({
      settings: {
        theme: "system",
        units: "metric",
        musicVolume: 1,
        soundEffectsVolume: 1,
        interfaceScale: 1.96875,
      },
    });
    const scale = screen.getByRole("combobox", { name: "Interface scale" });
    expect(scale).toHaveValue("1.96875");
    expect(
      within(scale).getByRole("option", { name: "196.875%" }),
    ).toBeInTheDocument();
  });

  it("keeps keyboard shortcuts available while a controller is active outside local co-op", () => {
    renderSettings();
    expect(
      screen.getByRole("heading", { name: "Keyboard shortcuts" }),
    ).toBeInTheDocument();
    act(() => updateInputPresentation({ active: true, connected: true }));
    expect(
      screen.getByRole("heading", { name: "Keyboard shortcuts" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Interface scale" }),
    ).toBeVisible();
    act(() => updateInputPresentation({ active: false }));
  });

  it("hides keyboard shortcut help for a local co-op controller", () => {
    window.electrifyCouch = {
      role: "seat",
      seatId: "local-p1",
      getGeneration: () => 1,
      ready: async () => {},
      onMessage: () => () => {},
      post: () => {},
    };
    try {
      renderSettings();
      act(() => updateInputPresentation({ active: true, connected: true }));
      expect(
        screen.queryByRole("heading", { name: "Keyboard shortcuts" }),
      ).not.toBeInTheDocument();
    } finally {
      delete window.electrifyCouch;
      act(() => updateInputPresentation({ active: false }));
    }
  });

  it("controls independent volumes while sound is enabled and hides them otherwise", () => {
    const onMusicVolumeChange = jest.fn();
    const onSoundEffectsVolumeChange = jest.fn();
    const view = renderSettings({
      settings: {
        audioEnabled: true,
        musicVolume: 0.7,
        soundEffectsVolume: 0.4,
        units: "metric",
        theme: "system",
      },
      onMusicVolumeChange,
      onSoundEffectsVolumeChange,
    });

    expect(screen.getByRole("slider", { name: /music volume/i })).toBeVisible();
    expect(
      screen.getByRole("slider", { name: /effects volume/i }),
    ).toBeVisible();
    fireEvent.change(screen.getByRole("slider", { name: /music volume/i }), {
      target: { value: 35 },
    });
    fireEvent.change(screen.getByRole("slider", { name: /effects volume/i }), {
      target: { value: 80 },
    });
    expect(onMusicVolumeChange).toHaveBeenCalledWith(0.35);
    expect(onSoundEffectsVolumeChange).toHaveBeenCalledWith(0.8);
    view.unmount();
    renderSettings();

    expect(screen.queryByRole("slider", { name: /music volume/i })).toBeNull();
    expect(
      screen.queryByRole("slider", { name: /effects volume/i }),
    ).toBeNull();
  });

  it("names the player and offers a rename once they're logged in", async () => {
    const onChangeName = jest.fn();
    renderSettings({ loggedIn: true, displayName: "Ada", onChangeName });

    expect(screen.getByText("Ada")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Edit name"));
    expect(onChangeName).toHaveBeenCalled();
  });

  // Logged in with no name is the state a player lands in by dismissing the first-login dialog,
  // and it is the one that leaves their scores showing as Anonymous
  it("prompts for a name when a logged-in player hasn't picked one", () => {
    renderSettings({ loggedIn: true });
    expect(
      screen.getByText(/Choose a public name for your scores/),
    ).toBeInTheDocument();
    expect(screen.getByText("Choose a name")).toBeInTheDocument();
  });

  it("uses the version button for a confirmed cache reset", async () => {
    const user = userEvent.setup();
    renderSettings();

    // Scope the version lookup to the footer, then inspect only this button's accessibility.
    const footer = within(screen.getByRole("contentinfo"));
    const button = footer.getByText("26sept26-1507", { selector: "button" });
    expect(button).toHaveRole("button");
    expect(button).toHaveAccessibleName("26sept26-1507");
    expect(button).toBeVisible();
    expect(screen.getByText("26sept26-1507")).toBe(button);
    expect(
      screen.queryByText("Clear cache", { selector: "button" }),
    ).toBeNull();
    await user.click(button);

    expect(mockedClearAppCache).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Clear cache and reload?",
    });
    expect(
      within(dialog).getByText(/Saved games are kept/),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "Clear and reload" }),
    );

    expect(mockedClearAppCache).toHaveBeenCalledTimes(1);
  });

  it("does not clear the cache when the confirmation is cancelled", async () => {
    renderSettings();
    const footer = within(screen.getByRole("contentinfo"));
    fireEvent.click(footer.getByRole("button", { name: "26sept26-1507" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Clear cache and reload?",
    });
    // Resolve the control before starting the exit deadline: role queries inspect styles.
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const closed = waitForElementToBeRemoved(dialog);
    fireEvent.click(cancel);
    await closed;

    expect(mockedClearAppCache).not.toHaveBeenCalled();
  });

  it("blocks clearing the cache while offline", async () => {
    const online = jest.spyOn(window.navigator, "onLine", "get");
    online.mockReturnValue(false);
    try {
      renderSettings();
      await userEvent.click(
        screen.getByRole("button", { name: "26sept26-1507" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Clear cache and reload?",
      });
      expect(
        within(dialog).getByText(/Reconnect before clearing the cache/),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "Clear and reload" }),
      ).toBeDisabled();
    } finally {
      online.mockRestore();
    }
  });

  it("opens credits and restores the Settings footer after closing", async () => {
    const user = userEvent.setup();
    renderSettings();
    const button = screen.getByText("Credits and licenses", {
      selector: "button",
    });
    expect(button).toHaveRole("button");
    expect(button).toHaveAccessibleName("Credits and licenses");
    expect(button).toBeVisible();
    await user.click(button);
    const dialog = await screen.findByRole("dialog", {
      name: "Credits and licenses",
    });
    expect(within(dialog).getByText("Todd Medema")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("returns focus to the control that opened Settings", () => {
    jest.useFakeTimers();
    const trigger = document.createElement("button");
    trigger.dataset.settingsTrigger = "";
    attach(trigger);
    const onBack = jest.fn();
    renderSettings({ onBack });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    act(() => jest.advanceTimersByTime(350));

    expect(onBack).toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });

  it("blurs the exiting input before calling back so rapid arrows cannot change it", () => {
    const onBack = jest.fn(() => {
      expect(effects).not.toHaveFocus();
      expect(document.body).toHaveFocus();
    });
    renderSettings({
      settings: {
        audioEnabled: true,
        musicVolume: 1,
        soundEffectsVolume: 0,
        units: "metric",
        theme: "system",
      },
      onBack,
    });
    const effects = screen.getByRole("slider", { name: "Effects volume" });
    act(() => effects.focus());
    expect(effects).toHaveFocus();
    fireEvent.keyDown(effects, { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
