# Headless simulation

Plays the game without a browser, then checks that the economy behaved lawfully. A 20 year
scenario runs in about half a second, so a change to the simulation can be sanity checked in
seconds instead of by clicking through the UI in real time.

```sh
npm run sim -- --all
```

```
  SCENARIO                  MONTHS   OUTCOME              CASH      UNSERVED  INVARIANTS
  ------------------------- -------- -------------------- --------- --------- ----------
  Carbon Fee                144      bankrupt @ month 54  $-1M      0.3%      ok
  The Shale Boom            240      bankrupt @ month 104 $-1M      0.7%      ok
  Paradise                  144      bankrupt @ month 43  $-3M      0.1%      ok
  ...
  All scenarios hold every invariant.
```

Every scenario in one sweep, one line each. Then drill into one:

```sh
npm run sim -- --scenario 103 --strategy keepUp
```

which prints a month by month table (customers, demand, supplied, unserved, cash, net worth,
profit, emissions), the number of recorded player actions, totals for the run, the fleet it
finished with, and any invariant violations. Outcomes match the real game: completed, bankrupt,
or fired after three consecutive months below 90% supplied (95% on CEO difficulty),
or when a required scenario objective is decided against the company.
`npm run sim -- --help` lists the flags; `--list` shows the scenario ids.
One explicit storage decision can be exercised with, for example,
`--build Battery --build-mwh 800 --finance`; generator builds use `--build-mw`.
Pass `--without-stories` to run the same playthrough as an authored-effects control, and
`--without-hazards` to switch off hail and extreme cold (`weatherHazardsEnabled: false` in
`runSimulation`). When hazards fire, the totals add a "Weather hazards" line: storms, facility
hits, repair costs, cold snaps and derated plant-months. `WeatherHazardBalance.sim.test.tsx` runs a
solar-and-gas fleet for twenty years at Denver, Dallas, SF, PIT and Reykjavik and bounds the
storm counts; `reducers/WeatherHazard.test.tsx` covers onset, repair costs, repair, retrofits,
save/resume.

Story balance uses the checked-in seeds 1–20 across all six scored scenarios and five
difficulties, running the same UI-legal playbooks as the CEO economics tests with authored effects
disabled and enabled:

```sh
npm run sim -- --matrix
```

Each cell records outcome month, unserved share, ending cash, generation mix, phase keys,
onset-selected facility IDs, and resolved effects (`--full` prints the records). A failure-rate
gate is only calculated when at least 12 baseline seeds complete; otherwise the cell reports
`INSUFFICIENT COVERAGE` instead of a misleading percentage. The story run may fail no more than
25% of those otherwise-successful seeds.

The forecast performance gate is independently reproducible:

```sh
npm run sim -- --benchmark-stories
```

It compares median warmed 20-year hourly Shale forecasts with scheduled story resolution disabled
and enabled across a ten-facility fleet, a reasonable worst case for normal play. It fails above a
15% regression.

`--year` and `--location` play an authored scenario somewhere or somewhen else, which is the
only way to exercise a start past the recorded weather from the command line:

```sh
npm run sim -- --scenario 103 --year 2080 --months 240 --strategy keepUp
```

Both come back as a custom game rather than the scenario they started from, because that is what
they are: `initGame` resolves an authored id straight back out of `SCENARIOS`, so an edited copy
handed over under its original id would have its edits silently dropped.

`--year` re-quotes cash, the market's baseline rate, and the carbon fee from the scenario's
starting era into the requested era using the projected fuel trend (`inEraMoney`). Years at
or before 2020 share a base era; moving between them or keeping the same year preserves exact
amounts. Moving forward or backward across projected eras uses their escalation ratio and
rounds to two significant figures. This keeps future starts from paying escalated fuel prices
against historical revenue, without escalating a recent scenario's money twice. The market's
baseline rate is the exception before 2020: `inEraRate` follows EIA's recorded U.S. average
retail price there, so a 2020 scenario moved to 1980 opens at 1980's rates rather than 2020's.
`--location` alone leaves money unchanged. An explicit `--rate` is the player's rate, applied
at face value after initialization; the competing market's baseline still follows the era.

## Validate and simulate a JSON mod

```sh
npm run mods:validate -- docs/mods/examples/two-dry-years.json --explain
npm run sim -- --mod docs/mods/examples/two-dry-years.json --responses responses.json
npm run sim -- --mod docs/mods/examples/two-dry-years.json --free-fallback --seeds 1,2 --difficulties Employee,Manager
```

Validation checks every difficulty. Errors exit nonzero; warnings alone do not.
`--explain` adds resolved setup, dates, effects, goals and imported IDs. Add `--json`
for one machine-readable report on stdout. The game's **Author report** shows the
same information.

