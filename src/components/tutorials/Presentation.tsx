import { chapterPrompts } from "./ChapterPrompts";
import * as React from "react";
import type {
  TutorialStepPresentation,
  TutorialStepType,
  TutorialMessage,
  TutorialUiIdType,
} from "../../Types";
import {
  STORAGE_DEMO_COAL,
  STORAGE_DEMO_HYDRO,
  type StorageTutorialStepId,
} from "../../data/StorageTutorial";
import TutorialPrompt from "./TutorialPrompt";
import StorageChargingPrompt from "./StorageChargingPrompt";
import { BUILD_DOCK, PROJECT_PAYMENT, SLOW_CLOCK } from "./Targets";

const STORAGE_BEFORE_DEMO: TutorialUiIdType[] = [
  "speed",
  "facilityActions",
  "balance",
];
const PUMPED_HYDRO_CHARGE =
  '.facilityRow[data-facility="Pumped Hydro"] .capacityProgressBar';

const storagePrompts: Record<StorageTutorialStepId, TutorialStepPresentation> =
  {
    "storage.setEnergy": {
      hideUi: STORAGE_BEFORE_DEMO,
      target: `${BUILD_DOCK}, #tab-BUILD_STORAGE:not([aria-selected="true"]), .constructionCapacitySlider:has(input[aria-label="Storage capacity"])`,
      desktop: {
        target:
          '.desktopBuildSize[aria-label^="Storage:"][aria-expanded="false"], .desktopBuildSizePopover input[aria-label="Storage capacity"]',
        content: (
          <TutorialPrompt text="Storage is how much energy a battery can hold. Set it to 200 MWh in the left bar." />
        ),
      },
      action: "Set Storage to 200 MWh",
      content: (
        <TutorialPrompt text="Storage is how much energy a battery can hold. Open Build, choose Storage, and set it to 200 MWh." />
      ),
    },
    "storage.orderBattery": {
      skipBeacon: true,
      hideUi: STORAGE_BEFORE_DEMO,
      target: `${BUILD_DOCK}, #tab-BUILD_STORAGE:not([aria-selected="true"]), [aria-label="Select site for Lithium Battery"]:not([aria-disabled="true"]), ${PROJECT_PAYMENT}`,
      desktop: {
        target: `:is([aria-label="Choose sites for Battery"], [aria-label="Select site for Lithium Battery"]):not([aria-disabled="true"]), #tab-BUILD_STORAGE:not([aria-selected="true"]), ${PROJECT_PAYMENT}`,
        content: (
          <TutorialPrompt text="Storage saves spare electricity for busier hours. Choose the 200 MWh Battery in the left bar, then pick the marked site." />
        ),
      },
      action: "Build a battery",
      content: (
        <TutorialPrompt text="Storage saves spare electricity for busier hours. Open Build, choose the 200 MWh Lithium Battery, then pick the marked site." />
      ),
    },
    "storage.openFleet": {
      target: "#fleetNav",
      hideUi: STORAGE_BEFORE_DEMO,
      action: "Open Fleet to see how storage works",
      content: (
        <TutorialPrompt text="Your battery is on order. Pumped Hydro is already online." />
      ),
    },
    "storage.inspectCharge": {
      target: PUMPED_HYDRO_CHARGE,
      hideUi: STORAGE_BEFORE_DEMO,
      action: "Find Pumped Hydro’s charge level",
      content: (
        <TutorialPrompt text="The blue bar shows how much energy Pumped Hydro holds, in megawatt-hours (MWh)." />
      ),
    },
    "storage.readDispatch": {
      target: '.facilityRow[data-facility="Coal"] .facilityDisclosure',
      hideUi: STORAGE_BEFORE_DEMO,
      action: "Read the dispatch order",
      content: (
        <TutorialPrompt text="Fleet uses facilities from the top down. Move one higher to use its power first." />
      ),
    },
    "storage.reorderCoal": {
      target: `[aria-label="Reorder Coal"], .facilityRow[data-facility="Pumped Hydro"] .facilityDisclosure`,
      hideUi: ["balance", "speed"],
      desktop: {
        content: (
          <TutorialPrompt text="Drag Coal by the dots on its left. If you’re using a keyboard, focus the dots and press Space, Up, then Space." />
        ),
      },
      action: "Move Coal above Pumped Hydro",
      content: (
        <TutorialPrompt text="Touch and hold the dots on Coal’s left, then drag it above Pumped Hydro." />
      ),
    },
    "storage.watchCharge": {
      target: `${SLOW_CLOCK}, ${PUMPED_HYDRO_CHARGE}`,
      hideUi: ["balance"],
      action: "Watch storage charge from surplus power",
      content: (
        <StorageChargingPrompt
          coalAssetId={STORAGE_DEMO_COAL}
          hydroAssetId={STORAGE_DEMO_HYDRO}
        />
      ),
      reviewText:
        "Move Coal above Pumped Hydro and run the clock so spare power can charge the reservoir.",
    },
    "storage.prepareChallenge": {
      target: PUMPED_HYDRO_CHARGE,
      hideUi: ["balance"],
      nextLabel: "Start final challenge",
      action: "Try a grid with only coal",
      content: (
        <>
          <TutorialPrompt text="Pumped Hydro can use the energy it stored to cover a shortfall." />
          <TutorialPrompt text="Starting the challenge resets your grid to one coal plant. Build storage to cover the daily peak." />
        </>
      ),
    },
    "storage.coverPeak": {
      hideUi: ["balance"],
      action: "Cover peak demand with storage",
      content: (
        <TutorialPrompt text="MW tells you how much power a battery can deliver at once. MWh tells you how much energy it can store. Build a battery, then run the clock through the daily peak." />
      ),
    },
  };

