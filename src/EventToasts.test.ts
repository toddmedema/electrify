import { eventToastForUpdate, startEventToasts } from "./EventToasts";
import type { AppStore } from "./Store";
import { requestEvidence, snackbarOpen } from "./reducers/UI";
import type {
  ActiveWorldEventType,
  GameEventType,
  GameType,
  SpeedType,
} from "./Types";

let nextId = 1;
function event(fields: Partial<GameEventType>): GameEventType {
  return {
    id: nextId++,
    kind: "WORLD_EVENT",
    label: "Jan 2020",
    message: "Something happened",
    ...fields,
  };
}

function game(
  eventLog: GameEventType[],
  minute: number,
  speed: SpeedType = "FAST",
  inGame = true,
): GameType {
  return {
    eventLog,
    date: { minute },
    speed,
    inGame,
    facilities: [],
    worldEvents: { active: [], checkedKeys: [], occurrences: [] },
  } as unknown as GameType;
}

describe("event toasts", () => {
  const history = [event({ message: "Old news", importance: "NOTABLE" })];
  const before = game(history, 100);

  it("toasts notable news without claiming the clock stopped", () => {
    const crossover = event({
      kind: "FUEL_CROSSOVER",
      importance: "NOTABLE",
      message: "Natural Gas is now more expensive than Coal",
    });
    expect(
      eventToastForUpdate(before, game([crossover, ...history], 101)),
    ).toEqual({
      message: "Natural Gas is now more expensive than Coal",
      paused: false,
      eventId: crossover.id,
    });
  });

  it("names the event that paused the game, whatever its importance", () => {
    const ends = event({ importance: "ROUTINE", title: "Gas boom ends" });
    expect(
      eventToastForUpdate(before, game([ends, ...history], 101, "PAUSED")),
    ).toEqual({
      message: "Paused: Gas boom ends",
      paused: true,
      eventId: ends.id,
    });
  });

  it("leads with the most important of several and counts the rest", () => {
    const notable = event({ importance: "NOTABLE", title: "Plant advice" });
    const critical = event({ importance: "CRITICAL", title: "Hail damage" });
    expect(
      eventToastForUpdate(
        before,
        game([critical, notable, ...history], 101, "PAUSED"),
      ),
    ).toEqual({
      message: "Paused: Hail damage (+1 more)",
      paused: true,
      eventId: critical.id,
    });
  });

  it("routes a grid-wide heatwave to its story entry even when it derates mapped plants", () => {
    const eventKey = "story:108:heatwave-drought:heatwave-month-1";
    const heatwave = event({
      importance: "NOTABLE",
      concept: "weather",
      title: "Heatwave begins",
      storyPhaseKey: eventKey,
    });
    const current = game([heatwave, ...history], 101, "PAUSED");
    current.facilities = [{ id: 10, fuel: "Hydro" }] as GameType["facilities"];
    current.worldEvents.occurrences = [
      {
        key: eventKey,
        definitionId: "heatwave-drought:heatwave-month-1",
        startsMinute: 101,
        endsMinute: 200,
        attributes: {},
        effects: {
          temperatureOffsetC: 4,
          outputMultipliersByFuel: { Hydro: 0.5 },
        },
      } as ActiveWorldEventType,
    ];
    let listener: (() => void) | undefined;
    let state = {
      game: before,
      settings: {},
      ui: { evidenceRunId: 7 },
      card: { name: "FACILITIES" },
    };
    const getState = () => state;
    const actions: unknown[] = [];
    const dispatch = (action: unknown): void => {
      if (typeof action === "function") action(dispatch, getState);
      else actions.push(action);
    };
    startEventToasts({
      getState,
      dispatch,
      subscribe: (callback: () => void) => {
        listener = callback;
        return () => undefined;
      },
    } as unknown as AppStore);
    state = { ...state, game: current };
    listener?.();

    const offer = actions.find(snackbarOpen.match);
    expect(offer?.payload).toMatchObject({
      message: "Paused: Heatwave begins",
      actionLabel: "View event",
      resumeSpeed: "FAST",
    });
    if (typeof offer?.payload !== "object") throw new Error("No notice");
    offer.payload.action?.({} as React.MouseEvent<HTMLElement>);
    expect(actions).toContainEqual(
      requestEvidence({
        card: "EVENTS",
        eventKey,
        eventId: heatwave.id,
      }),
    );
  });

  it("targets all struck plants from the grouped hail occurrence", () => {
    const hail = event({
      importance: "CRITICAL",
      concept: "severeWeather",
      title: "Hail damage",
      storyPhaseKey: "weather-hail:Denver:1",
    });
    const current = game([hail, ...history], 101, "PAUSED");
    current.facilities = [
      { id: 10 },
      { id: 11 },
      { id: 12, minuteCreated: 101 },
      { id: 99 },
    ] as GameType["facilities"];
    current.worldEvents = {
      active: [],
      checkedKeys: [],
      occurrences: [10, 11, 12].map((id): ActiveWorldEventType => ({
        key: `${hail.storyPhaseKey}:f${id}`,
        definitionId: "weather-hail",
        startsMinute: 100,
        endsMinute: 200,
        attributes: { eventKey: hail.storyPhaseKey! },
        effects: { facilityOutputMultipliersById: { [id]: 0.5 } },
      })),
    };
    expect(eventToastForUpdate(before, current)).toMatchObject({
      message: "Paused: Hail damage",
      mapFocus: { facilityIds: [10, 11] },
    });
  });

  it("targets the new wildfire's ignition site", () => {
    const wildfire = event({
      importance: "NOTABLE",
      concept: "severeWeather",
      title: "Wildfire",
    });
    const current = game([wildfire, ...history], 101);
    current.territoryWeather = {
      dryness: 0.8,
      fires: [
        {
          startsMinute: 90,
          tiles: [{ tileId: "champlain:site-1", ignitesMinute: 90 }],
        },
        {
          startsMinute: 101,
          tiles: [
            { tileId: "champlain:site-8", ignitesMinute: 101 },
            { tileId: "champlain:site-9", ignitesMinute: 221 },
          ],
        },
      ],
    };
    expect(eventToastForUpdate(before, current)).toMatchObject({
      mapFocus: { tileId: "champlain:site-8" },
    });
  });

  it("centers the wildfire mission's outage on the fire it lights", () => {
    const outage = event({
      importance: "CRITICAL",
      concept: "danger",
      title: "Northern intertie limited to 4 MW",
      storyPhaseKey: "story:111:wildfire-intertie:outage",
    });
    const current = game([outage, ...history], 101, "PAUSED");
    current.scenarioId = 111;
    current.worldEvents = {
      active: [],
      checkedKeys: [],
      occurrences: [
        {
          key: outage.storyPhaseKey!,
          definitionId: "wildfire-intertie:outage",
          startsMinute: 101,
          endsMinute: 301,
          attributes: {},
          effects: {},
        } as unknown as ActiveWorldEventType,
      ],
    };
    // Without a map fire the outage has no place to show, so the toast shows the whole grid.
    expect(eventToastForUpdate(before, current)).toMatchObject({
      message: "Paused: Northern intertie limited to 4 MW",
      mapFocus: {},
    });
    current.territoryWeather = {
      dryness: 0.9,
      fires: [
        {
          startsMinute: 101,
          tiles: [{ tileId: "frontier:1:-4", ignitesMinute: 101 }],
        },
      ],
    };
    expect(eventToastForUpdate(before, current)?.mapFocus).toEqual({
      tileId: "frontier:1:-4",
    });
    // An imported arc with the same ids, or a community copy, is not this scenario's fire.
    expect(
      eventToastForUpdate(before, { ...current, scenarioId: 116 })?.mapFocus,
    ).toEqual({});
    expect(
      eventToastForUpdate(before, {
        ...current,
        scenarioId: 999,
        customScenario: {},
      } as unknown as GameType)?.mapFocus,
    ).toEqual({});
  });

  it("uses the affected fuels in an authored freeze and can show the entire grid", () => {
    const freeze = event({
      importance: "CRITICAL",
      concept: "blackout",
      storyPhaseKey: "story:107:texas-deep-freeze:uri",
    });
    const current = game([freeze, ...history], 101, "PAUSED");
    current.facilities = [
      { id: 10, fuel: "Natural Gas" },
      { id: 11, fuel: "Sun" },
    ] as GameType["facilities"];
    current.worldEvents = {
      active: [],
      checkedKeys: [],
      occurrences: [
        {
          key: freeze.storyPhaseKey!,
          definitionId: "texas-deep-freeze:uri",
          startsMinute: 101,
          endsMinute: 200,
          attributes: {},
          effects: {
            winterizationOutputMultipliersByFuel: { "Natural Gas": 0.5 },
          },
        },
      ],
    };
    expect(eventToastForUpdate(before, current)?.mapFocus).toEqual({
      facilityIds: [10],
    });
    expect(
      eventToastForUpdate(before, { ...current, facilities: [] })?.mapFocus,
    ).toEqual({});
  });

  it("leaves a commissioning pause to its dedicated notice, not a second Events toast", () => {
    const completion = event({
      kind: "CONSTRUCTION",
      message: "Construction complete: Solar, 400MW",
      actionTarget: { card: "FACILITIES", facilityId: 3 },
    });
    const current = game([completion, ...history], 101, "PAUSED");
    expect(eventToastForUpdate(before, current, true)).toBeUndefined();
    const blackout = event({ kind: "BLACKOUT", importance: "CRITICAL" });
    const restored = event({ kind: "BLACKOUT_OVER" });
    expect(
      eventToastForUpdate(
        before,
        { ...current, eventLog: [restored, blackout, completion, ...history] },
        true,
      ),
    ).toBeUndefined();
    expect(eventToastForUpdate(before, current)?.mapFocus).toEqual({
      flashFacilityId: 3,
    });
    const freeze = event({ importance: "CRITICAL", message: "Freeze warning" });
    expect(
      eventToastForUpdate(
        before,
        { ...current, eventLog: [freeze, completion, ...history] },
        true,
      ),
    ).toEqual({
      message: "Paused: Freeze warning",
      paused: true,
      eventId: freeze.id,
    });
  });

  it("leaves routine and unranked news to the Events pane", () => {
    const price = event({ kind: "FUEL_PRICE", message: "Coal up 20%" });
    const routine = event({ importance: "ROUTINE", title: "Drift" });
    expect(
      eventToastForUpdate(before, game([routine, price, ...history], 101)),
    ).toBeUndefined();
  });

  it("ignores the player's own actions, which happen with the clock still", () => {
    const built = event({ kind: "BUILD", importance: "NOTABLE" });
    expect(
      eventToastForUpdate(before, game([built, ...history], 100)),
    ).toBeUndefined();
  });

  it("ignores the history a run arrives with", () => {
    const loaded = event({ importance: "CRITICAL", title: "Wildfire" });
    expect(
      eventToastForUpdate(
        game([], 0, "PAUSED", false),
        game([loaded, ...history], 500, "PAUSED"),
      ),
    ).toBeUndefined();
  });
});
