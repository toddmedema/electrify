import { tutorialStorageEnergyChanged } from "../reducers/GameActions";
import { isStorage, type AppStateType, type TutorialStepRules } from "../Types";
import { TUTORIAL_BATTERY } from "./TutorialMap";

export const STORAGE_DEMO_COAL = "scenario-2-coal";
export const STORAGE_DEMO_HYDRO = "scenario-2-pumped-hydro";

const storageCapstoneSucceeded = (state: AppStateType) => {
  // Early peaks may black out during construction. A fully supplied day after storage
  // has charged and discharged proves recovery, even if another purchase is still building.
  return (
    (state.game.monthlyHistory[0]?.minimumSupplyMarginW ?? -1) >= 0 &&
    state.game.facilities.some(
      (facility) =>
        "currentWh" in facility &&
        facility.yearsToBuildLeft <= 0 &&
        facility.lifetimeWh > 0,
    )
  );
};

// Saves retain the index in this ordered walkthrough; the HUD selects its prompt by ID.
export const STORAGE_TUTORIAL_STEPS = [
  {
    id: "storage.setEnergy",
    card: "FACILITIES",
    phase: "STORAGE_ENERGY",
    reservedBuildSite: TUTORIAL_BATTERY.site,
    advanceOnAction: (action) =>
      tutorialStorageEnergyChanged.match(action) &&
      action.payload === TUTORIAL_BATTERY.size,
  },
  {
    id: "storage.orderBattery",
    card: "FACILITIES",
    buildGuide: TUTORIAL_BATTERY,
    advanceOn: (s) => s.game.facilities.some(({ name }) => name === "Battery"),
  },
  {
    id: "storage.openFleet",
    advanceOn: (s) => s.card.name === "FLEET",
  },
  {
    id: "storage.inspectCharge",
    card: "FLEET",
  },
  {
    id: "storage.readDispatch",
    card: "FLEET",
  },
  {
    id: "storage.reorderCoal",
    card: "FLEET",
    advanceOn: (s) => {
      const coal = s.game.facilities.findIndex(
        (f) => f.startingAssetId === STORAGE_DEMO_COAL,
      );
      const hydro = s.game.facilities.findIndex(
        (f) => f.startingAssetId === STORAGE_DEMO_HYDRO,
      );
      return coal >= 0 && hydro >= 0 && coal < hydro;
    },
  },
  {
    id: "storage.watchCharge",
    card: "FLEET",
    advanceOn: ({ game }) => {
      const hydro = game.facilities.find(
        (facility) => facility.startingAssetId === STORAGE_DEMO_HYDRO,
      );
      return (
        !!hydro && isStorage(hydro) && hydro.currentWh >= hydro.peakWh / 10
      );
    },
    pauseOnAdvance: true,
  },
  {
    id: "storage.prepareChallenge",
    card: "FLEET",
  },
  {
    id: "storage.coverPeak",
    card: "FACILITIES",
    capstone: {
      checkpoint: {
        facilities: [{ fuel: "Coal", peakW: 390000000, initialAgeYears: 25 }],
      },
      success: storageCapstoneSucceeded,
      successMessage: { promptId: "storage.peakCovered" },
      failureMessage: { promptId: "storage.peakMissed" },
    },
  },
] satisfies (TutorialStepRules & { id: `storage.${string}` })[];

export type StorageTutorialStepId =
  (typeof STORAGE_TUTORIAL_STEPS)[number]["id"];
