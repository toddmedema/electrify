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
import TutorialPrompt from "../base/TutorialPrompt";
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
    "storage.orderBattery": {
      skipBeacon: true,
      hideUi: STORAGE_BEFORE_DEMO,
      target: `${BUILD_DOCK}, #tab-BUILD_STORAGE:not([aria-selected="true"]), [aria-label="Select site for Lithium Battery"]:not([aria-disabled="true"]), ${PROJECT_PAYMENT}`,
      desktop: {
        target: `:is([aria-label="Choose sites for Battery"], [aria-label="Select site for Lithium Battery"]):not([aria-disabled="true"]), #tab-BUILD_STORAGE:not([aria-selected="true"]), ${PROJECT_PAYMENT}`,
        content: (
          <TutorialPrompt text="Storage saves spare electricity for busier hours. Choose the 100 MWh Battery in the left bar, then pick the marked site." />
        ),
      },
      action: "Build a battery",
      content: (
        <TutorialPrompt text="Storage saves spare electricity for busier hours. Open Build, choose the 100 MWh Lithium Battery, then pick the marked site." />
      ),
    },
    "storage.openFleet": {
      target: "#fleetNav",
      hideUi: STORAGE_BEFORE_DEMO,
      action: "Open Fleet to see how storage works",
      content: (
        <TutorialPrompt text="Your battery is on order. There’s already a storage plant on the grid to learn from." />
      ),
    },
    "storage.inspectCharge": {
      target: PUMPED_HYDRO_CHARGE,
      hideUi: STORAGE_BEFORE_DEMO,
      action: "Find Pumped Hydro’s charge level",
      content: (
        <TutorialPrompt text="Pumped Hydro stores energy for later. Its blue vertical bar shows how much energy it holds now, in MWh. Select Next to see how the list order affects it." />
      ),
    },
    "storage.readDispatch": {
      target: '.facilityRow[data-facility="Coal"] .facilityDisclosure',
      hideUi: STORAGE_BEFORE_DEMO,
      action: "Read the dispatch order",
      content: (
        <TutorialPrompt text="Fleet uses facilities from the top down. Move a facility higher in the list to give its output priority." />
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
          <TutorialPrompt text="The bar rose as Pumped Hydro charged. It can release that energy when demand rises above generation." />
          <TutorialPrompt text="The challenge resets your grid to one coal plant. You’ll use storage to cover the daily peak." />
        </>
      ),
    },
    "storage.coverPeak": {
      hideUi: ["balance"],
      action: "Cover peak demand with storage",
      content: (
        <TutorialPrompt text="MW is how fast a battery supplies power. MWh is how much energy it can store, which helps it cover longer peaks. Size and build a battery, then fast-forward to cover the daily peak." />
      ),
    },
  };

const messages = {
  "storage.peakCovered":
    "You stored spare electricity and used it to cover peak demand.",
  "storage.peakMissed":
    "Build storage with enough output and energy to cover the peaks for a full day.",
} satisfies Record<Exclude<TutorialMessage, string>["promptId"], string>;

export function tutorialMessage(message: TutorialMessage) {
  return typeof message === "string" ? message : messages[message.promptId];
}

export function tutorialPresentation(
  step: TutorialStepType,
): TutorialStepPresentation;
export function tutorialPresentation(
  step: TutorialStepType | undefined,
): TutorialStepPresentation | undefined;
export function tutorialPresentation(step: TutorialStepType | undefined) {
  return step && ("id" in step ? storagePrompts[step.id] : step);
}
