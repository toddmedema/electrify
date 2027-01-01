import type { TerritorialState } from "../helpers/MultiplayerTerritory";
import type {
  CompanyOutcomeType,
  DifficultyType,
  FrontierTerritoryId,
  GameType,
  LocationType,
  ScenarioType,
  SpeedType,
} from "../Types";

export interface Seat {
  id: string;
  name: string;
  utilityColor?: import("../data/UtilityLogos").UtilityColor;
  utilityLogo?: import("../data/UtilityLogos").UtilityLogoId;
}
/** What the host chose: an authored scenario or a custom game, at one difficulty for all. */
export interface MatchSpec {
  scenarioId: number;
  difficulty: DifficultyType;
  customScenario?: ScenarioType;
  buildStartingGrid?: boolean;
  /** The map rules for this match's fixed opening layout. */
  territorialVersion?: TerritorialState["version"];
  /** The host's chosen anchor, followed by the other cities in company order. */
  regionalLocations?: readonly LocationType[];
}
export interface BorderConnection {
  a: FrontierTerritoryId;
  b: FrontierTerritoryId;
}
export type IntertieOrder = {
  corridorId: string;
  financed: boolean;
};

export interface Edge {
  season?: import("./Seasonal").Season;
  disabled?: boolean;
  annualOperatingCost: number;
  id: string;
  a: string;
  b: string;
  capacityW: number;
  ratingW: number;
  /** Positive from a to b. */
  flowW: number;
  crossing?: BorderConnection;
}
export type Command =
  | { kind: "pause" }
  | { kind: "ready" }
  | { kind: "unready" }
  | { kind: "speed"; speed: SpeedType }
  | { kind: "activity"; reason: string | null }
  | { kind: "action"; name: string; payload: unknown }
  | { kind: "rate"; value: number };
export interface CommandEnvelope {
  matchId: string;
  epoch: string;
  sequence: number;
  command: Command;
}
export interface World {
  commitments?: (
    import("../helpers/Commitment").SavedCommitmentMetadata[] | null
  )[];
  schema: 3;
  /** Solo-save structural version used by every grid in this atomic checkpoint. */
  gameSchema: number;
  rules: string;
  spec: MatchSpec;
  /** Companies whose run has ended, by seat. A failed company retires; the rest play on. */
  outcomes: Record<string, CompanyOutcomeType>;
  matchId: string;
  epoch: string;
  revision: number;
  seats: Seat[];
  grids: GameType[];
  edges: Edge[];
  selectedSpeeds: Record<string, SpeedType>;
  activities: Record<string, string>;
  speed: SpeedType;
  readyRequired: boolean;
  paused: boolean;
  reason: string;
  ready: string[];
  /** Host wall-clock deadline for the current opening readiness window. */
  startingGridDeadline?: number;
  sequences: Record<string, number>;
  receipts: Record<string, { sequence: number; error?: string }>;
  pricePerMWh: number;
}
export interface GridView {
  seat: Seat;
  selectedSpeed: SpeedType;
  pauseReason?: string;
  /** This company's run has ended, so it no longer holds the shared clock. */
  retired?: boolean;
}
export interface RoomView {
  game?: GameType;
  speed: SpeedType;
  readyRequired: boolean;
  disconnected: string[];
  lastSequence: number;
  matchId: string;
  epoch: string;
  revision: number;
  reason: string;
  ready: string[];
  grids: GridView[];
  receipt?: { sequence: number; error?: string };
}
