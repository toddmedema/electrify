/* tslint:disable:object-literal-sort-keys */

// Shared Material-UI theming
// https://material-ui.com/customization/themes

import { blue, green, grey, red, amber } from "@mui/material/colors";
import { createTheme, Theme } from "@mui/material/styles";
import { focusInitialDialogAction } from "./components/base/dialogFocus";
import DialogFade from "./components/base/DialogFade";
import {
  DemandTypeNameType,
  FuelNameType,
  ThemeChoiceType,
  ThemeModeType,
} from "./Types";

// Also declared by --font-family in app.scss; bundled in public/fonts/inter.
export const INTERFACE_FONT_FAMILY = 'Inter, "Segoe UI", Arial, sans-serif';

/**
 * The game's two palettes.
 *
 * The charts draw to a canvas rather than to the DOM, so the custom properties app.scss switches
 * on are no use to them: every colour they paint with has to be looked up in JavaScript, at the
 * moment the plot is built. That is what this module is - the same light/dark split app.scss
 * makes, in the form uPlot can read.
 *
 * Dark is not light inverted. A series tuned to clear 3:1 against a white plot area is often
 * invisible against a near-black one - Coal at #1a1a1a most of all - so each one moves up its own
 * ramp far enough to clear the same bar against the dark plot surface, keeping the luminance
 * spread that lets four lines on one chart be told apart.
 */

// Nine series can never all clear WCAG's 3:1 non-text contrast against each other - the
// luminance ladder runs out at about four - so these are tuned for two things that are achievable:
// every fuel clears 3:1 against the plot area, and the pairs that share a line chart
// (the four priced fuels) are spread as far apart in luminance as that constraint allows.
// Where color still can't carry it alone, the charts add a second channel: stacked bands with
// direct labels in Supply by Fuel, dash patterns and end-of-line labels in Fuel Prices.
// Uranium is teal rather than green so that no series pairs red with green.
const FUEL_COLORS: Record<ThemeModeType, Record<FuelNameType, string>> = {
  light: {
    Coal: "#1a1a1a", // 17.4:1 on white
    Biomass: "#356b20",
    Uranium: "#0f5b63", // 7.8:1
    Oil: "#ac4e13", // 5.5:1
    "Natural Gas": "#bb79e6", // 3.0:1
    Sun: "#a87817", // 3.9:1
    Wind: "#193f79", // 10.4:1
    "Offshore Wind": "#0097a7", // 3.5:1 on white, 3.0:1 against Wind
    "Airborne Wind": "#6a1b9a",
    Geothermal: "#531834", // 13.6:1
    Hydro: "#006b54",
  },
  dark: {
    Coal: "#d0d0d0", // 11.8:1 on #0f161f - the darkest fuel has to become the lightest
    Biomass: "#9ccc65",
    Uranium: "#4dd0e1", // 9.9:1
    Oil: "#ffa726", // 10.6:1
    "Natural Gas": "#ce93d8", // 7.7:1
    Sun: "#ffd54f", // 13.6:1
    Wind: "#64b5f6", // 8.0:1
    "Offshore Wind": "#006e75", // 3.0:1 on #0f161f, 2.7:1 against Wind
    "Airborne Wind": "#b39ddb",
    Geothermal: "#f48fb1", // 8.7:1
    Hydro: "#66d9b7",
  },
};

/** The fuel colours for the palette in use. */
export function fuelColors(): Record<FuelNameType, string> {
  return FUEL_COLORS[currentMode];
}

const DEMAND_TYPE_COLORS: Record<
  ThemeModeType,
  Record<DemandTypeNameType, string>
> = {
  light: {
    Residential: "#1565c0",
    Commercial: "#6a1b9a",
    Industrial: "#8d4b20",
    Transportation: "#2e7d32",
    Mining: "#00695c",
    "Data Centers": "#c62828",
  },
  dark: {
    Residential: "#64b5f6",
    Commercial: "#ce93d8",
    Industrial: "#d7a86e",
    Transportation: "#81c784",
    Mining: "#4db6ac",
    "Data Centers": "#ef9a9a",
  },
};

/** Colors shared by the demand-by-type chart and its DOM legend. */
export function demandTypeColors(): Record<DemandTypeNameType, string> {
  return DEMAND_TYPE_COLORS[currentMode];
}

/** One fuel's colour, or the storage colour for a facility that burns nothing. */
export function facilityColor(fuel?: FuelNameType): string {
  return (fuel && fuelColors()[fuel]) || chartPalette().storage;
}

