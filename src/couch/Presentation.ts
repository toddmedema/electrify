import type { SettingsType } from "../Types";

/** Project shared preferences onto a company without giving it independent display/audio ownership. */
export function seatPresentation(settings: SettingsType) {
  return {
    highQualityGraphics: settings.highQualityGraphics,
    interfaceScale: settings.interfaceScale,
    displayCurrency: settings.displayCurrency,
    units: settings.units,
    screenEdgePadding: 0,
    audioEnabled: false,
  } as const;
}
