export {};

const browserServices = [
  "../RunEndEffects",
  "../StoreRegistry",
  "../Store",
  "@mui/material",
  "../LiveClock",
  "../components/tutorials/StorageChargingPrompt",
  "../components/tutorials/Presentation",
  "../components/tutorials/ChapterPrompts",
  "../components/tutorials/CompleteDialog",
  "../components/tutorials/TutorialPrompt",
  "../components/tutorials/TutorialResultPrompt",
  "../components/tutorials/TutorialSolarDispatchPrompt",
  "../components/tutorials/CustomerGrowthChallenge",
  "../Globals",
  "../LocalStorage",
  "../reducers/User",
  "../reducers/Card",
  "../reducers/UI",
  "firebase/app",
  "firebase/auth",
  "firebase/firestore",
];

describe("simulation worker dependencies", () => {
  const previousHandler = globalThis.onmessage;

  beforeEach(() => {
    jest.resetModules();
    for (const service of browserServices) {
      jest.doMock(service, () => {
        throw new Error(
          `A simulation worker imported browser service ${service}`,
        );
      });
    }
    globalThis.onmessage = null;
  });

  afterEach(() => {
    globalThis.onmessage = previousHandler;
    for (const service of browserServices) jest.dontMock(service);
  });

  it.each([
    "Projection",
    "Outlook",
    "PolicyPreview",
    "CustomGameForecast",
    "CustomGameFleet",
    "ScenarioStartingPeak",
    "DataCenterSetup",
    "Multiplayer",
    "MultiplayerReplica",
  ])("initializes %s without loading browser services", (worker) => {
    require(`./${worker}.worker`);
    expect(globalThis.onmessage).toEqual(expect.any(Function));
  });
});
