import { useMoney } from "../base/CurrencyContext";
import * as React from "react";
import { connect } from "react-redux";
import type {
  AppStateType,
  TutorialStepPresentation,
  TutorialStepId,
  TutorialUiIdType,
} from "../../Types";
import type { StorageTutorialStepId } from "../../data/StorageTutorial";
import CustomerGrowthChallenge from "./CustomerGrowthChallenge";
import TutorialPrompt, {
  TutorialBinding,
  TutorialCoalPrompt,
  TutorialFleetPrompt,
  TutorialMapLayersPrompt,
  TutorialMapPanPrompt,
  TutorialMapZoomPrompt,
  TutorialSupplyChartPrompt,
} from "./TutorialPrompt";
import TutorialSolarDispatchPrompt from "./TutorialSolarDispatchPrompt";
import TutorialResultPrompt from "./TutorialResultPrompt";
import {
  BUILD_DOCK,
  FAST_CLOCK,
  PROJECT_PAYMENT,
  SLOW_CLOCK,
  projectTarget,
} from "./Targets";
const MISSION_ONE_LESSON: TutorialUiIdType[] = ["balance"];
const MISSION_ONE_DEMO_CONTROLS_HIDDEN: TutorialUiIdType[] = [
  ...MISSION_ONE_LESSON,
  "speed",
  "facilityActions",
];
const MISSION_ONE_CLOCK_HIDDEN: TutorialUiIdType[] = [
  ...MISSION_ONE_DEMO_CONTROLS_HIDDEN,
  "date",
  "yearProgress",
  "gridStatus",
];
const MISSION_ONE_OPENING: TutorialUiIdType[] = [
  ...MISSION_ONE_CLOCK_HIDDEN,
  "mapLayers",
];
const MISSION_ONE_WATCH: TutorialUiIdType[] = [
  ...MISSION_ONE_LESSON,
  "facilityActions",
  "yearProgress",
  "gridStatus",
];
const MISSION_ONE_DEMO_FROZEN: TutorialUiIdType[] = [
  ...MISSION_ONE_DEMO_CONTROLS_HIDDEN,
  "inspector",
  "yearProgress",
];

const CLOSED_FLEET = '#fleetNav[aria-expanded="false"]';
const PAUSE_SOLAR = '[aria-label="Pause Solar"]';
const RESUME_SOLAR = '[aria-label="Resume Solar"]';

const MAP_COAL = '[data-map-facility="Coal"][data-owned="true"]';
const MAP_LAYERS = ".territoryMapLayerToggle";

const OPEN_BUILD_PROMPT = {
  target: BUILD_DOCK,
  action: "Open Build",
  content: (
    <TutorialPrompt text="Order more generating capacity when your grid needs it." />
  ),
};
const ValleySupplyPrompt = connect(({ game }: AppStateType) => ({
  text: game.regionalContracts
    ? "Select Compare offers, then review Valley Electric’s Long-term supply. You’ll pay for at least 70% of available power each month."
    : "Choose Valley Electric supply. You’ll pay for at least 70% of available power each month.",
}))(TutorialPrompt);

export const chapterPrompts: Record<
  Exclude<TutorialStepId, StorageTutorialStepId>,
  TutorialStepPresentation
