import type { DifficultyType } from "./Types";
// Compile-time switch: web production builds set REACT_APP_DESKTOP=false, so webpack drops
// desktop branches and the chunks they import. Webpack can only evaluate the env var itself,
// not an imported constant, so call sites test `process.env.REACT_APP_DESKTOP === "true"`
// inline before calling isDesktopApp().
export const DESKTOP_BUILD = process.env.REACT_APP_DESKTOP === "true";

export interface DesktopDisplay {
  fullscreen: boolean;
  width: number;
  height: number;
  resolutions: { width: number; height: number }[];
}
export interface DesktopPowerState {
  phase: "awake" | "suspended" | "resuming";
  generation: number;
}
export interface DesktopState {
  gameFocused?: boolean;
  power?: DesktopPowerState;
  display: DesktopDisplay;
  steam: {
    available: boolean;
    online: boolean;
    steamId?: string;
    displayName?: string;
    cloudEnabled: boolean;
    timelineSupported?: boolean;
    presentation?: {
      bigPicture?: boolean;
      remotePlayTv?: boolean;
      steamDeck?: boolean;
    };
  };
}
export interface DesktopScore {
  steamId: string;
  displayName: string;
  score: number;
  rank: number;
  scenarioId: number;
  difficulty: DifficultyType;
}
export interface DesktopCloudFileReport {
  readable: string[];
  unreadable: string[];
}
export type DesktopCloudState =
  "disabled" | "offline" | "ready" | "partial" | "failed";
export interface DesktopActivity {
  phase: "loading" | "menu" | "playing" | "paused" | "victory" | "ended";
  scenarioId?: number;
  year?: number;
  totalYears?: number;
  timelineEnabled: boolean;
}
export interface DesktopTimelineEvent {
  runId: string;
  eventId: string;
  kind: "construction" | "blackout" | "recovery" | "victory";
  scenarioId: number;
  year: number;
}
export type DesktopInputContext = "Menu" | "Gameplay";
export type DesktopInputAction =
  | "up"
  | "down"
  | "left"
  | "right"
  | "confirm"
  | "back"
  | "menu"
  | "menuAlt"
  | "select"
  | "pause"
  | "speedUp"
  | "speedDown"
  | "panUp"
  | "panDown"
  | "panLeft"
  | "panRight"
  | "previousPane"
  | "nextPane"
  | "build"
  | "previousChart"
  | "nextChart";
export type DesktopInputStick = "leftStick" | "rightStick";
export type DesktopStickPosition = { x: number; y: number };
export interface DesktopInputFrame {
  connected: boolean;
  disconnected?: boolean;
  /** Native action set used to sample this packet. */
  context?: DesktopInputContext;
  confirmHeld?: boolean;
  actions: DesktopInputAction[];
  /** Axes use screen coordinates. An empty sample indicates both sticks are neutral. */
  sticks?: Partial<Record<DesktopInputStick, DesktopStickPosition>>;
  /** False when the controller needs digital navigation even in Build. */
  navigationStickAvailable?: boolean;
  /** A sampled D-pad horizontal hold, including zero on release. */
  dpadHorizontal?: -1 | 0 | 1;
  glyphs: Partial<
    Record<
      DesktopInputAction | DesktopInputStick,
      { label: string; image?: string }
    >
  >;
}
export interface DesktopTextInput {
  description: string;
  text: string;
  maxLength: number;
  multiline: boolean;
  password: boolean;
}
export type DesktopTextInputResult =
  | { status: "submitted"; text: string }
  | { status: "cancelled" | "unavailable" };
