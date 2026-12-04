import fs from "fs";
import path from "path";
import {
  AppStateType,
  isGatedStep,
  ScenarioType,
  TUTORIAL_UI_SELECTORS,
} from "../Types";
import { getScenarioLocation } from "../helpers/Locations";
import { intertiesEnabledForScenario } from "./AdjacentMarkets";
import {
  CUSTOM_SCENARIO_ID,
  DEFAULT_CUSTOM_SCENARIO,
  getNextTutorial,
  getScenario,
  SCENARIOS,
  TUTORIALS,
} from "./Scenarios";

describe("getScenario", () => {
  it("returns the custom scenario for the custom id", () => {
    const custom = {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingYear: 1990,
    } as ScenarioType;
    expect(getScenario(CUSTOM_SCENARIO_ID, custom)).toBe(custom);
  });

  it("ignores the custom scenario when asked for an authored one", () => {
    const authored = SCENARIOS[0];
    expect(getScenario(authored.id, DEFAULT_CUSTOM_SCENARIO)).toBe(authored);
  });

  it("finds nothing for a custom game that has no config", () => {
    expect(getScenario(CUSTOM_SCENARIO_ID)).toBeUndefined();
  });

  it("finds nothing for an id that doesn't exist", () => {
    expect(getScenario(-1)).toBeUndefined();
  });

  // Every custom game reuses one id, so an authored scenario taking it would be resolved as
  // whatever the player last set up
  it("keeps the custom id out of the authored scenarios", () => {
    expect(
      SCENARIOS.some((s: ScenarioType) => s.id === CUSTOM_SCENARIO_ID),
    ).toBe(false);
  });
});

describe("getNextTutorial", () => {
  it("follows the authored order", () => {
    expect(getNextTutorial(TUTORIALS[0].id)).toBe(TUTORIALS[1]);
  });

  it("finds nothing after the last tutorial", () => {
    expect(getNextTutorial(TUTORIALS[TUTORIALS.length - 1].id)).toBeUndefined();
  });

  it("places Mission 7 after Forecasting and keeps its append-only id", () => {
    expect(getNextTutorial(5)?.id).toBe(112);
    expect(getNextTutorial(112)).toBeUndefined();
  });

  // Which is what both callers rely on to decide whether to offer one at all
  it("finds nothing for a scenario that isn't a tutorial", () => {
    const scenario = SCENARIOS.find((s: ScenarioType) => !s.tutorialSteps);
    expect(getNextTutorial((scenario as ScenarioType).id)).toBeUndefined();
    expect(getNextTutorial(CUSTOM_SCENARIO_ID)).toBeUndefined();
  });
});

describe("tutorial mission metadata", () => {
  it("advances the finances tutorial when Insights opens from the dock", () => {
    const finances = TUTORIALS.find(
      (tutorial) => tutorial.name === "Mission 4: Finances",
    )!;
    const firstStep = finances.tutorialSteps![0];

    // Gated rather than explained: the Next button used to jump the player there instead
    expect(isGatedStep(firstStep)).toBe(true);
    expect(
      firstStep.advanceOn?.({ card: { name: "INSIGHTS" } } as AppStateType),
    ).toBe(true);
    expect(
      firstStep.advanceOn?.({ card: { name: "FACILITIES" } } as AppStateType),
    ).toBe(false);
  });

  it("opens Programs for pricing through the dock", () => {
    const pricing = TUTORIALS.find(
      (tutorial) => tutorial.name === "Mission 5: Pricing",
    )!;
    const firstStep = pricing.tutorialSteps![0];

    expect(isGatedStep(firstStep)).toBe(true);
    expect(
      firstStep.advanceOn?.({ card: { name: "PROGRAMS" } } as AppStateType),
    ).toBe(true);
  });

  it("gives every mission a deterministic challenge", () => {
    TUTORIALS.forEach((tutorial) => {
      expect(tutorial.seed).toEqual(expect.any(Number));
      const capstones = tutorial.tutorialSteps!.filter((step) => step.capstone);
      expect(capstones).toHaveLength(1);
    });
  });
  it("starts the Trade lesson on the Champlain grid with real agreements", () => {
    const mission = getScenario(112)!;
    expect(mission).toMatchObject({
      name: "Mission 7: Trade",
      seed: 249007,
      locationId: "BurlingtonVT",
      startingYear: 2005,
      intertiesEnabled: true,
    });
  });

  it("starts Forecasting with a small solar plant beside its coal plant", () => {
    const [coal, solar, ...others] = getScenario(5)!.facilities;
    expect(coal).toMatchObject({ fuel: "Coal" });
    expect(solar).toMatchObject({ fuel: "Sun" });
    expect(others).toEqual([]);
    expect(solar.peakW!).toBeLessThan(coal.peakW!);
  });

  it("keeps interties out of earlier tutorials without disabling ordinary California games", () => {
    for (const tutorial of TUTORIALS.filter(({ id }) => id !== 112)) {
      expect(
        intertiesEnabledForScenario(tutorial, getScenarioLocation(tutorial)!),
      ).toBe(false);
    }
    const interties = getScenario(112)!;
    expect(
      intertiesEnabledForScenario(interties, getScenarioLocation(interties)!),
    ).toBe(true);
    const ordinaryCalifornia = getScenario(100)!;
    expect(
      intertiesEnabledForScenario(
        ordinaryCalifornia,
        getScenarioLocation(ordinaryCalifornia)!,
      ),
    ).toBe(true);
    const noCorridor = getScenario(103)!;
    const islanded = {
      ...getScenarioLocation(noCorridor)!,
      id: "HNL",
      name: "Honolulu, HI",
    };
    expect(
      intertiesEnabledForScenario(
        { ...noCorridor, intertiesEnabled: true },
        islanded,
      ),
    ).toBe(false);
  });
});