`--mod` defaults to the package's seed. It cannot be combined with `--scenario`,
`--year`, `--location`, `--all` or `--matrix`. `--seeds` and `--difficulties` allow up
to 20 combinations. A shortened `--months` run reports `inProgress`. Output includes
seed, difficulty, package/runtime digests, reached choices, goal results, outcome
and invariant violations.

Packages with choices require `--responses` or `--free-fallback`. A responses file
can contain authored and imported choice references:

```json
{
  "responses": [
    { "choiceId": "grid-bond", "optionId": "accept" },
    { "arc": 106, "choiceId": "connection", "optionId": "phased" }
  ]
}
```

Use IDs from the package's author report. Unknown choices/options and duplicate
answers are errors. Reached choices without answers fail unless `--free-fallback`
selects their free options; each fallback is printed. Valid answers that the run
never reaches produce warnings. Ordinary simulations keep their free-response bot.

For a reserve purchase, add `--build-priority reserve` to move the new facility
behind the existing fleet through the normal dispatch actions. The default keeps
the game's purchase position. This flag requires `--build`; rejected cash
purchases leave existing priorities unchanged.

For **Bridge the maintenance gap**, save this as `responses.json`:

```json
{ "responses": [{ "choiceId": "overhaul-schedule", "optionId": "accelerate" }] }
```

Then run the paid route with a financed reserve and a $0.12/kWh rate:

```sh
npm run sim -- --mod docs/mods/examples/bridge-the-maintenance-gap.json --responses responses.json --build Oil --build-mw 50 --finance --build-priority reserve --rate 0.12 --seeds 609,610 --difficulties Employee,Manager
```

Change `optionId` to `standard` to try the funded, longer outage with the same
reserve plan. `--free-fallback` also selects that option when no answer is supplied.

See the [authoring guide](../../docs/mods/authoring.md) and
[example packages](../../docs/mods/examples/README.md) for building mods. Load
simulation data before calling a resolver directly in a test; the CLI handles this
automatically.

Regenerate authoring references with `npm run mods:schema`, `npm run mods:recipes`
and `npm run mods:arcs`; add `-- --check` to detect drift. For maximum-content
benchmarks, use `npm run perf:bench -- --mods --runs 1 --json` and follow the
[performance plan](../../docs/perf-plan.md).

## What it checks

The point is not the numbers, it's the **invariants** -- rules the economy must obey no matter
what the balance looks like. They run on every tick of every simulated month, and each violation
reports the game time it happened and the values involved, so a broken run points at a line of
code rather than a vibe.

|                     |                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Finite values       | No `NaN` or `Infinity` reaches any tick or monthly field. `NaN` propagates silently through the whole economy, so this is the one that catches the most                                                                                                                                                                                          |
| Signs               | Supply, demand, customers, stored energy, revenue and every expense stay non-negative; demand stays positive. Cash and net worth may go negative, by design                                                                                                                                                                                      |
| Cash continuity     | Within a month, cash moves by exactly the tick's own revenue minus its recorded expenses, allowing for loan principal, which is spent but not recorded on the tick                                                                                                                                                                               |
| Energy conservation | Stored energy moves by exactly what the storage fleet charged or discharged. Storage cannot invent electricity                                                                                                                                                                                                                                   |
| Fleet bounds        | Generators output between 0 and their rated power, storage stays within its rated power and capacity, construction time never goes negative, loan balances stay between 0 and the original amount                                                                                                                                                |
| Supply accounting   | Gross generation plus storage discharge and imports, minus grid-side charging and exports, equals `supplyW`                                                                                                                                                                                                                                      |
| Trade               | Imports plus exports never exceed the built lines' weather-adjusted rating, a tick never imports and exports at once, imports and exports are paid for exactly when they flow, and imports never exceed independently allocated neighbor supply times archetype availability; multiple paths share each market's supply and export-demand budget |
| Monthly totals      | Billed supply never exceeds demand, and every total is finite                                                                                                                                                                                                                                                                                    |
| Weather hazards     | Each month, new hail and cold derates stay within (0, 1], hail only hits operating solar and charges exactly its repair cost, cold only derates gas plants rated warmer than the month's minimum, and gas price spikes are at least 1x                                                                                                           |

`Simulation.test.tsx` asserts these invariants and determinism as part of `npm test`.
`SimulationEconomics*.sim.test.tsx` cover difficulty, player strategies, price competition, and
economic identities; the CEO matrix is split across several of these files only so it runs in
parallel. Tests in one file that need the same playthrough can share it through
`runSimulationOnce` in `SimulationTestHelpers.ts`. `PublicUtilitySimulation.sim.test.tsx` covers the researched public utilities.
Keeping these independent groups in separate files lets Jest run the long simulations in parallel.
Suites named `*.sim.test.tsx` run through `npm run test:sim`, without coverage, in their own CI job;
`npm run test:ci` skips them.

