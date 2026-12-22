import { createContext, useContext, type RefObject } from "react";
import type { CardNameType, GameToolType } from "../../Types";
import type { WorkspaceLayout } from "../../WorkspaceLayout";

/** Close a tool while leaving the other map windows open. */
export const GameToolCloseContext = createContext<(() => void) | undefined>(
  undefined,
);

/** Finish a build purchase, revealing the fleet when Build is an overlay. */
export const GameBuildCompleteContext = createContext<(() => void) | undefined>(
  undefined,
);

/** Shared rendered layout: supporting evidence follows the visible fleet, not a device preset. */
export const GameWorkspaceLayoutContext = createContext<
  (WorkspaceLayout & { fleetVisible: boolean }) | undefined
>(undefined);
export const useGameWorkspaceLayout = () =>
  useContext(GameWorkspaceLayoutContext);

export type MapTileWindow = {
  tray: RefObject<HTMLDivElement>;
  stackingIndex: number;
  /** Top of the tray even when Build covers it. */
  topOfTray: boolean;
  front: boolean;
  raise: () => void;
};

/** Share tile and project navigation with the map workspace. */
export const MapWorkspacePanelContext = createContext<
  | {
      open: boolean;
      returnToMap: (keepWindows?: boolean) => void;
      showTile?: (close: () => void) => void;
      hideTile?: () => void;
      tileWindow?: MapTileWindow;
      projectWindow?: {
        area: { width: number; height: number; left?: number };
        front: boolean;
        raise: () => void;
      };
      /** Retained dock tools, including windows hidden by the compact layout. */
      openPanels?: readonly GameToolType[];
      projectLauncher?: RefObject<() => void>;
      projectRequested?: boolean;
      reviewingPlan?: boolean;
      projectBlocked?: boolean;
      buildCategory?: CardNameType;
      setBuildCategory?: (category: CardNameType) => void;
      showProject?: (close: (dismissedBy?: KeyboardEvent) => void) => void;
      hideProject?: () => void;
      setBuildRailWidth?: (width: number) => void;
      setProjectHeader?: (header: HTMLElement | null) => void;
      onProjectBusyChange?: (busy: boolean) => void;
    }
  | undefined
>(undefined);

// Embedded decisions defer Escape and focus ownership to the containing map window.
export const MapWindowFrontContext = createContext<boolean | undefined>(
  undefined,
);
