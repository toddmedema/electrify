import type { TutorialUiIdType } from "../../Types";

export const BUILD_DOCK = '.button-buildFacility:not([aria-expanded="true"])';
export const PROJECT_PAYMENT =
  ".projectCandidateActions button:is(.MuiButton-contained, .MuiButton-outlined):enabled";
export const SLOW_CLOCK = '#speedChangeButtons [aria-label="slow speed"]';
export const FAST_CLOCK = '#speedChangeButtons [aria-label="fast speed"]';

export function projectTarget(technology: string) {
  return [
    `${technology}:not([aria-disabled="true"])`,
    '.territoryNetwork:not(:has(.projectCandidateActions)) [data-project-site="owned"]',
    PROJECT_PAYMENT,
  ].join(", ");
}

export const TUTORIAL_UI_SELECTORS: Record<TutorialUiIdType, string[]> = {
  nav: ["#navfooter", "#insightsNav", "#eventsNav", "#faciltiesNav"],
  build: [".button-buildFacility"],
  menu: [".gameMenuButton"],
  speed: ["#speedChangeButtons"],
  inspector: [".tileWorkspaceInspector"],
  facilityActions: [".facilityActions", ".facilityDragHandle"],
  date: [".gameStatus [data-game-minute]"],
  yearProgress: ["#yearProgressBar"],
  gridStatus: [".gridStatusButton"],
  balance: [".gameMonthlyProfit"],
  mapLayers: [".territoryMapLayerToggle"],
  rapidConnection: [".territoryMapBuyToggle"],
  sidePanes: ["#insightsPane", "#eventsPane"],
};