The CEO matrix retains complete winning playbooks and multiple seeds. Decision-count and category
targets in `DecisionBenchmarks.ts` measure those internal playbooks only; they never determine a
player's outcome. `helpers/MeaningfulDecisions.test.ts` checks action accounting, while
`ScenarioChoiceBalance.sim.test.tsx` checks physical economic outcomes and customer retention.

Customer program balance coverage lives in `PolicyBalance.sim.test.tsx`. The simulator accepts
`initialPrograms: { efficiency: "On", solar: "On" }` and schedules each through the real
reducer for month two; `scheduledActions` can start a program later. The matrix compares Off,
efficiency-only, solar-only, combined, and a late efficiency start through a full 48-month
build-out in Data Center Boom, Deep Freeze, and Load Shedding, including every cash/energy
invariant, no bankruptcy, and zero spending after completion; a mild San Francisco run checks that
efficiency still saves something where little load is weather-driven. Paradise is excluded
because its starting fleet goes bankrupt before a build-out can finish.

Programs are sized by starting served customers (`programCustomers`, the market size over
`CUSTOMER_MARKET_MULTIPLIER`) times demand scale. Efficiency costs a flat total per customer.
Rooftop rebates pay 15% of `residentialSolarCostPerW` for the installation year, so they are
several times dearer in the early-2000s scenarios. Both use start-year dollars carried forward by
inflation, like facility costs. Adoption is allocated once at the month boundary and recorded as a
cohort in `installs`; its actual cost is spread across that month's ticks. Efficiency savings
follow the heating and cooling share of demand and each cohort fades from year 10 to year 20;
rooftop output uses `getSolarOutputFactor` with a rooftop derate. `Invariants.tsx` bounds both
against the eligible home and business load and checks that finished build-outs never spend.
These automated tradeoff checks do not replace the issue's proposed first-time-player playtest.

`createGame` is exported for tests that want a realistic mid-game state without running a whole
simulation -- `reducers/BuildFacility.test.tsx` uses it to check what building actually does.

To confirm the checks still bite, break something on purpose -- halve the energy storage
discharges, or drop a term from the cash calculation -- and watch the suite name the tick it
first went wrong.

## How it works

`Simulator.tsx` drives the game's real reducer. It sets a game up the way a real playthrough does
(`start`, then `delta` for difficulty, then `initGame`), then calls `tickState` in a loop instead
of the `tick` action, which paces itself off `performance.now()` and `setTimeout`. Nothing is
reimplemented: if the reducer is wrong, the simulation is wrong in the same way, which is the
entire point.

It runs under CRA's jest because the reducer needs TypeScript, JSX and a DOM. `npm run sim` shells
out to jest pointed at `SimCli.tsx`, which is named so CRA's default `testMatch` ignores it and
`npm test` stays free of simulation output.

Jest injects `Math` into its module scope through `extraGlobals` to avoid repeated VM global
lookups in the simulation loops. This uses the same Math object and leaves the seeded formulas,
coverage instrumentation, and scenario sweep intact. UI tests that only need a played-game fixture
can call the real `tickState` on a mutable state and freeze it once before rendering. Tests of Redux
dispatch or Immer draft behavior must still exercise those paths.

## Things worth knowing before you change this

- **`Simulator` imports `Store` even though it drives the reducer directly.** The game reducer
  dispatches follow-up actions of its own -- the tick timer, the construction complete snackbar,
  the end of game dialogs -- and reaches them through `StoreRegistry`, which needs a store to have
  been created. `ImportOrder.test.tsx` guards the module graph that makes this safe from any entry
  point; it used to be that loading `Game` before `Store` crashed on startup.
- **The first month is recorded on the first tick.** `previousMonth` starts empty, so a rollover
  fires immediately and a 144 month run reports 145 months. That is the real game's behavior, and
  the extra entry summarizes a full generated day, not a single tick.
- **Weather and fuel projections use the seed beyond their recorded windows.** The calibrated
  weather window is 1980-2019 and fuel prices cover 1975-2019. Newer weather rows remain on
  disk but are outside that calibrated window. Recorded weather and fuel agree across seeds;
  other seeded systems, including story scheduling, can differ during historical runs.
- **A month rollover is not one simulation step.** It regenerates the timeline and pre-rolls four
  more frames against the same tick. Anything measured by diffing consecutive ticks has to skip
  rollovers, which is why the cash and energy checks only run within a month.