// Second encoding channel for the fuel price chart, where the lines overlap and color alone
// can't separate four series. Ordered to match the drawing order of the lines. Unlike colour,
// a dash pattern reads the same on either palette.
export const fuelDashArrays = {
  Coal: undefined, // solid
  Biomass: "12,3",
  "Natural Gas": "6,3",
  Oil: "2,3",
  Uranium: "9,3,2,3",
};

export const waterDashArrays = {
  precipitation: undefined,
  snowpack: "6,3",
  reservoir: "12,3,2,3",
};

interface ChartPaletteType {
  /** The two operating groups used by the compact Facilities chart. */
  variable: string;
  onDemand: string;
  variableFill: string;
  onDemandFill: string;
  /** The wash behind a shortfall or warning band. */
  bandAlpha: number;
  powerFlowFill: string;
  powerFlowPattern: string;
  /** Facilities that burn or catch nothing, which borrow the battery UI's blue */
  storage: string;
  storageFill: string;
  /**
   * Interties, which are not a fuel and must not be mistaken for one in the fleet list. Grid
   * steel rather than another saturated hue: it sits beside every fuel colour without reading
   * as a twelfth generation source.
   */
  intertie: string;
  demand: string;
  supply: string;
  /** The wash under the supply line marking history vs. forecast on the Facilities chart */
  historicFill: string;
  blackout: string;
  temperature: string;
  wind: string;
  offshoreWind: string;
  precipitation: string;
  snowpack: string;
  reservoir: string;
  /** Hover crosshair, lighter than the data it crosses */
  cursor: string;
  /** A trend line on offer rather than being read: the unselected metric tiles */
  muted: string;
  /** Baselines around the plot. Kept quieter than titles and data. */
  axis: string;
  tickLabel: string;
  grid: string;
  tick: string;
  legendText: string;
  /** What the interactive blue is on this palette, for the bits of chrome that aren't MUI's */
  interactive: string;
  /** The plot surface, for decorations that have to read as a gap rather than a line */
  background: string;
}

/**
 * The logo's blue, which the interactive colour matches on each palette: public/images/logo.svg
 * and logo-home.svg on light, their -dark.svg twins on dark. Dark keeps the hue but not the
 * chroma - full-strength #0084f8 glows against near-black - and lifts lightness to hold
 * contrast: oklch(0.68 0.12 254), 6.6:1 on --bg-primary. Kept in step with
 * --interactive-blue in app.scss.
 */
const LOGO_BLUE: { [mode in ThemeModeType]: string } = {
  light: "#0084f8",
  dark: "#629be1",
};

// Wind's teal and nuclear's slate, softened for large chart fields rather than icon fills.
// The two groups differ in value as well as hue so they stay apart without colour vision:
// dispatchable is always the heavier tone against the plot (darker on light, brighter on dark),
// in its line and in its fill. Lines 2.2:1 (light) and 1.8:1 (dark) apart; fills 1.3:1 and 1.5:1, kept
// light enough that the demand line and blackout shading still stand out over dispatchable.
const PRODUCTION_COLORS = {
  light: { variable: "#00897b", onDemand: "#37474f" },
  dark: { variable: "#4db6a6", onDemand: "#d5dee5" },
};
const GRID_STEEL = { light: "#455a64", dark: "#90a4ae" };

