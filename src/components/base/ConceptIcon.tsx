import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import AppIcon, { type AppIconWeight } from "./AppIcon";
import { BankIcon } from "@phosphor-icons/react/dist/csr/Bank";
import { CurrencyDollarIcon } from "@phosphor-icons/react/dist/csr/CurrencyDollar";
import { BatteryChargingVerticalIcon } from "@phosphor-icons/react/dist/csr/BatteryChargingVertical";
import { LightningIcon } from "@phosphor-icons/react/dist/csr/Lightning";
import { WrenchIcon } from "@phosphor-icons/react/dist/csr/Wrench";
import { CalendarBlankIcon } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { HammerIcon } from "@phosphor-icons/react/dist/csr/Hammer";
import { TrophyIcon } from "@phosphor-icons/react/dist/csr/Trophy";
import { FactoryIcon } from "@phosphor-icons/react/dist/csr/Factory";
import { LightningSlashIcon } from "@phosphor-icons/react/dist/csr/LightningSlash";
import { HourglassSimpleIcon } from "@phosphor-icons/react/dist/csr/HourglassSimple";
import { GasPumpIcon } from "@phosphor-icons/react/dist/csr/GasPump";
import { PauseCircleIcon } from "@phosphor-icons/react/dist/csr/PauseCircle";
import { UsersIcon } from "@phosphor-icons/react/dist/csr/Users";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { TagIcon } from "@phosphor-icons/react/dist/csr/Tag";
import { ShoppingCartIcon } from "@phosphor-icons/react/dist/csr/ShoppingCart";
import { ArrowsDownUpIcon } from "@phosphor-icons/react/dist/csr/ArrowsDownUp";
import { CloudLightningIcon } from "@phosphor-icons/react/dist/csr/CloudLightning";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { SunIcon } from "@phosphor-icons/react/dist/csr/Sun";
import * as React from "react";
import { ConceptNameType } from "../../Types";

export type { ConceptNameType } from "../../Types";

// The game's symbol vocabulary: one glyph per concept, everywhere a concept appears.
// Consistency is what lets the symbols teach themselves - a player who met "blackout"
// in Mission 1 recognizes it in an event row or a dialog without reading anything.
export const CONCEPT_NAMES: ConceptNameType[] = [
  "money",
  "supply",
  "demand",
  "blackout",
  "customers",
  "generator",
  "storage",
  "build",
  "buy",
  "reorder",
  "pause",
  "play",
  "time",
  "construction",
  "finances",
  "forecast",
  "rate",
  "fuel",
  "weather",
  "severeWeather",
  "danger",
  "goal",
];

// The one place each concept gets its spoken/read name - and the seed of a future
// localization catalog, since screen readers are the only consumer of these words
export const CONCEPT_LABELS: Record<ConceptNameType, string> = {
  money: "Money",
  supply: "Supply",
  demand: "Demand",
  blackout: "Blackout",
  customers: "Customers",
  generator: "Generator",
  storage: "Storage",
  build: "Build",
  buy: "Buy",
  reorder: "Re-order",
  pause: "Pause",
  play: "Play",
  time: "Time",
  construction: "Under construction",
  finances: "Finances",
  forecast: "Forecast",
  rate: "Electricity rate",
  fuel: "Fuel",
  weather: "Weather",
  severeWeather: "Severe weather",
  danger: "Danger",
  goal: "Goal",
};

// Storage renders the battery illustration the fleet list already uses, so it's absent here
const CONCEPT_ICONS: Record<Exclude<ConceptNameType, "storage">, Icon> = {
  money: CurrencyDollarIcon,
  supply: LightningIcon,
  demand: LightningIcon,
  blackout: LightningSlashIcon,
  customers: UsersIcon,
  generator: FactoryIcon,
  build: WrenchIcon,
  buy: ShoppingCartIcon,
  reorder: ArrowsDownUpIcon,
  pause: PauseCircleIcon,
  play: PlayIcon,
  time: HourglassSimpleIcon,
  construction: HammerIcon,
  finances: BankIcon,
  forecast: CalendarBlankIcon,
  rate: TagIcon,
  fuel: GasPumpIcon,
  weather: SunIcon,
  severeWeather: CloudLightningIcon,
  danger: WarningIcon,
  goal: TrophyIcon,
};

// Colour reinforces the meanings the app already assigns: green supply, red blackout
const CONCEPT_COLORS: Partial<
  Record<ConceptNameType, "success" | "error" | "warning">
> = {
  supply: "success",
  blackout: "error",
  danger: "warning",
  severeWeather: "warning",
};

const IMG_SIZES = { small: 20, medium: 24, large: 35 };

export interface ConceptIconProps {
  concept: ConceptNameType;
  weight?: AppIconWeight;
  fontSize?: "small" | "medium" | "large";
  style?: React.CSSProperties;
  className?: string;
  // Overrides the concept's own tone, e.g. "inherit" where a status badge supplies the colour
  color?: "inherit" | "success" | "error" | "warning";
  // Drops the concept's name when visible text beside it already says it. SVG glyphs are
  // hidden from assistive technology, so this mainly empties the storage image's alt text.
  decorative?: boolean;
  // Draws storage as a one-colour glyph instead of the battery illustration, for spots too small
  // or too quiet for full colour such as stat labels
  monochrome?: boolean;
}

export default function ConceptIcon({
  concept,
  weight = concept === "supply" ? "fill" : undefined,
  fontSize = "medium",
  style,
  className,
  color,
  decorative = false,
  monochrome = false,
}: ConceptIconProps): React.JSX.Element {
  const label = CONCEPT_LABELS[concept];
  const classes = className ? `conceptIcon ${className}` : "conceptIcon";
  const a11y = decorative
    ? { "aria-hidden": true as const }
    : { "aria-label": label };
  if (concept === "storage" && !monochrome) {
    const px = IMG_SIZES[fontSize];
    return (
      <img
        src="/images/battery.svg"
        alt={decorative ? "" : label}
        {...a11y}
        data-concept={concept}
        className={classes}
        style={{ width: px, height: px, ...style }}
      />
    );
  }
  const glyph =
    concept === "storage"
      ? BatteryChargingVerticalIcon
      : CONCEPT_ICONS[concept];
  return (
    <AppIcon
      glyph={glyph}
      weight={weight}
      className={classes}
      {...a11y}
      data-concept={concept}
      fontSize={fontSize}
      color={color ?? CONCEPT_COLORS[concept]}
      style={style}
    />
  );
}