- **`getFuelPricesPerMBTU` throws a clear error if no prices are loaded**, and `getWeather`
  throws. Any non-browser entry point has to call `loadSimData` first.

## Intertie archetypes

Each neighbouring market's archetype (`src/data/IntertieArchetypes.ts`) sets when it can spare
power and what it costs. The table below records the original archetype calibration before utility access allocations
were separated from wire size. It describes the relative roles, not current deliverable MW:
current outlooks apply the independent supply allocation and physical line constraint, so
upgrading a wire need not improve its import room. See `docs/intertie-balance.md` for the
scenario portfolio measurements.

| Archetype      | Typical year | At your peak (Intern / CEO) | Median premium | Role                                  |
| -------------- | -----------: | --------------------------: | -------------: | ------------------------------------- |
| Large pool     |          92% |                   83% / 83% |            +$1 | Most energy, cheapest on average      |
| Stored hydro   |          88% |                   90% / 90% |            +$3 | Best at peak and low-emission         |
| Steady plants  |          89% |                   86% / 86% |            +$5 | Dependable at peak, narrow, dearer    |
| Shares peaks   |          89% |                   76% / 62% |           +$10 | Plenty of room, weak at peak, exports |
| Seasonal hydro |          79% |                   80% / 80% |            +$2 | Cheap in snowmelt, dry-year risk      |
| Monsoon hydro  |          77% |                   68% / 68% |            +$2 | Cheap after the rains, dry-season gap |
| Wind surplus   |          75% |                   58% / 58% |            +$3 | Cheapest overnight, calm-spell risk   |
| Solar surplus  |          67% |                   69% / 69% |            +$5 | Cheap midday, dear evenings           |

A neighbour that shares your peaks follows `loadStress` (heating and cooling load, full from 34°C
and from -7°C), while every other archetype follows the extreme-weather `gridStress` (38°C and
-20°C). Using extreme weather for peak sharers left the difficulty's `peakSharingImportLoss`
invisible outside desert and tropical cities.

## Time-triggered scenario choices

Add a definition to `src/data/ScenarioChoices.ts`: a unique persisted `id`, scenario ID,
zero-based trigger month, prompt, and options with stable IDs, outcome copy and difficulty-based
upfront costs. Include a free option so a player with no cash can still choose. Definitions are
presented in array order when several are due. No UI or reducer wiring is needed.

Use `description` for consequences shown before commitment, `upfrontGrant` for a one-time
company contribution, and `loadAdditions` to replace an authored connection schedule. Grants
are booked as company revenue, never as a plant's electricity sales. Multiple load additions
with the same demand type should share a label because Insights groups them into one series.

The shared modal blocks navigation and dismissal; the reducer blocks the clock until an explicit
response is accepted. Selecting closes the prompt and leaves play paused so the player can inspect
the result before resuming. Saves retain unanswered prompts and accepted answers.

Accepted choices are story occurrences with the definition ID as their key and
`attributes.choice` as the option ID. Future `WorldEvents` phase descriptions and previews can
read these through `context.occurrences` to branch narrative and effects. Winterization is permanent facility state; its bulk scenario response starts ordinary retrofits and does not itself grant protection.
The forecast cache includes occurrence attributes, so an answer refreshes future effects.
Costs are charged once and retained as operating expenses through reforecasting.

The headless baseline bot explicitly selects the first free option. Add focused reducer tests
for each consequential branch, including future effects and save continuation.
Pass `scenarioResponses: { [decisionId]: optionId }` to select a specific branch in a simulation;
an invalid or unaffordable response throws instead of leaving the bot stuck at the prompt.
Wildfire Emergency now uses ordinary construction and dispatch decisions rather than a scenario
response or standing preparedness program. See [the intertie mission design](../../docs/wildfire-intertie.md).
See [the scenario choice balance report](SCENARIO_CHOICE_BALANCE.md) for the reproducible
Data Center and Deep Freeze win/loss matrix and price rationale.

## Model references

- [Demand](../../docs/demand-model.md) explains how customer types and weather shape load.
- [Facility economics](../../docs/facilities-economics.md) and
  [construction emissions](../../docs/construction-emissions.md) explain facility inputs and their sources.
- [Hydro sites](../../docs/hydro-sites.md) covers site selection, input sources, and catalogue regeneration.
- [Intertie trends](../../docs/intertie-trends.md) and [intertie balance](../../docs/intertie-balance.md)
  explain trade inputs and the scenario assumptions that use them.
- [Run compatibility](../../docs/run-compatibility.md) explains which edits affect saved-run identity.