describe("tutorial step actions", () => {
  const allSteps = TUTORIALS.flatMap((tutorial) =>
    tutorial.tutorialSteps!.map((step, index) => ({
      step,
      label: `${tutorial.name} step ${index}`,
    })),
  );

  // Every objective opens on something to do, short enough to take in at a glance
  it("gives every step one short imperative action", () => {
    allSteps.forEach(({ step, label }) => {
      [step.action, step.desktop?.action]
        .filter((action) => action !== undefined)
        .forEach((action) => {
          expect({ label, action: action!.trim().length > 0 }).toEqual({
            label,
            action: true,
          });
          expect({ label, length: action!.length <= 60 }).toEqual({
            label,
            length: true,
          });
        });
    });
  });

  it("does not combine sequential player actions in a step", () => {
    allSteps.forEach(({ step }) => {
      [step.action, step.desktop?.action].filter(Boolean).forEach((action) => {
        expect(action).not.toMatch(
          /,? then | and (?:tap|click|choose|drag|run)/i,
        );
        expect(isGatedStep(step) && /\bNext\b/.test(action!)).toBe(false);
      });
    });
  });

  it("never points a step at chrome that step hides", () => {
    allSteps.forEach(({ step, label }) => {
      const targets = [step.target, step.desktop?.target].filter(Boolean);
      (step.hideUi || []).forEach((id) => {
        TUTORIAL_UI_SELECTORS[id].forEach((selector) => {
          targets.forEach((target) => {
            expect({
              label,
              target,
              hides: target!.includes(selector),
            }).toEqual({ label, target, hides: false });
          });
        });
      });
    });
  });

  const capstoneLeadIns = TUTORIALS.flatMap((tutorial) =>
    tutorial.tutorialSteps!.flatMap((step, index) =>
      step.capstone
        ? [
            {
              tutorial,
              capstone: step,
              before: tutorial.tutorialSteps![index - 1],
            },
          ]
        : [],
    ),
  );
  it("names the restart before a capstone that rebuilds the grid", () => {
    const restarting = capstoneLeadIns.filter(
      ({ capstone }) => !capstone.capstone!.preserveProgress,
    );
    expect(restarting.map(({ tutorial }) => tutorial.id)).toEqual([2]);
    restarting.forEach(({ before }) => {
      expect(before.nextLabel).toBe("Start final challenge");
    });
  });

  // On phones a named action takes a whole line, so the HUD drops Exit there and the game menu's
  // "Main menu" is the way out. Hiding the menu on such a step would leave no way out at all.
  it("keeps the game menu reachable on every named-action step", () => {
    TUTORIALS.forEach((tutorial) =>
      tutorial.tutorialSteps!.forEach((step, index) => {
        if (!step.nextLabel) return;
        expect({
          mission: tutorial.name,
          index,
          hidesMenu: (step.hideUi || []).includes("menu"),
        }).toEqual({ mission: tutorial.name, index, hidesMenu: false });
      }),
    );
  });

  it("opens the first mission on a hands-on map action", () => {
    const [intro] = TUTORIALS[0].tutorialSteps!;
    expect(isGatedStep(intro)).toBe(true);
    expect(intro.card).toBe("FACILITIES");
    expect(intro.revealActions).toBeUndefined();
  });

  it("moves the hands-on first-mission steps on from a tap, except the read-and-Next chart step", () => {
    TUTORIALS[0]
      .tutorialSteps!.filter((step) => !step.capstone)
      .forEach((step, index) => {
        // The chart step only teaches what the shaded areas mean; it advances on Next.
        const handsOn = step.target !== "#chartSupplyDemand";
        expect({
          index,
          handsOn,
          continuesOnTap:
            isGatedStep(step) ||
            (!!step.continueOnClick && step.continueOnClick === step.target),
        }).toEqual({ index, handsOn, continuesOnTap: handsOn });
      });
  });

  it("opens the first mission without navigation, building or speed controls", () => {
    const [first] = TUTORIALS[0].tutorialSteps!;
    expect(first.hideUi).toEqual(
      expect.arrayContaining(["speed", "facilityActions"]),
    );
    const capstone = TUTORIALS[0].tutorialSteps!.find((step) => step.capstone)!;
    expect(capstone.hideUi ?? []).not.toContain("speed");
  });
});