const CHART_PALETTES: { [mode in ThemeModeType]: ChartPaletteType } = {
  light: {
    ...PRODUCTION_COLORS.light,
    variableFill: withAlpha(PRODUCTION_COLORS.light.variable, 0.24),
    onDemandFill: withAlpha(PRODUCTION_COLORS.light.onDemand, 0.2),
    bandAlpha: 0.1,
    powerFlowFill: withAlpha(GRID_STEEL.light, 0.08),
    powerFlowPattern: withAlpha(GRID_STEEL.light, 0.8),
    storage: blue[800],
    storageFill: withAlpha(blue[800], 0.1),
    intertie: GRID_STEEL.light, // blueGrey800, 7.24:1 on white and clear of every fuel hue
    demand: grey[900],
    supply: blue[600],
    historicFill: blue[50],
    blackout: red[800], // darker than red[500] so the translucent band reads on white
    temperature: red[500],
    // The weather chart draws wind in the same blue the wind generators are drawn in
    wind: FUEL_COLORS.light.Wind,
    offshoreWind: FUEL_COLORS.light["Offshore Wind"],
    precipitation: blue[700],
    snowpack: "#6d4c9a",
    reservoir: FUEL_COLORS.light.Hydro,
    cursor: grey[600],
    muted: grey[600],
    axis: "black",
    tickLabel: "rgba(0, 0, 0, 0.54)",
    grid: "#ECEFF1", // VictoryTheme.material's, which these charts inherited
    tick: "#90A4AE",
    legendText: "#252525",
    // The logo's blue, on purpose: 3.7:1 on white, short of the 4.5:1 small text would want.
    interactive: LOGO_BLUE.light,
    background: "#ffffff",
  },
  dark: {
    ...PRODUCTION_COLORS.dark,
    variableFill: withAlpha(PRODUCTION_COLORS.dark.variable, 0.24),
    onDemandFill: withAlpha(PRODUCTION_COLORS.dark.onDemand, 0.25),
    bandAlpha: 0.16,
    powerFlowFill: withAlpha(GRID_STEEL.dark, 0.08),
    powerFlowPattern: withAlpha(GRID_STEEL.dark, 0.8),
    storage: blue[300],
    storageFill: withAlpha(blue[300], 0.14),
    intertie: GRID_STEEL.dark, // blueGrey300, 7.37:1 on --bg-primary #0b1016 (7.02:1 on the #0f161f chart surface)
    // Near-white demand used to glare against the plot and visually overpower supply. This
    // cooler off-white still clears 13:1 while behaving like a peer rather than a highlight.
    demand: "#dce6f0",
    supply: "#6ab8f7",
    // Blue50 solid, as light uses, reads as a near-white glare on a near-black plot; a faint
    // tint of the supply line itself keeps the wash subtle enough for both lines to read over it,
    // while staying visible in a bright room
    historicFill: withAlpha("#6ab8f7", 0.16),
    blackout: "#ff6b6b",
    temperature: "#ff8a80",
    wind: FUEL_COLORS.dark.Wind,
    offshoreWind: FUEL_COLORS.dark["Offshore Wind"],
    precipitation: blue[300],
    snowpack: "#ce93d8",
    reservoir: FUEL_COLORS.dark.Hydro,
    cursor: "#7f91a6",
    muted: "#718094",
    axis: "#526173",
    tickLabel: "#9aa9ba",
    // Solid, low-contrast rules give the eye a scale without putting graph paper behind the data.
    grid: "rgba(148, 163, 184, 0.13)",
    tick: "rgba(148, 163, 184, 0.34)",
    legendText: "#dce6f0",
    interactive: LOGO_BLUE.dark,
    background: "#0b1016", // --bg-primary: charts sit flush on the page
  },
};

/** Every colour the charts paint with, for the palette in use. */
export function chartPalette(): ChartPaletteType {
  return CHART_PALETTES[currentMode];
}

