/* tslint:disable:object-literal-sort-keys */

// Shared Material-UI theming
// https://material-ui.com/customization/themes

import { blue, green, amber } from "@mui/material/colors";
import { createTheme, Theme } from "@mui/material/styles";
import { focusInitialDialogAction } from "./components/base/dialogFocus";
import DialogFade from "./components/base/DialogFade";
import type { DemandTypeNameType, FuelNameType } from "./Types";

// Also declared by --font-family in app.scss; bundled in public/fonts/plex.
export const INTERFACE_FONT_FAMILY =
  '"IBM Plex Sans", "Segoe UI", Arial, sans-serif';

// Canvas strokes need concrete colors, not DOM variables. Every fuel clears
// 3:1 against the plot; direct labels and dash patterns distinguish series
// when color alone can't. Uranium stays teal, not red's opposite green.
const FUEL_COLORS: Record<FuelNameType, string> = {
  Coal: "#d0d0d0",
  Biomass: "#9ccc65",
  Uranium: "#4dd0e1",
  Oil: "#ffa726",
  "Natural Gas": "#ce93d8",
  Sun: "#ffd54f",
  Wind: "#64b5f6",
  "Offshore Wind": "#2f9ea4",
  "Airborne Wind": "#b39ddb",
  Geothermal: "#f48fb1",
  Hydro: "#66d9b7",
};

export function fuelColors(): Record<FuelNameType, string> {
  return FUEL_COLORS;
}

const DEMAND_TYPE_COLORS: Record<DemandTypeNameType, string> = {
  Residential: "#64b5f6",
  Commercial: "#ce93d8",
  Industrial: "#d7a86e",
  Transportation: "#81c784",
  Mining: "#4db6ac",
  "Data Centers": "#ef9a9a",
};

/** Colors shared by the demand-by-type chart and its DOM legend. */
export function demandTypeColors(): Record<DemandTypeNameType, string> {
  return DEMAND_TYPE_COLORS;
}

/** One fuel's colour, or the storage colour for a facility that burns nothing. */
export function facilityColor(fuel?: FuelNameType): string {
  return (fuel && fuelColors()[fuel]) || chartPalette().storage;
}

export function buildOutputFill(accent: string, compared = false): string {
  // The blue comparison stroke needs more contrast than the usual pale line.
  return withAlpha(accent, compared ? 0.14 : 0.24);
}

// Fuel price lines can overlap. Dashes distinguish them without relying on hue.
// Ordered to match drawing order.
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

// The logo, the call-to-action token and the canvas accent share this blue.
const LOGO_BLUE = "#629be1";
const PLOT_SURFACE = "#111b28";
const TEXT_PRIMARY = "#f1f5fb";
const TEXT_SECONDARY = "#b9c9dd";
const INTERACTIVE_HOVER = "#7eaee9";

const PRODUCTION_COLORS = { variable: "#4db6a6", onDemand: "#d5dee5" };
const GRID_STEEL = "#90a4ae";

const CHART_PALETTE: ChartPaletteType = {
  ...PRODUCTION_COLORS,
  variableFill: withAlpha(PRODUCTION_COLORS.variable, 0.24),
  onDemandFill: withAlpha(PRODUCTION_COLORS.onDemand, 0.25),
  bandAlpha: 0.16,
  powerFlowFill: withAlpha(GRID_STEEL, 0.08),
  powerFlowPattern: withAlpha(GRID_STEEL, 0.8),
  storage: blue[300],
  storageFill: withAlpha(blue[300], 0.14),
  intertie: GRID_STEEL,
  demand: "#dce6f0",
  supply: "#6ab8f7",
  historicFill: withAlpha("#6ab8f7", 0.16),
  blackout: "#ff6b6b",
  temperature: "#ff8a80",
  wind: FUEL_COLORS.Wind,
  offshoreWind: FUEL_COLORS["Offshore Wind"],
  precipitation: blue[300],
  snowpack: "#ce93d8",
  reservoir: FUEL_COLORS.Hydro,
  cursor: "#a1b5cc",
  muted: "#7890a8",
  axis: "#637b94",
  tickLabel: TEXT_SECONDARY,
  // Grid guides are intentionally quieter than axis marks and data.
  grid: "#3b4e63",
  tick: "#748ca4",
  legendText: TEXT_PRIMARY,
  interactive: LOGO_BLUE,
  background: PLOT_SURFACE,
};

export function chartPalette(): ChartPaletteType {
  return CHART_PALETTE;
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

let appTheme: Theme | undefined;

/** MUI needs concrete colors for alpha and ripples. DOM styles use app tokens. */
export function createAppTheme(): Theme {
  if (appTheme) return appTheme;
  const built = createTheme({
    spacing: (factor: number) => `${factor * 0.5}rem`,
    palette: {
      mode: "dark",
      primary: {
        light: "#bbd3f2",
        main: LOGO_BLUE,
        dark: INTERACTIVE_HOVER,
        contrastText: "#0a0a0a",
      },
      secondary: amber,
      success: { main: green[400] },
      error: { main: "#ff9590" },
      background: { default: PLOT_SURFACE, paper: "#182433" },
      text: { primary: TEXT_PRIMARY, secondary: TEXT_SECONDARY },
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
              backgroundColor: "var(--interactive-blue)",
              color: "var(--interactive-contrast)",
              "&:hover": { backgroundColor: INTERACTIVE_HOVER },
            },
            // Equal to MUI's default (primary.main), restated on purpose: these selectors outrank
            // the plain `color` that stylesheets and sx put on a button, so every text and
            // outlined button reads as the interactive blue wherever it sits.
            "&.MuiButton-text.MuiButton-colorPrimary:not(.Mui-disabled), &.MuiButton-outlined.MuiButton-colorPrimary:not(.Mui-disabled)":
              { color: "var(--interactive-blue)" },
          },
        },
      },
      MuiToggleButton: {
        defaultProps: { color: "primary" },
        styleOverrides: {
          root: {
            "&:not(.Mui-disabled)": {
              color: "var(--interactive-blue)",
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
              color: "var(--interactive-blue)",
            },
          },
          standard: { paddingLeft: "0.5rem" },
          icon: {
            "&:not(.Mui-disabled)": {
              color: "var(--interactive-blue)",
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
              color: "var(--font-color-primary)",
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
          option: { color: "var(--font-color-primary)" },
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
            color: "var(--interactive-blue)",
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
            "&:not(:hover):not(.Mui-focused):not(.Mui-disabled):not(.Mui-error) .MuiOutlinedInput-notchedOutline":
              { borderColor: "var(--border-strong)" },
            "&:hover:not(.Mui-disabled):not(.Mui-error) .MuiOutlinedInput-notchedOutline":
              { borderColor: "var(--interactive-blue)" },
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
            backgroundColor: "var(--dialog-paper)",
            color: "var(--font-color-primary)",
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            border: "1px solid var(--border-tile)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.24)",
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: "none",
            fontWeight: 600,
            "&:not(.Mui-disabled)": {
              color: "var(--interactive-blue)",
              opacity: 1,
            },
          },
        },
      },
    },
  });
  appTheme = built;
  return built;
}