describe("authored starting fleets", () => {
  it("starts every facility with time in service", () => {
    SCENARIOS.filter((scenario) => scenario.id < 106).forEach((scenario) => {
      scenario.facilities.forEach((facility) => {
        expect(facility.initialAgeYears).toBeGreaterThan(0);
      });

      scenario.tutorialSteps?.forEach((step) => {
        step.capstone?.checkpoint?.facilities?.forEach((facility) => {
          expect(facility.initialAgeYears).toBeGreaterThan(0);
        });
      });
    });
  });

  it("only labels starting facilities whose fleet icon still resolves", () => {
    // The fleet draws each plant's icon from its name, and a label replaces that name. Only
    // Uranium falls back to the Nuclear artwork, so any other label needs an image of its own.
    const images = path.resolve(__dirname, "../../public/images");
    const missing = SCENARIOS.flatMap((scenario) =>
      [
        ...scenario.facilities,
        ...(scenario.tutorialSteps || []).flatMap(
          (step) => step.capstone?.checkpoint?.facilities || [],
        ),
      ]
        .filter(({ fuel, label }) => label && fuel !== "Uranium")
        .map(({ label }) => `${label!.toLowerCase()}.svg`)
        .filter((icon) => !fs.existsSync(path.join(images, icon)))
        .map((icon) => `${scenario.name}: ${icon}`),
    );
    expect(missing).toEqual([]);
  });

  it("keeps researched municipal and Austin-scale portfolio anchors exact", () => {
    const manassas = getScenario(106)!;
    const austin = getScenario(107)!;

    expect(manassas).toMatchObject({
      startingYear: 2020,
      durationMonths: 192,
      startingCustomers: 16_500,
      ownership: "Public",
      dollarsPerkWh: 0.1,
      minimumCustomerRetention: 0.9,
    });
    expect(manassas.location).toMatchObject({
      id: "Manassas",
      admin: "VA",
      timeZone: "America/New_York",
    });
    expect(manassas.loadAdditions).toEqual([
      expect.objectContaining({
        startsYear: 2026,
        peakW: 100_000_000,
        loadFactor: 0.9,
        demandType: "Data Centers",
      }),
    ]);
    expect(manassas.facilities).toEqual([
      expect.objectContaining({
        name: "Natural Gas Peaker",
        peakW: 75_000_000,
      }),
      expect.objectContaining({ fuel: "Oil", peakW: 55_000_000 }),
    ]);

    expect(austin).toMatchObject({
      startingYear: 2017,
      durationMonths: 84,
      startingCustomers: 472_701,
      ownership: "Public",
      dollarsPerkWh: 0.09,
    });
    expect(austin.location).toMatchObject({
      id: "Austin",
      admin: "TX",
      timeZone: "America/Chicago",
    });
    expect([austin.summary, austin.threat].join(" ")).not.toMatch(
      /ERCOT|PPA|portfolio/i,
    );
    expect(
      austin.facilities.reduce(
        (total, facility) => total + (facility.peakW || 0),
        0,
      ),
    ).toBe(3_827_000_000);
    expect(
      austin.facilities.map((facility) => ({
        technology: facility.name ?? facility.fuel,
        peakW: facility.peakW,
      })),
    ).toEqual([
      { technology: "Natural Gas CC", peakW: 1_497_000_000 },
      { technology: "Coal", peakW: 700_000_000 },
      { technology: "Uranium", peakW: 430_000_000 },
      { technology: "Wind", peakW: 1_200_000_000 },
    ]);
  });

  it("names the gas technology of every starting gas plant", () => {
    // A fuel-only search silently takes whichever gas plant the catalog lists first
    const fleets = [...SCENARIOS, DEFAULT_CUSTOM_SCENARIO].flatMap(
      (scenario) => scenario.facilities,
    );
    const gas = fleets.filter(
      (facility) =>
        facility.fuel === "Natural Gas" ||
        facility.name?.startsWith("Natural Gas"),
    );
    expect(gas.length).toBeGreaterThan(0);
    gas.forEach((facility) => {
      expect(["Natural Gas Peaker", "Natural Gas CC"]).toContain(facility.name);
      // Kept alongside the name for readers of the authored fleet, such as the debrief
      expect(facility.fuel).toBe("Natural Gas");
    });
  });

  it("authors distinct heatwave and generation-loss resilience challenges", () => {
    const heatwave = getScenario(108)!;
    const trip = getScenario(110)!;

    expect(heatwave).toMatchObject({
      name: "Heatwave + Drought",
      locationId: "Madrid",
      startingDemandScale: 0.73,
    });
    expect(heatwave.icon).toBe("heatwave-drought");
    expect(
      heatwave.facilities.map((facility) => facility.fuel || facility.name),
    ).toEqual(
      expect.arrayContaining(["Uranium", "Hydro", "Sun", "Wind", "Battery"]),
    );
    expect(trip).toMatchObject({
      name: "Sudden Nuclear Shutdown",
      icon: "sudden-nuclear-trip",
    });
    expect(
      trip.facilities.find(
        (facility) => facility.label === "Grand Nuclear Unit",
      ),
    ).toMatchObject({ fuel: "Uranium", peakW: 500_000_000 });
  });

  it("starts the wildfire mission with a pivotal operational import route", () => {
    const wildfire = getScenario(111)!;
    expect(wildfire).toMatchObject({
      name: "Wildfire Emergency",
      locationId: "LA",
      startingYear: 2022,
      startingInterties: ["california-north"],
      intertiesEnabled: true,
    });
    expect(wildfire.threat).toMatch(/intertie.*90%/i);
    expect(wildfire.facilities[0]).toMatchObject({
      name: "Natural Gas CC",
      peakW: 12000000,
    });
  });

  it("makes every plant in the aging coal fleet at least 20 years old", () => {
    const endOfEra = SCENARIOS.find(
      (scenario) => scenario.name === "The End of an Era",
    )!;

    endOfEra.facilities.forEach((facility) => {
      expect(facility.initialAgeYears).toBeGreaterThanOrEqual(20);
    });
  });
});