// Tints a palette hex for use as a backdrop behind list text, where the full-strength color
// would swamp the label sitting on top of it.
export function withAlpha(hex: string, alpha: number): string {
  const int = parseInt(hex.replace("#", ""), 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// What contained primary buttons darken to on hover in light mode. MUI passes this straight into
// a CSS custom property, so it has to be a real CSS color: an invalid one drops the background to
// transparent and leaves the light contrastText label sitting unreadable on the page behind it.
// blue800 also clears 4.5:1 against that label, so hovering is the more legible of the two states.
export const primaryDarkColor = blue[800];
export const disabledColor = grey[100];

/**
 * Which palette everything above is answering for.
 *
 * A module-level value rather than a React context because the things that read it are canvas
 * painters and plugin callbacks reached from inside uPlot, none of which are components. The
 * subscription below is what gets them repainted: a plot's options are built once and then fed
 * with data, so a chart has to be told to rebuild when the palette changes under it.
 */
let currentMode: ThemeModeType = "light";
let themeVersion = 0;
const THEME_EVENT = "electrify-theme";

export function setThemeMode(mode: ThemeModeType) {
  if (mode === currentMode) {
    return;
  }
  currentMode = mode;
  themeVersion++;
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Bumped on every palette change, for the charts to rebuild against. */
export function getThemeVersion(): number {
  return themeVersion;
}

export function subscribeThemeMode(onChange: () => void): () => void {
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

/**
 * The MUI theme for a palette. Cached per mode: MUI rebuilds every component's styles whenever
 * it is handed a theme object it hasn't seen, which is not something a re-render should cost.
 */
const muiThemes: { [mode in ThemeModeType]?: Theme } = {};

export function createAppTheme(mode: ThemeModeType): Theme {
  const cached = muiThemes[mode];
  if (cached) {
    return cached;
  }
  const palette = CHART_PALETTES[mode];
  // Where a filled primary control goes on hover: darker than the logo blue on light, lighter
  // than it on dark, so the response is a change in value on either palette.
  const interactiveHover = mode === "dark" ? "#7eaee9" : primaryDarkColor;
  const built = createTheme({
    // MUI spacing and control geometry follow the same root rem as text and chart labels.
    spacing: (factor: number) => `${factor * 0.5}rem`,
    palette: {
      mode,
      primary: {
        // Dark's variants step along the same desaturated hue as main rather than jumping to
        // MUI's saturated blue ramp: hover lightens to oklch(0.74 0.1 254), 8.6:1 under the label
        light: mode === "dark" ? "#bbd3f2" : disabledColor,
        main: palette.interactive,
        dark: interactiveHover,
        // Dark's primary is a pale blue, so the label on a filled button is the page behind it.
        // Light's is the logo blue, under which white manages 3.7:1 and grey100 only 3.4:1.
        contrastText: mode === "dark" ? "#0a0a0a" : "#ffffff",
      },
      secondary: amber,
      success: { main: mode === "dark" ? green[400] : green[800] },
      error: { main: mode === "dark" ? red[400] : red[800] },
      // Kept in step with --bg-primary in app.scss, which paints everything MUI doesn't
      background:
        mode === "dark"
          ? { default: "#0b1016", paper: "#111820" }
          : { default: "#ffffff", paper: "#ffffff" },
      text:
        mode === "dark"
          ? { primary: "#e6edf5", secondary: "#9aa9ba" }
          : { primary: "#172334", secondary: "#576574" },
    },
    typography: {
      fontFamily: INTERFACE_FONT_FAMILY,
      fontSize: 14,
      h4: {
        fontSize: "2rem",
        fontWeight: 700,
        lineHeight: 1.2,
        letterSpacing: "-0.025em",
      },
      h5: {
        fontSize: "1.5rem",
        fontWeight: 650,
        lineHeight: 1.25,
        letterSpacing: "-0.02em",
      },
      h6: {
        fontSize: "1.25rem",
        fontWeight: 650,
        lineHeight: 1.3,
        letterSpacing: "-0.02em",
      },
      subtitle1: { fontSize: "1rem", fontWeight: 600, lineHeight: 1.4 },
      subtitle2: { fontSize: "1rem", fontWeight: 600, lineHeight: 1.4 },
      body1: { fontSize: "0.9375rem", lineHeight: 1.45 },
      body2: { fontSize: "0.875rem", lineHeight: 1.45 },
      caption: { fontSize: "0.8125rem", lineHeight: 1.4 },
      overline: {
        fontSize: "0.8125rem",
        fontWeight: 600,
        lineHeight: 1.4,
        textTransform: "none",
        letterSpacing: 0,
      },
    },
    shape: {
      borderRadius: 8,
    },
    components: {
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            minHeight: "2.5rem",
            padding: "0.375rem 1rem",
            "@media (pointer: coarse)": { minHeight: "2.75rem" },
            fontWeight: 600,
            textTransform: "none",
            touchAction: "manipulation",
            // The same shield for a filled button's fill and hover, and for the same reason.
            "&.MuiButton-contained.MuiButton-colorPrimary:not(.Mui-disabled)": {
              backgroundColor: palette.interactive,
              "&:hover": { backgroundColor: interactiveHover },
            },
            // Equal to MUI's default (primary.main), restated on purpose: these selectors outrank
            // the plain `color` that stylesheets and sx put on a button, so every text and
            // outlined button reads as the interactive blue wherever it sits.
            "&.MuiButton-text.MuiButton-colorPrimary:not(.Mui-disabled), &.MuiButton-outlined.MuiButton-colorPrimary:not(.Mui-disabled)":
              { color: palette.interactive },
          },
        },
      },
      MuiToggleButton: {
        defaultProps: { color: "primary" },
        styleOverrides: {
          root: {
            "&:not(.Mui-disabled)": {
              color: palette.interactive,
            },
            // Grouped borders overlap by one pixel; keep the selected edge on top.
            "&.Mui-selected": { zIndex: 1 },
            // Keyboard focus must also clear the neighboring selected segment.
            "&:focus-visible": { zIndex: 2 },
            "&.Mui-selected:not(.Mui-disabled)": {
              color: "var(--font-color-primary)",
              backgroundColor: "var(--bg-selected)",
              borderColor: "var(--border-selected)",
            },
            textTransform: "none",
            fontWeight: 600,
            minHeight: "2.5rem",
            minWidth: "2.5rem",
            padding: "0.6875rem",
            "@media (pointer: coarse)": {
              minHeight: "2.75rem",
              minWidth: "2.75rem",
            },
          },
        },
      },
      MuiIconButton: {
        defaultProps: { color: "primary" },
        styleOverrides: {
          root: {
            minWidth: "2.5rem",
            minHeight: "2.5rem",
            padding: "0.5rem",
            "@media (pointer: coarse)": {
              minWidth: "2.75rem",
              minHeight: "2.75rem",
            },
          },
        },
      },
      MuiSelect: {
        defaultProps: { size: "small" },
        styleOverrides: {
          select: {
            paddingTop: "0.5rem",
            paddingBottom: "0.5rem",
            "&.MuiSelect-select": { paddingRight: "3rem" },
            "&:not(.Mui-disabled)": {
              color: palette.interactive,
            },
          },
          standard: { paddingLeft: "0.5rem" },
          icon: {
            "&:not(.Mui-disabled)": {
              color: palette.interactive,
            },
          },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            minHeight: "2.5rem",
            "@media (pointer: coarse)": { minHeight: "2.75rem" },
            "&:not(.Mui-disabled)": {
              color: mode === "dark" ? "#e6edf5" : "#172334",
            },
          },
        },
      },
      MuiNativeSelect: {
        styleOverrides: {
          select: {
            boxSizing: "border-box",
            minHeight: "2.5rem",
            paddingTop: "0.5rem",
            paddingBottom: "0.5rem",
            "@media (pointer: coarse)": { minHeight: "2.75rem" },
          },
        },
      },
      MuiAutocomplete: {
        styleOverrides: {
          option: { color: mode === "dark" ? "#e6edf5" : "#172334" },
        },
      },
      MuiAccordionSummary: {
        styleOverrides: {
          root: { minHeight: "3rem", "&.Mui-expanded": { minHeight: "4rem" } },
          content: {
            marginBlock: "0.75rem",
            "&.Mui-expanded": { marginBlock: "1.25rem" },
          },
          expandIconWrapper: {
            color: palette.interactive,
            ".Mui-disabled &": { color: "var(--font-color-faded)" },
          },
        },
      },
      MuiAvatar: {
        styleOverrides: { root: { width: "2.5rem", height: "2.5rem" } },
      },
      MuiInputBase: {
        styleOverrides: {
          root: {
            minHeight: "2.5rem",
            "@media (pointer: coarse)": { minHeight: "2.75rem" },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          outlined: {
            transform: "translate(0.875rem, 1rem) scale(1)",
            "&.MuiInputLabel-sizeSmall": {
              transform: "translate(0.875rem, 0.5625rem) scale(1)",
            },
            "&.MuiInputLabel-shrink": {
              transform: "translate(0.875rem, -0.5625rem) scale(0.75)",
            },
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          input: {
            "&.MuiNativeSelect-select, &.MuiSelect-select": {
              boxSizing: "border-box",
              padding: "0.5rem 3rem 0.5rem 0.875rem",
            },
          },
          root: {
            "&:hover:not(.Mui-disabled):not(.Mui-error) .MuiOutlinedInput-notchedOutline":
              { borderColor: palette.interactive },
          },
        },
      },
      MuiCheckbox: {
        styleOverrides: {
          root: {
            "&:not(.Mui-disabled)": { color: "var(--interactive-blue)" },
          },
        },
      },
      MuiRadio: {
        styleOverrides: {
          root: {
            "&:not(.Mui-disabled)": { color: "var(--interactive-blue)" },
          },
        },
      },
      MuiSwitch: {
        styleOverrides: {
          root: {
            width: "3.625rem",
            height: "2.375rem",
            padding: "0.75rem",
            flexShrink: 0,
            "&.MuiSwitch-sizeSmall": {
              width: "2.5rem",
              height: "1.5rem",
              padding: "0.4375rem",
            },
          },
          thumb: { width: "1.25rem", height: "1.25rem" },
          track: { borderRadius: "0.4375rem" },
          switchBase: {
            padding: "0.5625rem",
            "&.Mui-checked": { transform: "translateX(1.25rem)" },
            ".MuiSwitch-sizeSmall &": {
              padding: "0.25rem",
              "&.Mui-checked": { transform: "translateX(1rem)" },
              "& .MuiSwitch-thumb": { width: "1rem", height: "1rem" },
            },
            // Blue means on: an off thumb is neutral.
            "&:not(.Mui-disabled):not(.Mui-checked)": {
              color: "var(--font-color-faded)",
            },
            "&.Mui-checked:not(.Mui-disabled)": {
              color: "var(--interactive-blue)",
            },
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: {
            "&.MuiLinearProgress-colorPrimary": {
              backgroundColor: "var(--border-subtle)",
              "& .MuiLinearProgress-bar": {
                backgroundColor: "var(--font-color-faded)",
              },
            },
          },
        },
      },
      MuiCircularProgress: {
        styleOverrides: {
          root: {
            "&.MuiCircularProgress-colorPrimary": {
              color: "var(--font-color-faded)",
            },
          },
        },
      },
      MuiDialog: {
        defaultProps: {
          slots: { transition: DialogFade },
          // Dialogs that pass their own transition.onEntered replace this and must
          // call focusInitialDialogAction themselves.
          slotProps: {
            transition: {
              onEntered: (node: HTMLElement) => {
                focusInitialDialogAction(node);
              },
            },
          },
        },
        styleOverrides: {
          paper: {
            // --radius-lg in app.scss: dialogs and sheets share the grouped-list corner
            borderRadius: 12,
            "@media (max-width:599px)": {
              margin: 12,
              width: "calc(100% - 24px)",
              maxHeight: "calc(100% - 24px)",
            },
          },
          paperFullScreen: {
            margin: 0,
            width: "100%",
            maxHeight: "100%",
            borderRadius: 0,
          },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          // User-entered preset names and imported names can have no word boundaries.
          root: { padding: 16, overflowWrap: "anywhere" },
        },
      },
      MuiDialogContent: { styleOverrides: { root: { padding: "1rem" } } },
      MuiDialogActions: {
        defaultProps: { disableSpacing: true },
        styleOverrides: {
          root: {
            padding: 16,
            paddingBottom: "max(16px, env(safe-area-inset-bottom))",
            gap: "0.5rem",
            flexWrap: "wrap",
          },
        },
      },
      MuiButtonBase: {
        defaultProps: {
          disableRipple: false,
        },
      },
      // Every tooltip here is a plain label. MUI's default keeps a tooltip open while the pointer
      // is over the label itself, so one opened by an incidental hover (a dialog closing under a
      // resting pointer) sat on top of the control beside it and swallowed its clicks -- the
      // phone Build sheet's close button, under a label from the mission row.
      MuiTooltip: {
        defaultProps: { disableInteractive: true },
        styleOverrides: {
          tooltip: {
            // Leave room for the popper's two 2px margins.
            "&.MuiTooltip-tooltip": {
              maxWidth:
                "min(16rem, calc(100vw - 2 * var(--screen-edge-margin) - 4px))",
            },
          },
        },
      },
      // MUI's dark-mode elevation overlay muddies the deliberately layered charcoal surfaces.
      // Shadows and borders already communicate elevation, so keep paper on its authored colour.
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: "none",
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            border: mode === "dark" ? "1px solid #2b3948" : "1px solid #d5dde6",
            boxShadow:
              mode === "dark"
                ? "0 8px 24px rgba(0,0,0,0.24)"
                : "0 8px 24px rgba(23,35,52,0.1)",
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: "none",
            fontWeight: 600,
            "&:not(.Mui-disabled)": {
              color: palette.interactive,
              opacity: 1,
            },
          },
        },
      },
    },
  });
  muiThemes[mode] = built;
  return built;
}

// In the order the settings screen lists them
export const THEME_CHOICES: ThemeChoiceType[] = ["system", "light", "dark"];

export const THEME_LABELS: { [choice in ThemeChoiceType]: string } = {
  system: "Match my system",
  light: "Light",
  dark: "Dark",
};

/** What the OS is asking for, and false anywhere that can't be asked (jsdom, old browsers). */
export function prefersDarkMode(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/** The palette a choice resolves to right now. */
export function resolveThemeMode(choice: ThemeChoiceType): ThemeModeType {
  if (choice === "system") {
    return prefersDarkMode() ? "dark" : "light";
  }
  return choice;
}