export interface DesktopBridge {
  // Optional methods are feature-detected by the renderer, so adding one never bumps apiVersion.
  // apiVersion changes only when an existing method changes incompatibly.
  steamEdition?: boolean;
  crossplayRequest?(
    operation: string,
    body: unknown,
    requestId: string,
    userAction: boolean,
  ): Promise<import("./multiplayer/CrossplayApi").DesktopCrossplayResult>;
  cancelCrossplayRequest?(requestId: string): Promise<void>;
  takeCrossplayInvite?(): Promise<string | undefined>;
  onCrossplayInvite?(callback: () => void): () => void;
  couchRequest?(input: Record<string, unknown>): Promise<unknown>;
  onCouchEvent?(callback: (event: unknown) => void): () => void;
  mods?(
    input: import("./mods/Types").ModRequest,
  ): Promise<import("./mods/Types").ModLibrary>;
  setInputContext?(context: DesktopInputContext): Promise<DesktopInputFrame>;
  onPowerStateChanged?(
    callback: (power: DesktopPowerState) => void,
  ): () => void;
  readyAfterResume?(generation: number): Promise<void>;
  onInput?(callback: (frame: DesktopInputFrame) => void): () => void;
  submitFeedback?(
    input: import("./Feedback").FeedbackSubmission,
  ): Promise<void>;
  showTextInput?(input: DesktopTextInput): Promise<DesktopTextInputResult>;
  multiplayerRequest?(
    input: import("./multiplayer/Native").NativeRequest,
  ): Promise<unknown>;
  onMultiplayerEvent?(
    callback: (event: import("./multiplayer/Native").NativeEvent) => void,
  ): () => void;
  apiVersion: 1;
  getState(): Promise<DesktopState>;
  setDisplay(
    display: Pick<DesktopDisplay, "fullscreen" | "width" | "height">,
  ): Promise<DesktopDisplay>;
  onStateChanged(callback: (state: DesktopState) => void): () => void;
  onGameFocusChanged(callback: (focused: boolean) => void): () => void;
  quit(): Promise<void>;
  onBeforeQuit(callback: () => void): () => void;
  readyToQuit(success?: boolean): void;
  readSaveLibrary(): Promise<{
    local: unknown | null;
    cloud: unknown | null;
    cloudCopies?: unknown[];
    cloudFiles?: DesktopCloudFileReport;
    cloudState: DesktopCloudState;
  }>;
  writeSaveLibrary(
    library: unknown,
    syncCloud?: boolean,
  ): Promise<{ cloudState: DesktopCloudState }>;
  getLeaderboard(request: {
    scoreVersion?: number;
    scenarioId: number;
    difficulty?: DifficultyType;
    scope: "global" | "friends" | "player";
    startRank?: number;
    endRank?: number;
    challengeId: string;
  }): Promise<DesktopScore[]>;
  submitScore(score: {
    scoreVersion?: number;
    outcome?: "completed" | "bankrupt" | "fired";
    appVersion?: string;
    scenarioId: number;
    difficulty: DifficultyType;
    score: number;
    challengeId: string;
  }): Promise<void>;
  openFriends(): Promise<void>;
  submitAchievements?(intent: {
    earned: string[];
    completion?: { scenarioId: number; difficulty: DifficultyType };
  }): Promise<void>;
  readAchievements?(): Promise<
    import("./achievements/Progress").AchievementRecord
  >;
  setActivity?(activity: DesktopActivity): Promise<void>;
  addTimelineEvent?(event: DesktopTimelineEvent): Promise<void>;
}

declare global {
  interface Window {
    electrifyDesktop?: DesktopBridge;
    electrifyCouch?: {
      role: "seat";
      seatId: string;
      getGeneration(): number;
      ready(): Promise<void>;
      onMessage(callback: (message: unknown) => void): () => void;
      post(message: unknown): void;
    };
  }
}

/** The isolated preload is the only native capability available to the renderer. */
export function getDesktop(): DesktopBridge | undefined {
  if (!DESKTOP_BUILD) return undefined;
  return typeof window !== "undefined" &&
    window.electrifyDesktop?.apiVersion === 1
    ? window.electrifyDesktop
    : undefined;
}
export const isDesktopApp = DESKTOP_BUILD
  ? (): boolean => !!getDesktop()
  : (): boolean => false;