> = {
  "electricity.inspectCoal": {
    skipBeacon: true,
    hideUi: MISSION_ONE_OPENING,
    target: MAP_COAL,
    action: "Inspect the coal plant on the map",
    content: <TutorialCoalPrompt />,
  },
  "electricity.readOutput": {
    hideUi: MISSION_ONE_OPENING,
    target: ".tileWorkspaceInspector .tileFacilityOutput",
    action: "Read the plant’s output",
    content: (
      <TutorialPrompt text="The first number is the plant’s output now. The second is its current maximum output. Both are in megawatts (MW)." />
    ),
  },
  "electricity.openFleet": {
    target: "#fleetNav",
    hideUi: [...MISSION_ONE_OPENING, "inspector"],
    action: "Open Fleet",
    content: <TutorialFleetPrompt />,
  },
  "electricity.readSupply": {
    target: "#chartSupplyDemand",
    hideUi: MISSION_ONE_OPENING,
    action: "Find the supply and demand chart",
    content: <TutorialSupplyChartPrompt />,
  },
  "electricity.panMap": {
    hideUi: MISSION_ONE_CLOCK_HIDDEN,
    action: "Pan the map",
    content: <TutorialMapPanPrompt />,
    reviewText:
      "You can pan the map to find your plants, with a mouse, a touch, or the arrow keys.",
  },
  "electricity.zoomMap": {
    hideUi: MISSION_ONE_CLOCK_HIDDEN,
    action: "Zoom the map",
    content: <TutorialMapZoomPrompt />,
    reviewText:
      "Zoom in to inspect plants up close, or out to see the whole grid.",
  },
  "electricity.exploreLayers": {
    target: MAP_LAYERS,
    hideUi: MISSION_ONE_CLOCK_HIDDEN,
    action: "Explore Map layers",
    content: <TutorialMapLayersPrompt />,
    reviewText: "Map layers show Facility status or Names on the map.",
  },
  "electricity.startClock": {
    target: SLOW_CLOCK,
    hideUi: MISSION_ONE_WATCH,
    action: "Start the clock",
    content: (
      <TutorialPrompt
        text="The clock starts at midnight. Select 1× or press 1 to see demand rise as the city wakes up."
        controllerText={
          <>
            Press <TutorialBinding action="confirm" fallback="Select" /> on 1×
            to start the clock. Watch demand rise as the city wakes up.
          </>
        }
      />
    ),
  },
  "electricity.watchNoon": {
    target: "#chartSupplyDemand",
    hideUi: MISSION_ONE_WATCH,
    action: "Watch the grid until noon",
    content: (
      <TutorialPrompt
        text="Solar output rises after sunrise. You can pause with the pause button or Space. At noon the clock pauses. Select Next when you’re ready."
        controllerText={
          <>
            Solar output rises after sunrise. Press{" "}
            <TutorialBinding action="pause" fallback="Pause" /> to pause or
            resume. The clock stops at noon. Select Next when you’re ready.
          </>
        }
      />
    ),
  },
  "electricity.pauseSolar": {
    target: `${PAUSE_SOLAR}, ${CLOSED_FLEET}`,
    hideUi: MISSION_ONE_DEMO_FROZEN,
    action: "Pause Solar",
    content: <TutorialSolarDispatchPrompt />,
    reviewText:
      "Pause Solar at midday and see how Coal responds when the grid loses a source of power.",
  },
  "electricity.resumeSolar": {
    target: `${RESUME_SOLAR}, ${CLOSED_FLEET}`,
    hideUi: MISSION_ONE_DEMO_FROZEN,
    action: "Resume Solar",
    content: <TutorialSolarDispatchPrompt result />,
    reviewText:
      "With Solar paused, Coal ramped up, but the grid stayed short of demand. Resuming Solar meets demand again.",
  },
  "electricity.readYear": {
    target: "#yearProgressBar",
    hideUi: MISSION_ONE_DEMO_CONTROLS_HIDDEN,
    action: "Read the year progress bar",
    content: (
      <TutorialPrompt text="The bar fills as the year passes. Each mark is one month." />
    ),
  },
  "electricity.reachMidnight": {
    hideUi: MISSION_ONE_LESSON,
    controllerFocusTarget: FAST_CLOCK,
    action: "Reach midnight without a blackout",
    content: (
      <TutorialPrompt
        text="Solar fades in the evening, so coal picks up the load. Select 12× or press 3 to watch the rest of the day."
        controllerText="Select 12× in the clock controls to watch Coal pick up the load as Solar fades."
      />
    ),
  },
  "generators.openBuild": {
    ...OPEN_BUILD_PROMPT,
    skipBeacon: true,
    hideUi: ["balance"],
  },
  "generators.orderPeaker": {
    hideUi: ["balance"],
    // The worked site already has a map highlight.
    target: `${BUILD_DOCK}, [aria-label="Select site for Natural Gas Peaker"]:not([aria-disabled="true"]), ${PROJECT_PAYMENT}`,
    controllerFocusTarget: `${BUILD_DOCK}, ${projectTarget(
      ':is([aria-label="Choose sites for Natural Gas Peaker"], [aria-label="Select site for Natural Gas Peaker"])',
    )}`,
    desktop: {
      target: `:is([aria-label="Choose sites for Natural Gas Peaker"], [aria-label="Select site for Natural Gas Peaker"]):not([aria-disabled="true"]), ${PROJECT_PAYMENT}`,
      content: (
        <TutorialPrompt
          text="Choose the 20 MW Natural Gas Peaker in the left bar. Select the marked site, then choose Cash or Loan."
          controllerText="Select the 20 MW Natural Gas Peaker in the left bar. Use the D-pad to reach the marked site if needed, then select it and choose Cash or Loan."
        />
      ),
    },
    action: "Build a gas peaker",
    content: (
      <TutorialPrompt
        text="Choose the 20 MW Natural Gas Peaker in Build. Select the marked site, then choose Cash or Loan."
        controllerText="Select the 20 MW Natural Gas Peaker in Build. Use the D-pad to reach the marked site if needed, then select it and choose Cash or Loan."
      />
    ),
  },
  "generators.watchConstruction": {
    target: SLOW_CLOCK,
    hideUi: ["balance", "build"],
    action: "Select 1× to watch construction advance",
    content: (
      <TutorialPrompt text="Watch the peaker’s construction on the map. It starts supplying power when it opens." />
    ),
  },
  "generators.diversify": {
    hideUi: ["balance"],
    controllerFocusTarget: `${BUILD_DOCK}, ${projectTarget(
      ':is([aria-label="Choose sites for Solar"], [aria-label="Select site for Solar"])',
    )}`,
    action: "Build a second type of generator",
    content: (
      <TutorialPrompt
        text="Order 50 MW of Solar on the marked site. It generates in daylight without fuel. In practice you can choose any technology, size, or available site."
        controllerText="Select 50 MW of Solar, then the marked site. Choose Cash or Loan. Solar generates in daylight without fuel."
      />
    ),
  },
  "finances.openInsights": {
    skipBeacon: true,
    target: "#insightsNav",
    action: "Open Insights",
    content: (
      <TutorialPrompt text="Gather strategic insights from looking ahead at forecasts." />
    ),
  },
  "finances.compareCosts": {
    target: '[aria-label="Yearly profit comparison"]',
    action: "Compare revenue and costs",
    content: (
      <TutorialPrompt text="This year is forecast to lose money because expenses exceed revenue. Compare Revenue and Expenses." />
    ),
  },
  "finances.currency": {
    target: '[aria-label="Yearly profit comparison"]',
    action: "Display currency",
    content: (
      <TutorialPrompt text="You can change Display currency in Settings. Choose Scenario for local prices or System for your device’s currency." />
    ),
  },
  "finances.expandChart": {
    target: '.insightsTrack[data-layer="cash"] .insightsExpandChart',
    action: "Expand the chart full screen",
    content: (
      <TutorialPrompt
        text="The expand button at a chart’s edge shows it full screen, with room to zoom. Expand the Cash chart, then close it to come back."
        controllerText={
          <>
            Move to the expand button on the Cash chart and select it for a
            full-screen view. Press{" "}
            <TutorialBinding action="back" fallback="Back" /> to return.
          </>
        }
      />
    ),
  },
  "finances.openPrograms": {
    target: "#programsNav",
    action: "Open Programs",
    content: (
      <TutorialPrompt text="The grid is spending more than it earns. You can raise the electricity rate to help cover those costs." />
    ),
  },
  "finances.raiseRate": {
    target: "#rateSlider",
    action: "Raise the electricity rate",
    content: <RatePrompt cents={5} />,
  },
  "finances.earnProfit": {
    controllerFocusTarget: FAST_CLOCK,
    action: "Finish the month with a profit",
    content: (
      <TutorialPrompt
        text="Run the clock to the end of the month to see whether the higher rate covered your costs."
        controllerText="Select 12× to run the clock to the end of the month and see whether the higher rate covered your costs."
      />
    ),
  },
  "finances.reviewMonth": {
    target: '[aria-label="Yearly profit comparison"]',
    action: "Review the closed month",
    content: <TutorialResultPrompt lesson="finances" />,
    reviewText:
      "January closed, and the rest of this year now runs at your higher rate.",
  },
  "pricing.openPrograms": {
    skipBeacon: true,
    target: "#programsNav",
    action: "Open Programs",
    content: <TutorialPrompt text="Lower rates attract more customers." />,
  },
  "pricing.lowerRate": {
    target: "#rateSlider",
    action: "Set a rate below the market price",
    content: <RatePrompt cents={6} />,
  },
  "pricing.findGrowth": {
    target: "#chartInsightsCustomers",
    action: "Find customer growth in Insights",
    content: (
      <TutorialPrompt text="Even at the market rate, population growth can bring new customers. More sales raise revenue, but serving them can cost more fuel." />
    ),
  },
  "pricing.growCustomers": {
    controllerFocusTarget: FAST_CLOCK,
    action: "Grow customers 5% while staying profitable",
    content: <CustomerGrowthChallenge />,
    reviewText:
      "Keep rates competitive as more customers join, and make sure the grid can supply the extra demand.",
  },
  "forecasting.openInsights": {
    skipBeacon: true,
    target: "#insightsNav",
    hideUi: ["build"],
    action: "Open Insights",
    content: (
      <TutorialPrompt text="A heat wave is coming. Check how much power customers will need before deciding what to build." />
    ),
  },
  "forecasting.readShortage": {
    target: "#chartForecastSupplyDemand",
    hideUi: ["build"],
    action: "Find the summer shortage",
    content: (
      <TutorialPrompt text="Compare the August shortfall with the power your new plant can supply. Leave some room in case demand rises higher than forecast." />
    ),
  },
  "forecasting.openBuild": {
    ...OPEN_BUILD_PROMPT,
  },
  "forecasting.setPower": {
    target: `${BUILD_DOCK}, .constructionCapacitySlider:has(input[aria-label="Generator capacity"])`,
    desktop: {
      action: "Set Generators to 50 MW",
      target:
        '.desktopBuildSize[aria-label^="Generators:"][aria-expanded="false"], .desktopBuildSizePopover input[aria-label="Generator capacity"]',
      content: (
        <TutorialPrompt
          text="Power is how much a plant can supply at once. Set it to 50 MW."
          controllerText="Move left or right on the Generators slider to set it to 50 MW."
        />
      ),
    },
    action: "Set Power to 50 MW",
    content: (
      <TutorialPrompt
        text="Power is how much a plant can supply at once. Set it to 50 MW."
        controllerText="Open Build and move left or right on the Power slider to set it to 50 MW."
      />
    ),
  },
  "forecasting.orderOil": {
    target: `${BUILD_DOCK}, ${projectTarget('[aria-label="Select site for Oil"]')}`,
    desktop: {
      target: projectTarget(
        ':is([aria-label="Choose sites for Oil"], [aria-label="Select site for Oil"])',
      ),
    },
    action: "Get Oil online before August",
    content: (
      <TutorialPrompt text="Oil builds quickly, with high fuel costs and emissions. Choose Oil and the marked site. Check the online date before paying." />
    ),
  },
  "forecasting.coverAugust": {
    controllerFocusTarget: FAST_CLOCK,
    action: "Keep the lights on through August",
    content: (
      <TutorialPrompt
        text="Run the clock through August. When the heat wave pauses the game, start the clock again."
        controllerText="Select 12× to run through August. Select Resume on the construction notice. When the heat wave pauses the game, select 12× again."
      />
    ),
  },
  "forecasting.inspectOpening": {
    target: "[data-tutorial-construction-opening] .eventLogItem",
    action: "Find your plant’s opening in Events",
    content: (
      <TutorialPrompt text="In Events, select the plant’s opening to find it on the map." />
    ),
  },
  "forecasting.reviewAugust": {
    // Reveal the recorded summary above the chart when Insights has to scroll.
    target:
      ":is(.insightsTrackBody, .expandedChartBody):has(#chartForecastSupplyDemand)",
    desktop: { target: "#chartForecastSupplyDemand" },
    action: "Review the August result",
    content: <TutorialResultPrompt lesson="forecasting" />,
    reviewText:
      "Compare the forecast shortage with actual demand through August to see whether the new plant covered the peak.",
  },
  "trade.openTrade": {
    skipBeacon: true,
    target: "#agreementsNav",
    action: "Open Agreements",
    content: <TutorialPrompt text="Buy power from a neighboring utility." />,
  },
  "trade.acceptTrade": {
    target: [
      ".compareIntertieOffers",
      '[aria-label="Review Valley Electric: Long-term supply agreement"]',
      '[aria-label="Review Valley Electric supply agreement"]',
      '[role="dialog"] .MuiDialogActions-root button.MuiButton-contained',
    ].join(", "),
    action: "Review and accept a supply agreement",
    content: <ValleySupplyPrompt />,
  },
  "trade.openFleet": {
    target: "#fleetNav",
    action: "Open Fleet",
    content: (
      <TutorialPrompt text="Check how much power Valley Electric supplies." />
    ),
  },
  "trade.readTrade": {
    target: ".fleetAgreements",
    action: "Read Agreements in Fleet",
    content: (
      <TutorialPrompt text="Find Valley Electric. “Idle” means you’re drawing no power from it." />
    ),
  },
  "trade.importPower": {
    target: "#speedChangeButtons",
    controllerFocusTarget: SLOW_CLOCK,
    action: "Run the clock until your grid imports power",
    content: (
      <TutorialPrompt
        text="Watch for “Importing” beside Valley Electric."
        controllerText="Select 1× in the clock controls. Watch for “Importing” beside Valley Electric."
      />
    ),
  },
  "trade.readFlows": {
    target: '.fleetAgreements [role="list"]',
    nextLabel: "Finish tutorial",
    action: "Read your power flows",
    content: (
      <TutorialPrompt
        text="Drag a supplier higher to use its power first."
        controllerText="To use a supplier’s power first, focus the dots beside it and select them. Move up or down, then select again to drop it."
      />
    ),
  },
};
export const chapterCompletion: Readonly<Partial<Record<number, string>>> = {
  0: "You learned how to keep electricity supply above demand as the day changes.",
  1: "You learned how to select and build generators that complement your grid’s needs.",
  2: "You learned how to store spare electricity and use it to cover peak demand.",
  3: "You learned how to price electricity to attract customers while covering your costs.",
  4: "Your closed month finished with a profit.",
  5: "You spotted a shortage and built in time to cover it.",
  112: "You put a regional power agreement to work. Use Agreements to track delivery and check end dates.",
};

function RatePrompt({ cents }: { cents: 5 | 6 }) {
  const rate = useMoney().formatRateCompact(cents / 100);
  return cents === 5 ? (
    <TutorialPrompt
      text={`Set the rate to at least ${rate} per kWh to help cover costs.`}
      controllerText={`Move right on the rate slider to reach at least ${rate} per kWh and help cover costs.`}
    />
  ) : (
    <TutorialPrompt
      text={`Set a rate of ${rate} per kWh or less. You still need to cover costs.`}
      controllerText={`Move left on the rate slider to reach ${rate} per kWh or less. Make sure you can still cover costs.`}
    />
  );
}
