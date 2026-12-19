# Development workflow

## Set up and reserve a checkout

Follow the [README](../README.md#run-locally) for Node 26, Git LFS, and initial setup.
Reserve the checkout with `npm run task -- claim` before installing dependencies or editing
files, including when reusing a linked checkout. The task command works before installation.
Codex uses its chat ID automatically. Other tools can set `ELECTRIFY_TASK_ID` or pass an ID to
both claim and release. If the claim fails, use another checkout. After a successful claim,
run `npm ci` in a fresh checkout and whenever the lockfile changes. Reuse a matching install.
Run `npm run task -- status` to see the owner and `npm run task -- release` when finished.

Agent worktrees live under the git-ignored `worktrees/` directory inside the checkout, never in
a sibling folder or a home directory, so they inherit the checkout's workspace access and never
consume a separate folder permission. Create one with `npm run task -- worktree <slug>`. Add
`--branch <name>` to name the branch, or `--base <ref>` to choose where a new branch starts; an
existing branch is checked out as it is. List worktrees with `npm run task -- worktree --list`,
and remove stale ones with `npm run task -- worktree --clean`.

Run cleanup from the main checkout: it only covers the `worktrees/` directory of the checkout it
runs in. It removes a worktree that is unclaimed, has no uncommitted changes and has not been
touched in over 48 hours, along with its ignored files, such as `.env.local`. It keeps a detached
worktree whose commits are on no branch or tag, and never deletes branches.

Creation, claims and cleanup briefly lock a linked checkout using an empty sibling directory
named `.<checkout-name>.electrify-lock`. If a command reports a busy checkout, retry
after the other command finishes. If an interrupted command left a lock behind,
confirm that no creation, claim or cleanup is running before using `rmdir` on that exact empty
lock directory. When a sandbox blocks sibling writes, the claim stages its owner in
`.tmp/task-<uuid>` and checks for the lock before publishing. Cleanup skips a checkout
while that staging directory exists.

Claims persist across commands and interrupted chats. To recover an abandoned
checkout, first confirm that its task has finished, then run
`npm run task -- release <recorded-task-id>`. This only removes ownership metadata;
it never resets, cleans, switches, or deletes source files. Claims are cooperative:
arbitrary editors and Git commands can still change files. The check runner's
before/after source fingerprint continues to reject validation of changing source.

## Choose local checks

Before tests, builds, or browser checks in a fresh worktree, run `npm run check:assets`.
For Git LFS pointers, try `git lfs checkout` and then `git lfs pull`. Restore missing files or
stage intentional deletions and renames. Integrated checks run the preflight for
asset-dependent gates.

- For prose-only Markdown edits, review the text and run `git diff --check`.
- For one Jest suite, use `npm run test:once -- <name>`. Plain `npm test` starts an interactive
  watch process. Covered Jest runs skip `*.sim.test.ts` and `*.sim.test.tsx` suites. Run them
  without coverage with `npm run test:sim`.
- For simulation and reducer changes, run the owning regression test and `npm run sim -- --all`.
  Use the [simulator guide](../src/testing/README.md) to reproduce a single scenario or strategy.
- For Firestore rules changes, run `npm run test:rules` with Java 21.
- For broader changes, run `npm run check` or `npm run check:ci`. The latter adds production
  renderer builds, the browser matrix, multiplayer and controller journeys, and performance gates.
  Use `npm run check -- --help` for current gate IDs and `npm run check -- --steps lint,tests`
  for a partial retry. Use [verified resume](#resume-verified-validation) to reuse previous passes.
- Run checks that exercise affected behavior when changing scripts, configuration, or executable
  examples. Broaden coverage for shared simulation, save, co-op, build, or workflow changes.

Format the files you edit. If your editor does not format on save, run
`npx prettier --write <files>` before checking. `npm run fix` runs lint autofixes and formatting.
Review the resulting diff. The npm scripts in [package.json](../package.json) are the command reference.

## Heavy work and ports

Local check, build, Jest, browser, simulation, benchmark and typecheck commands share three
machine-wide validation slots. Participating commands take the next available slot in queue
order. Nested commands inherit a verified parent reservation. Older checkouts still respect
the capacity limit and adopt queue ordering when updated. Use the npm entry points for
development validation.

Run `npm run task -- queue` from any checkout for a read-only snapshot of slot holders,
waiting commands in admission order, and standalone preview ports. Entries include the command,
checkout, task (when supplied), PID and age in milliseconds since the request. Queue positions
start at one. A cancelled or dead waiter gives up its place.

Top-level commands check the installation against the lockfile before entering the queue and
recheck dependencies after a wait. A stale installation fails with an `npm ci` instruction.
Electron's pristine lazy-download state is valid. An installed runtime must match its lockfile.

Browser/check commands print their reserved `E2E_PORT`. An explicit port must be available.
A standalone `npm start` keeps its port and checkout while serving. Startup and each webpack
rebuild acquire a validation slot, including asynchronous TypeScript checking. Completed
compilations release it while the HTTP server continues listening. Stop a preview when
finished with it. A preview inside a browser test shares the test command's reservation.

Local Jest checks default to at most four workers. Set `ELECTRIFY_CHECK_WORKERS` only for a
measured need. Let running tests finish. Verify which checkout a preview serves before reusing it.

After verifying a PR is merged, obsolete work from that PR can be stopped once its checkout, head,
process tree, and the absence of later unmerged work are confirmed. Prefer graceful shutdown and
normal reservation cleanup. Remove stale reservations only after confirming that the owner and
its process group are gone. Leave other tasks' listeners, work, and leases alone.

Reservations track processes, not elapsed-time limits. A live long-running check
is never evicted for being slow. Dead owners can be recovered, and nested command
lifetimes and cancellation are covered by child-process tests.

## Evidence and hosted CI

Before pushing, run the local checks that exercise the affected paths and their callers.
Record those results in the PR. Hosted CI supplies full-suite validation on each update.
Compare the tested source and artifact when local and hosted outcomes differ. Follow the
[CI evidence guide](ci-performance.md#reliability-evidence) to account for merge checkouts,
first attempts, retries, and runner conditions.

Run `npm run check:prepush` after committing and before pushing a PR. It compares
`HEAD` with the merge base of `origin/master` and runs `npm run site:check` when
site inputs or generated pages changed. Pass the PR's base ref after `--` for a
different target. If the check finds stale metadata, use the actual authored
date when regenerating the pages.

### Test coverage decisions

Prefer a test that exercises the real boundary to one that restates an implementation detail.
Consolidate duplicate setup when the combined case still reaches each behavior being checked.
Retain independent coverage for save and import safety, deterministic simulation and platform math,
and native or transport boundaries. Prove new regression checks against the failing behavior.
The [verification skill](../.agents/skills/verify-electrify/SKILL.md) describes how to pick that evidence.

[Earlier test audits and pruning decisions](https://github.com/toddmedema/electrify/blob/ba98179753c4c5ccc9a63534bc90fd4b9f82b595/docs/test-suite-audit.md)
record the original inventories and CI investigations.

### Merging to master

The [Protect master ruleset](https://github.com/toddmedema/electrify/rules/528373)
requires GitHub Actions' `check` on a branch that includes the current `master`.
Keep feature branches in flight in parallel. When several are ready, merge one
at a time and update the next candidate to the new base before relying on its
checks. Routine merges use the ruleset with its empty bypass list.

`check` requires every build and test worker to succeed (`scripts/ci/require-workers.js`).
One case is not a failure: a native build that GitHub never gave a runner, usually macOS
arm64 during a capacity shortage. That job ends cancelled (`abandoned` in the `needs` context) with no runner and no steps, so
nothing ran. It stays grey, `check` goes green, and a warning plus the step summary name
the build that was not verified. A build that started and then failed, timed out or was
cancelled still fails `check`, and so does every other worker.

The macOS job is the only arm64 run of the replica transcript. When a change touches
simulation math or `src/helpers/Libm.ts`, rerun the failed jobs
(`gh run rerun <run-id> --failed`) to get that evidence before merging.

### PR monitor survey

`node scripts/dev/pr-triage.js --repo toddmedema/electrify` prints one compact JSON
snapshot of every open PR. It fetches only metadata: head/base commits, mergeability,
failed/pending head checks, and opaque GraphQL feedback IDs/update times from `toddmedema` and
CodeRabbit. It includes unresolved outdated threads for the monitor to assess;
resolved threads are omitted. Every relevant connection is paginated, and UNKNOWN
mergeability is retried once. Errors exit nonzero and never produce a clean result.

The helper is read-only. The monitor keeps its existing durable ledger, worker
ownership, three-attempt budget per unresolved issue, and body-on-demand feedback
assessment. A dispatched comment is not automatically handled, and an agent's
own push does not renew its attempt budget. The helper does not decide which
feedback is actionable or run repairs.

An installed monitor should load the helper from the current remote `master`,
using a temporary file when its checkout is on another branch. Use that copy for the
shared monitor. Treat an API or helper error as a failed survey, preserve the ledger, and
report the error.

### Checks before a repair push

For a CI failure, start with `npm run ci:failures -- <PR>` and the failing job's trace. For
every confirmed bug, retain a test that proves it. Add a case or strengthen an existing one when
coverage misses the bug. If a current case already fails for the right reason, keep it rather than
duplicating it. Commit the test before the fix, then run the same assertion with the same data,
seed, timeout, and device or runtime on the broken and fixed revisions. Do this before broad
validation. Preserve downstream assertions as well as the original failure signal.

For a hosted-only failure or one you can't reproduce, keep test coverage where feasible. Record
what you tried, why it's not red proof, and the exact hosted or manual check that can establish
the fix. A skip, setup error, or unrelated failure is not red. A one-off diagnostic isn't
regression coverage. Pure integration and non-product changes don't need invented product tests.

Commit the candidate, refresh the PR's actual target ref, and run `npm run check:repair`
with that ref. Select the owning tests, failed gates and affected callers:

```sh
npm run check:repair -- --base origin/master \
  --suite src/desktop/Input.test.tsx \
  --case 'controller:deck-800-light:e2e/steam-input.spec.ts:semantic actions play, build, adjust pricing, inspect charts and save at 125% interface scale'
```

Each run requires a clean candidate containing the resolved base and holds one local reservation.
It checks browser selections, runs the selected Jest and simulation cases or suites, builds only
the required renderers, and runs the selected browser cases with retries disabled. These focused
checks must pass before broad gates. A wrong selection, zero executed tests, or an entirely skipped
suite stops the run. The full gates reuse renderer builds only if their inputs and artifacts still
match. `--resume` also allows reuse of other verified gates; focused tests always run.

Repeat `--suite`, `--jest-case`, `--gate`, or `--case` to cover affected callers. Use
`--jest-case '<src/test-file>:<exact full test name>'` to run a single Jest case. A
`.sim.test.ts` or `.sim.test.tsx` file uses the simulation runner with the same test filter. For
a red covered Jest gate, include `--gate tests`. For prose-only changes, use the
[local Markdown checks](#choose-local-checks).

- **Web UI, setup or fixtures.** Select the failed file, project and exact Playwright title with
  the `web` runner to use the PR matrix, including its reduced motion. Use `web-all` for a case
  outside the matrix against the production web build; that run does not force reduced motion.
  Include desktop and 390 px for changed UI flows or layouts, plus 360 px when minimum-width
  behavior can change.
- **Map, motion, focus or controller.** Add the `controller` runner for affected Deck and TV
  journeys on the production desktop renderer. A workspace change can affect Map-to-Fleet chart
  focus and menu Escape. Shared motion changes can also affect pointer reorder and the TV
  couch forecast in both seats. Cover reduced motion and full motion where both behaviors
  matter.
- **Save, co-op or simulation.** Add affected `multiplayer`, `crossplay` and `crossplay-web`
  cases. Cover save and resume and an older compatible checkpoint when compatibility changes.
  For reducer changes, first select the exact deterministic case that covers the bug, with its
  original seed and fixtures. When the change also needs the broad simulation CLI check, add
  `--simulation` (runs `npm run sim -- --all`).
- **Repairs spanning shared runtime boundaries.** Add `--full` for the complete local
  `check:ci` profile, such as a repair touching both map startup and multiplayer persistence.
  Keep any affected cases outside that profile, including cross-play. Use `--resume` to reuse
  only check-gate evidence that the existing check runner verifies. Packaged Electron window
  tests stay in hosted CI.

**Record red and green proof.** The first command runs only the selected reproduction and prints
a receipt if the intended assertion fails. Keep the unchanged test and fixtures when committing the
fix. The second command verifies the receipt and runs the same case before starting broad checks.
Use the exact Jest test name, including any parent `describe` names, and a stable fragment of the
failure message from that test:

```sh
sim_case='src/reducers/OfficialScenarioExecution.sim.test.tsx:exact full test name'
npm run check:repair -- --base origin/master --jest-case "$sim_case" \
  --reproduce 'stable fragment of the relevant assertion message'
# Commit the fix on top, leaving the regression case and its setup unchanged.
npm run check:repair -- --base origin/master --jest-case "$sim_case" \
  --proof .tmp/repair-EXAMPLE/jest-1/repro.json --full
```

For Playwright, put the relevant assertion in a named step and attach the completion marker
immediately after it, so skipping the step body can't count as green:

```ts
await test.step("caption clears the header", async () => {
  expect(captionTop).toBeGreaterThanOrEqual(headerBottom);
  await test.info().attach("repair-proof:caption clears the header", {
    body: "passed",
    contentType: "text/plain",
  });
});
```

```sh
browser_case='web:mobile-360px:e2e/tutorial-map.spec.ts:exact existing test title'
npm run check:repair -- --base origin/master --case "$browser_case" \
  --reproduce 'caption clears the header'
# Commit the fix on top, leaving the regression case and its setup unchanged.
npm run check:repair -- --base origin/master --case "$browser_case" \
  --proof .tmp/repair-EXAMPLE/1/repro.json --full
```

Keep `results.json` beside its receipt and repeat `--proof` for separate reproductions.
`--visual-repro` is an alias for browser proof. A receipt ties the result to the broken ancestor,
test sources, snapshots, standard fixture folders, and runtime. Keep any external fixtures
unchanged too. Review intended snapshot updates separately instead of using them as proof.

Red evidence isn't a validation pass. The supervised harness does not load a candidate-installed
parser when it needs to inspect async Jest source frames. If it rejects that receipt, keep the
direct red evidence and give the supervised runner the same exact green `--jest-case` without
`--proof`. If a test uses another runner, or Jest can't tie an async error to the test body, run
the exact test on both revisions before broad checks and record the commands and assertion results
in the PR. Include the candidate, base, outcomes, and remaining hosted-only checks. Hosted CI
runs the full suite after the repair push.

### Validation evidence

Run `npm run check -- --status` to inspect the latest recorded local run without
claiming the checkout, reserving a validation slot, checking installation/assets,
or running generators or gates. Add `--json` for structured output, or pass a
report path: `npm run check -- --status .tmp/check-runs/<run>/report.json --json`.
Use `npm run --silent check -- --status --json` when piping JSON to another tool.
The newest run directory is selected by its timestamped name; an empty or broken
newest run reports unavailable evidence instead of falling back to an older pass.
Unavailable or inconsistent reports exit nonzero. Reports are replaced atomically;
older partial writes are treated as unavailable after one bounded read.

Status shows recorded scope, gate states, execution/reuse counts, source/runtime
provenance, timings, available evidence paths and failed-gate retry commands.
Every result is historical: status does not compare the current source, verify
environment/artifacts/evidence contents, or decide whether a gate can be reused.
Queued commands have no report yet, and owner liveness is unknown; even a report
marked `running` can belong to an abandoned command. Inspection never reruns checks
or authorizes skipping required gates. Use `--resume` for verified reuse decisions.
The existing `--report <report.json>` source-comparison summary remains available.

Check reports retain separate `timing.queueMs` and `timing.executionMs` values.
The complete hosted run covers all required gates, coverage thresholds, viewport
projects, diagnostic retries and flake rejection. Local reports describe the checks
selected for the change.

GitHub Actions keeps its existing isolated jobs and full/trimmed dependency
profiles. It bypasses local coordination and full-install preflight; its existing
dependency checks remain. Native workers still suppress generators when adopting
verified shared build artifacts. Packaged Electron window tests remain CI-only.

The same Test Code workflow also runs on `master` pushes to populate trusted Jest
transform caches for new PRs. A running master seed finishes even if another merge
arrives. Unit, simulation and multiplayer save-advance transforms have separate
caches; cached transforms never replace test execution.

Hosted browser, multiplayer and controller journeys retain the failing
attempt's action trace and failure screenshot, including when a retry passes.

Set `REVIEW_SCREENSHOT_DIR`
to collect optional review captures as well; test/viewport subdirectories prevent
collisions. The layout and interaction assertions run in either mode.

Multiplayer save advancement keeps one lazy CRA/Jest helper per Playwright worker.
Every request reloads simulation data, restores its own UI-created save and runs
the original advancement assertions. To compare it with the one-shot CLI on the
same save, run `node scripts/ci/benchmark-world-advance.js <native-world.json>
<month>`. The benchmark reserves the local validation slot, alternates three rounds
of nine requests per mode, and requires identical output checkpoint hashes.

## PR screenshots

Try the local preview first. Start `npm start` in the claimed checkout, then run:

```sh
npm run shot -- --scenario 103 --view map --viewports 1280,390 --clip '#appbar'
```

If this fails, `npm run shot:doctor` tests loopback binding and HTTP, a headless Chromium
capture, and the GitHub CLI attachment flag and repository API independently. It doesn't
publish anything or test write access. A missing browser needs `npx playwright install chromium`
on a machine that can download it. If only GitHub is blocked, keep the local captures.

### Local Codex sessions

For a trusted local CLI session, install the optional [screenshot profile](../scripts/dev/electrify-shots.config.toml)
once, then start Codex from the repo with that profile. Check an existing profile before replacing it.

```sh
cp -n scripts/dev/electrify-shots.config.toml "${CODEX_HOME:-$HOME/.codex}/electrify-shots.config.toml"
codex --profile electrify-shots
```

The profile uses Codex CLI 0.167.0 syntax. It keeps workspace-write and enables the network proxy for loopback and listed GitHub
hosts. It doesn't change other sessions or override managed policy. Install dependencies
and Chromium before switching profiles. If a download redirects to a blocked storage host,
use the connector instead of allowing arbitrary domains. Run the doctor inside the new
session. macOS can still deny Chromium startup even when loopback works. Use the hosted path
immediately if the session can't launch a browser, bind locally, or change profiles.

### Hosted capture

Use [PR screenshots](../.github/workflows/review-shots.yml) with the **run ID** of the PR's
Test Code workflow as `after`. For comparisons, add the Test Code run for the base revision as
`before`. The job refuses a run from another workflow or one built from a fork, because a
fork's `web-renderer` bundle is the contributor's code, and it checks every run before it
downloads any. It records each run's head SHA in the job summary and `builds.json`; confirm
that SHA is the revision you mean. The build job uploads the artifact before the test shards
finish and keeps it for two days. If it expired, rerun the matching build and verify its SHA.
Never substitute a different revision.

Pass one JSON string as the `request` input through Actions → PR screenshots → Run workflow,
`workflow_call`, or the CLI. Replace the example IDs with the two run IDs.

```sh
gh workflow run review-shots.yml -f request='{"before":50251850173,"after":50405284881,"scenario":103,"view":"map","clip":"#appbar","delay":1500}'
gh run list --workflow review-shots.yml --limit 5
gh run download CAPTURE_RUN_ID --pattern 'review-shots-*' --dir .tmp/review
```

If the CLI is offline and the GitHub connector can't dispatch, create a commit from the trusted
base containing just that JSON in `.github/shot-request.json`. Create a new
`review-shots/<pr>-<unique-suffix>` branch pointing to the commit. The push triggers the
same job. Keep the request off the PR branch. Find the push run by commit SHA and download
its artifact through the connector. Remove the disposable branch when possible.
If the connector returns only a ZIP reference, open it in a connected workspace that can
read the archive. A successful capture alone does not verify the images or attach them.

The job serves each downloaded build on an isolated loopback port and runs `npm run shot`.
Use the same options as the local command, choosing from `scenario`, `view`, `url` (an app
route such as `/`), `clip`, `theme`, `viewports` and `delay`. Defaults are 1280 and 390 px
in light mode. Limit each build to six width/theme pairs. Use only public game states.
Runs start fresh games, so weather and financial figures may differ. A clip must exist on
both builds. Omit it when a control moved outside its old container.

### Attach the results

The seven-day artifact contains the request and PNGs named by revision, viewport and theme.
Inspect each PNG for the intended state, legibility, sensitive data and errors. Embed only
reviewed images, with clear before and after labels. Use `gh pr edit PR --attach FILE` per
image or supply the matching relative image paths in a body file with repeated `--attach`
flags. Preserve the rest of the description. If CLI uploads are blocked, use the GitHub
connector to put only the approved PNGs on a separate review branch and embed commit-pinned
raw image links in the PR. Keep that commit reachable. Avoid expiring artifact links in the
description. Read back the PR to verify the links, then remove temporary local captures.

## Browser checks

Run the affected specs for UI flows or layouts. Search `e2e/` for the old controls and reuse
`e2e/layout.ts` helpers. Make sure the run reaches new assertions, including when an earlier
assertion also fails on the base branch. Use desktop and 390 px for UI flows and layout, and
add 360 px when minimum-width behavior can change.

```sh
ELECTRIFY_E2E_ALL_SPECS=1 npm run test:e2e -- <spec> --project=desktop-chromium --project=mobile-390px
```

In PowerShell, set `$env:ELECTRIFY_E2E_ALL_SPECS = '1'` before running the npm command.
The flag removes local project filters and preserves each test's runtime requirements.
Use `--list` to confirm which tests a project selects. The [CI configuration](../e2e/ci.playwright.config.ts)
still owns the production selection and reuses the [viewport profiles](../e2e/browser-projects.ts).
`npm run check:ci -- --steps browser --resume` verifies the web-build prerequisite and runs the CI matrix.
For a supported web spec outside that matrix, build the web app and use the production
reproduction command:

```sh
npm run build
ELECTRIFY_E2E_ALL_SPECS=1 npm run test:e2e:production -- <spec> --project=desktop-chromium
```

To time tests against an already hosted web build, set `E2E_BASE_URL` with `npm run test:e2e`.
The npm test commands reserve a port. Set an unused `E2E_PORT` for repeat runs if needed.

Keep routine local validation windowless. Use headless Chromium and the windowless
`test:desktop:native` unit suite. Use `npm run test:desktop -- --headed` locally only at the
user's explicit request because packaged Electron opens native windows and takes keyboard focus.
Avoid `--headed`, `--debug`, `--ui`, `PWDEBUG`, and `desktop:start` during routine checks.

## Resume verified validation

After fixing a failed check, run `npm run check:ci -- --resume` to account for every integrated
gate. Failed or invalidated gates execute. Unchanged passing gates can reuse retained evidence.
Omit `--resume` to execute every selected gate fresh. Hosted CI always executes normally, even if `--resume` is supplied.

The report marks each gate as `executed` or `reused`. Reused gates name their source
report in `reusedFrom`; their logs and structured reports are copied and verified
in the new run. A completed failed run can contribute its valid passes. Running
or source-invalidated runs cannot. Missing or altered evidence forces execution.

Keys include file contents and inventory, the command and environment, runtime and
worker settings, dependency metadata, local CRA environment files, and generated
inputs. Unknown files remain shared inputs. Known test-only changes can spare
unrelated simulation and build work, but imported test helpers remain dependencies;
uncertain imports fall back to the broader input set. A small set of existing
tooling loaders has audited, content-pinned targets; editing those loaders revokes
their exception. Staging or
committing unchanged bytes does not invalidate evidence.

Local integrated checks build web and desktop into separate directories under
`.tmp/check-builds/`. Build inventories and contents are verified before reuse;
missing or changed artifacts also invalidate dependent bundle/browser evidence.
Reused artifacts retain their original build version and provenance. Standalone
build commands and hosted CI keep their existing `build/` default.

Compatibility/icon inputs are generated before the check snapshot. Changes to ignored
behavior inputs, including local environment files, invalidate a run just like tracked
source changes. Cache reuse never authorizes a partial run to claim full coverage.

For isolated runner measurements, manually dispatch Test Code with
`benchmark-work=true`. After ordinary suites finish, the CPU worker compares cold and
restored transforms, the desktop worker compares one-shot and persistent save
advancement, and browser shard 1 captures review images at all three CI widths.
The reports are in `diagnostics-cpu-attempt-<attempt>`,
`diagnostics-desktop-attempt-<attempt>`, and `diagnostics-browser-1-attempt-<attempt>`.