const prompts = { ...chapterPrompts, ...storagePrompts };
const messages = {
  "electricity.succeeded":
    "You saw how Coal responds when Solar stops and how both plants cover demand through the day. Next, build a plant of your own.",
  "electricity.failed":
    "Demand exceeded supply. Watch the supply and demand lines as you try again.",
  "generators.succeeded": "You planned two projects with different strengths.",
  "generators.failed":
    "Order a different generator type from your first purchase. Your starting coal plant does not count.",
  "finances.succeeded": "Your electricity revenue covered the grid’s expenses.",
  "finances.failed":
    "Try a higher rate so your revenue covers expenses. Keep enough supply to avoid blackouts.",
  "pricing.succeeded":
    "You attracted more customers and kept the grid profitable.",
  "forecasting.succeeded":
    "You spotted a shortage and built in time to cover it.",
  "forecasting.failed":
    "Try a 70 MW Oil plant on a connected site. Check it comes online before August, then run the clock through August.",
  "trade.succeeded": "Your grid drew power from a neighboring utility.",
  "trade.failed": "Keep the trade active and run the clock.",
  "pricing.blackout":
    "A blackout occurred. Add enough supply to serve your customers.",
  "pricing.missedTargetAndLoss":
    "You missed the customer target, and the last month was unprofitable. Try a rate that attracts customers and covers costs.",
  "pricing.missedTarget":
    "You missed the customer target. Try lowering your rate to attract more customers.",
  "pricing.lossAboveMarket":
    "Your last month was unprofitable. Reduce costs so you can make a profit below 7¢ per kWh.",
  "pricing.lossBelowMarket":
    "Your last month was unprofitable. Try raising your rate to cover costs.",
  "pricing.rateAboveMarket":
    "Your final rate was too high. Finish below 7¢ per kWh.",
  "storage.peakCovered":
    "You stored spare electricity and used it to cover peak demand.",
  "storage.peakMissed":
    "Build storage with enough output and energy to cover the peaks for a full day.",
} satisfies Record<TutorialMessage["promptId"], string>;

export function tutorialMessage(message: TutorialMessage) {
  return messages[message.promptId];
}

export function tutorialPresentation(
  step: TutorialStepType,
): TutorialStepPresentation;
export function tutorialPresentation(
  step: TutorialStepType | undefined,
): TutorialStepPresentation | undefined;
export function tutorialPresentation(step: TutorialStepType | undefined) {
  return step && prompts[step.id];
}