// The mission list card and the game details subtitle show the same sentence, so a scenario is
// described once. What the player is scored on lives in its objectives, not in a second blurb.
describe("scenario descriptions", () => {
  const described = SCENARIOS.filter((scenario) => !scenario.tutorialSteps);
  const sentences = (text: string) =>
    text
      .split(/(?<=[.?!])\s+/)
      .map((sentence) => sentence.trim().toLowerCase())
      .filter(Boolean);

  it("gives every scenario one description of its own", () => {
    SCENARIOS.forEach((scenario) => {
      expect([scenario.name, scenario.summary?.trim()]).toEqual([
        scenario.name,
        expect.stringMatching(/\S/),
      ]);
    });
    expect(new Set(described.map((scenario) => scenario.summary)).size).toBe(
      described.length,
    );
  });

  it("keeps each description short enough for a list card", () => {
    // A situation and what to do about it: two sentences at most
    described.forEach((scenario) => {
      expect([
        scenario.name,
        sentences(scenario.summary!).length <= 2,
        scenario.summary!.length <= 100,
      ]).toEqual([scenario.name, true, true]);
    });
  });

  it("flags a risk the description does not already state", () => {
    described.forEach((scenario) => {
      expect([scenario.name, scenario.threat?.trim()]).toEqual([
        scenario.name,
        expect.stringMatching(/\S/),
      ]);
      const stated = new Set(sentences(scenario.summary!));
      expect([
        scenario.name,
        sentences(scenario.threat!).filter((sentence) => stated.has(sentence)),
      ]).toEqual([scenario.name, []]);
    });
  });
});
