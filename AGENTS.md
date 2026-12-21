# Working in Electrify

This is a React 18 / Redux Toolkit / TypeScript electricity-market game built with Create React
App. Keep changes focused: the simulation is deliberately centralized and many authored data
files are large, so broad rewrites create expensive review diffs. This file is the only agent
guide. Do not add a `CLAUDE.md`.

## Start here

- Use Node 26 and reserve the checkout with `npm run task -- claim` before editing. Use a
  separate worktree if another task has claimed this one. Agent worktrees live in the git-ignored
  `worktrees/` directory: create one with `npm run task -- worktree <slug>`, list them with
  `npm run task -- worktree --list`, and remove stale ones with
  `npm run task -- worktree --clean`. When finished, release the claim with
  `npm run task -- release`. See the [development workflow](docs/development-workflow.md) for
  setup, task IDs, and recovery.
- Choose local checks for the changed behavior and its callers. Follow the
  [development workflow](docs/development-workflow.md#choose-local-checks) for asset preflight,
  formatting, targeted checks, and prepush verification. It covers headless
  [browser checks](docs/development-workflow.md#browser-checks) and
  [verified resume](docs/development-workflow.md#resume-verified-validation).
- Start performance work from [the performance checks](docs/perf-plan.md). When changing game
  economics, use the [simulation commands](src/testing/README.md).

## Verification design

For behavior changes and new guardrails, use the repo-local
[verify-electrify skill](.agents/skills/verify-electrify/SKILL.md) to choose the contract
and demonstrate that its check catches a violation. Prefer types, owning APIs, lint rules,
and behavioral tests over adding instructions here.

## Agent efficiency

Every turn re-reads the whole conversation, so many small turns and large images cost the most.

- Batch independent lookups: several `rg -n` or `sed -n` calls in one command, or parallel tool
  calls, instead of one lookup per turn.
- Prefer DOM text, computed styles and test assertions to screenshots. When you need an image, use
  `npm run shot` (see `npm run shot -- --help`). It captures headless, device-scale-1 PNGs from
  this checkout's `npm start` server by default. Use `--local` to build without a server.
  Use `--clip <selector>` to capture one component.
- Look at each image once; do not reopen unchanged screenshots after later edits.
- For any task that uses subagents, follow the [multi-agent-work skill](.agents/skills/multi-agent-work/SKILL.md):
  give subagents focused checks and let the integrating agent own validation of the combined change.

For each confirmed bug, keep a regression test that would catch it again. Add a test, strengthen
an existing one, or reuse one that already proves the bug. Before broad validation, run the same
test on the broken revision and the fix, using the same fixture, seed, and project. Record the
actual assertion that failed and then passed. If a local reproduction isn't possible, say why
and name the hosted or manual check that can prove the fix. A skipped test or setup failure
doesn't count. See [repair verification](docs/development-workflow.md#checks-before-a-repair-push).

## Run compatibility manifest

`src/data/RunCompatibility.json` is a generated, git-ignored identity of the game reducer's
runtime dependency graph and shipped data. Type-only, comment, and formatting changes leave
official-run compatibility intact. Co-op also tracks its transport, workers, checkpoint code and
their runtime dependencies. The npm entry points for `start`, `build`, `test*`, `sim`, and `typecheck` regenerate the manifest. Never
commit or merge it. Run `npm run compatibility:generate` by hand only if your editor needs the
missing file. See [run compatibility](docs/run-compatibility.md) for scope.

## Agent updates

- In chat, lead with what changed, what's blocked, or what you need from Todd. Default to 1–3
  sentences. Use plain verbs and contractions. Put test inventories, commands, and screenshots in
  the PR; in chat, keep the evidence or caveat that changes the next decision.
- In PRs, say what changes for players or maintainers, then what passed, failed, or is still
  pending. Keep commands, results, and required screenshots under their own headings. Never
  compress “not run,” “failed,” and “pending” into “verified.”
- Before sending, cut the setup and anything that repeats the result. Keep the exact label, number,
  or caveat if it helps the reader act. Follow a request for more detail.

Examples:

- Progress: “Build now reopens on phones without losing focus. I'm checking reduced motion.”
- Blocked: “The build passed, but I couldn't run the browser checks locally. Hosted CI is still
  running.”
- PR summary: “Tutorials now start on the 3D map. All seven passed on desktop and at both phone
  widths. See Verification for the commands and results.”

## Pull requests

- After required local checks pass, create or update the PR and report remote CI's current status;
  monitor it to completion only when asked to monitor, merge, or deliver green CI.
- When CI fails, run `npm run ci:failures` or `npm run ci:failures -- <pr>` for failed jobs,
  gates, tests, assertion excerpts, and local reproduction commands. Reproduce the failure, fix
  the cause, rerun the matching gate, push, and report status. Never weaken a test, raise a ceiling
  or rebaseline just to get green; when a change intentionally moves a ceiling, explain the move in
  the PR.
- If a failure is unrelated to your change (also fails on `master`, or a known flake that passes on
  retry), rerun only the failed jobs once with `gh run rerun <run-id> --failed`; if it fails again,
  or after three fix attempts, stop and report the failing test, evidence and diagnosis instead of
  retrying further.
- Merge the base again when needed for conflicts or relevant changes, rather than restarting
  validation for every unrelated base commit. Stop temporary preview servers when finished.
- Stage explicit task files and inspect `git diff --cached` before committing; leave unrelated
  edits, generated hook configuration, scratch tests, and review artifacts out of the PR.
- For user-visible UI work with design choices, share the first usable interaction in chat before
  final QA: a reproducible game state, desktop and mobile when the layout reflows, a short clip
  when motion matters. Call out open design decisions and continue routine verification while
  feedback is pending.
- When opening a pull request with user-visible UI changes, capture 1–3 screenshots of the finished
  interface with `npm run shot` (small, clipped captures at each width and theme) and embed them in
  the description; choose views that clearly show the change, including both desktop and mobile when
  responsive behavior is relevant.
- Review screenshots before uploading: exclude sensitive or user-specific data, transient errors,
  debug UI, and unrelated windows. Keep them in a temporary location and use GitHub CLI 2.99 or
  newer to upload them with `gh pr create --attach`, `gh pr edit --attach`, or
  `gh pr comment --attach`. Remove the files after a successful upload. Non-UI changes do not need
  screenshots. If capture or upload fails, say so in the PR and chat.

## Repository map

- `src/Store.tsx` assembles the `card`, `game`, `settings`, `ui`, and `user` slices. Use the typed
  hooks it exports in function components.
- `src/reducers/Game.tsx` owns the `game` slice and its actions. The simulation they call lives in
  `src/engine/`; pure calculations belong in `src/helpers/`, and authored scenarios, facilities,
  economics, weather, and stories belong in `src/data/`.
- `src/engine/` is the simulation as plain functions over game state. It must not import the store,
  reducers, `LiveClock`, React, or components (lint enforces this), so workers, co-op, forecasts and
  `src/testing/Simulator.tsx` can load it. `Tick.ts` orders a tick, `MonthClose.ts` closes and opens
  months, `Dispatch*.ts` clears supply, `Accounting.ts` and `Loans.ts` settle money, and
  `Forecast.ts` and `Previews.ts` replay private copies for projections. New code imports from
  `src/engine/` directly; `Game.tsx` only re-exports names that existing callers still use.
  Engine changes follow the reducer rule under "Changes that span files".
- `src/reducers/GameActions.tsx` intentionally breaks reducer import cycles. Put cross-slice game
  action creators there instead of importing `Game.tsx` from another slice.
- `src/Types.tsx` is the canonical domain model and `src/Constants.tsx` holds shared simulation
  constants. Search both before introducing another local shape or magic number.
- Facilities are exclusive generator/storage unions (`FacilityOperatingType`,
  `FacilityShoppingType`): a field only one side declares reads as `T | undefined` on the union.
  Narrow with `isStorage` instead of casting. Key maps by the domain union (`FuelNameType`,
  `DifficultyType`) rather than `string`.
- `src/components/views/` contains screens with adjacent `*Container.tsx` Redux wiring; reusable
  UI and charts live in `src/components/base/`. `Compositor.tsx` selects the current screen from
  card-navigation state.
- Incompatible save structure or meaning changes increment the version in `src/SaveSchema.ts`.
  Validate decoded current-format payloads before use. Cover malformed and unsupported rejection,
  current-format round trips and deterministic resumed simulation (`docs/saves.md`).
- `src/testing/Simulator.tsx` drives the real reducer, not a second model. Add economic invariants
  to `src/testing/Invariants.tsx`; do not duplicate game formulas in the simulator.
- See the [simulation reference links](src/testing/README.md#model-references) for domain
  assumptions and data provenance.
- Several files are large: `app.scss`, `engine/Dispatch.ts`, `views/Insights.tsx`,
  `data/WorldEvents.tsx`, `data/TransmissionProfiles.ts`, `data/Scenarios.tsx`, and `Types.tsx`.
  Search them for the symbol you need and read that range instead of loading the whole file.

## Changes that span files

- A new facility usually touches `Types.tsx`, `data/Facilities.tsx`, build UI, icons under
  `public/images/`, and focused facility/simulation tests.
- A new scenario or story belongs in `data/Scenarios.tsx` or `data/WorldEvents.tsx` and should add
  deterministic tests. Keep scenario IDs unique and update their references when changing them.
- Generate weather binaries and `public/data/weather/index.json` using the
  [weather and assets guide](docs/weather-and-assets.md#add-a-city-to-play-in). Keep the encoder
  aligned with `src/data/WeatherBinary.tsx`.
- Static images and audio are tracked with Git LFS. Do not replace them with pointer text or assume
  a successful JS build proves those assets were fetched.
- Reducer changes should have a reducer/helper test and should run `npm run sim -- --all`. UI flow,
  responsive layout, or tutorial changes may also need a Playwright spec.

## Interface design

Before UI work, read and follow the [interface design guidance](docs/interface-design.md). It
covers action hierarchy, spacing and control heights, palette and contrast, reflow down to 360 px,
and accessible labels for controls and charts.

## Player-facing writing

Whenever you add or change words players see, even inside a code change, use the
[player-facing writing skill](.agents/skills/player-facing-writing/SKILL.md).

## Task guidance skills

Read the matching skill before starting.

- [Public-site writing](.agents/skills/public-site-writing/SKILL.md) for website copy.
- [Scenario writing](.agents/skills/scenario-writing/SKILL.md) for scenario, event, and story text.
- [Icon design](.agents/skills/icon-design/SKILL.md) for scenario and facility icons.

## Guardrails

- Keep seeded simulation paths deterministic. Use the seed helpers in `src/helpers/Math.tsx`, not
  ambient randomness, for any simulation outcome. Raise powers with `pow` from
  `src/helpers/Pow.ts`: `Math.pow` and `**` round differently on Windows than on Linux CI. Take
  `exp`, `log`, `sin` and other transcendentals from `src/helpers/Libm.ts`: `Math`'s round
  differently on arm64 than on x86-64.
- Load simulation data before calling weather or fuel-price helpers from a non-browser entry point;
  the simulator does this through `loadSimData`.
- Keep the simulation independent of the live window. `LiveClock` delivers tick effects for its
  own store. `reducers/ImportOrder.test.tsx` protects startup and detached simulation.
- Treat `public/data/`, large media, and generated output as artifacts. Prefer changing their source
  or generator, and avoid formatting or rewriting them incidentally.
