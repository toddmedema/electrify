# Test-suite audit

The wildfire-specific keep decisions below describe the system at audit time. The later
[intertie mission redesign](wildfire-intertie.md) retires those smoke and preparedness suites
and replaces them with route-limit, save/import, seeded balance and three-width browser checks.

## CI failure review, October 22, 2026

The latest 100 pull-request workflow runs, from October 16–22, contained 69 passes,
24 failures and seven cancellations. Excluding cancellations, 26% failed. Failures
appeared on 15 of the 53 branches in that sample. These are run and branch counts,
not a count of distinct pull requests or a claim that every failure had one cause.

| Failed gate              | Runs affected | Representative evidence                                                                                                                                                                                                                                                                 |
| ------------------------ | ------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Covered unit tests       |             7 | [Wildfire PR](https://github.com/toddmedema/electrify/actions/runs/39805411120), [loading animation](https://github.com/toddmedema/electrify/actions/runs/39718943350), [Steam hardening](https://github.com/toddmedema/electrify/actions/runs/39688988001)                             |
| Packaged Electron tests  |            10 | [Native keyboard journey](https://github.com/toddmedema/electrify/actions/runs/39731522677), [quit-checkpoint fixture](https://github.com/toddmedema/electrify/actions/runs/39573431898), [Mac fullscreen transition](https://github.com/toddmedema/electrify/actions/runs/39488670840) |
| Production browser tests |             5 | [Build dialog](https://github.com/toddmedema/electrify/actions/runs/39069149669), [changed workspace navigation](https://github.com/toddmedema/electrify/actions/runs/38975988514)                                                                                                      |
| Multiplayer renderer     |             4 | [Shared speed](https://github.com/toddmedema/electrify/actions/runs/39353213733), [peer transport](https://github.com/toddmedema/electrify/actions/runs/38993990000)                                                                                                                    |
| Bundle size              |             2 | [CSS ceiling](https://github.com/toddmedema/electrify/actions/runs/38986456084)                                                                                                                                                                                                         |
| Build prerequisite       |             1 | [Missing Electron distribution](https://github.com/toddmedema/electrify/actions/runs/39642311317)                                                                                                                                                                                       |

Gate counts overlap when one run failed in several places. Required fan-in and
coverage jobs that repeated an upstream failure are not counted as extra causes.
Six of the seven covered-unit failures included a test timeout. The same Insights
zoom/pan test exceeded its 15-second deadline in five runs across four branches;
DataCenterSetup also timed out in two runs, one shared with Insights. The remaining
unit failure was a dialog-close assertion, rather than a Jest timeout.

The CI scheduler had a reproducible resource-isolation defect: it ran covered Jest
and simulations concurrently with the native renderer on one runner, while local
`check:ci` runs those heavy gates serially. In the failed wildfire run, the native
suite ran from 15:33:05–15:35:29 UTC and both Jest suites started at 15:33:48 UTC.
Insights took 165 seconds for the suite and its zoom/pan case timed out. This
overlap is a source of timing pressure that local validation did not reproduce;
the logs alone cannot attribute every timeout to CPU contention.

`platform-tests.execute` now runs each CPU and UI phase sequentially while still
attempting every planned gate after failures. Its behavioral regression failed
against the previous scheduler because three heavy phases overlapped, and passes
with a maximum of one. Platform plans, both CPU shards, browser shards, coverage
floors, native targets, worker counts and test deadlines are retained. Native
platform behavior, stale UI journeys and genuine bundle regressions require their
own fixes; serial scheduling does not make those failures disappear. Remote CI
must establish the resulting reliability under hosted-runner load.

## Follow-up: why a local pass was insufficient

This review starts from `b4afcd80`, after the scheduler fix above was merged. It
independently inspected the latest 80 workflow runs available on October 22
(October 17–22): **60 successes, 17 failures, three cancellations**. All 17 failed
runs were read through `ci:failures`; representative raw logs were also checked
because the summarizer omitted some Jest failures. Excluding cancellations,
17/77 runs failed (22%). This overlaps the earlier 100-run sample; do not add the
counts together. A later successful run does not prove that an earlier failure
was unrelated or flaky, and the logs do not establish which local command ran
against each exact pushed commit.

| Failure family       | Failed runs | Why local results could differ                                                                                                                                                       | Status on this base                                                                                                                                                                                                                                          |
| -------------------- | ----------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Covered React tests  |           7 | CI overlapped Jest, simulations and Electron; local checks serialized them. Repeated DOM queries also competed with transition timers.                                               | Scheduling is already fixed in `5a020bf6`; dialog removal is fixed in `9ffa635f`.                                                                                                                                                                            |
| Packaged Electron    |           6 | The local windowless check cannot exercise native fullscreen/focus, process teardown, or target-specific packaged bytes. Some renderer journeys were also only run through Electron. | Fullscreen readiness (`47d07a9d`), focus handoff (`f5398d69`), retained process ownership (`0ea2f73b`), runtime preparation (`27b06e4d`), target notice verification (`076059a1`), and a headless desktop keyboard journey (`9724de36`) are already present. |
| Production browser   |           3 | Some UI changes left CI journeys stale. The diagnostic tool suggested the development server, and successful retries could be hidden in the local check's output.                    | The production reproduction path and retry acceptance policy are repaired in this follow-up.                                                                                                                                                                 |
| Multiplayer renderer |           1 | CI uses the desktop production bundle; a web/dev-only check does not exercise that boundary.                                                                                         | The local multiplayer gate already builds the desktop renderer. Keep the observed speed disagreement separate from the Jest contention diagnosis.                                                                                                            |
| Build prerequisite   |           1 | A warm local Electron installation concealed a missing distribution in a clean build.                                                                                                | Explicit runtime preparation is already present.                                                                                                                                                                                                             |

The categories overlap in the Mods run, which failed both covered tests and the
native keyboard journey. Fan-in/coverage jobs repeating upstream failures are
not additional root causes. This sample contained no bundle-ceiling failure;
the earlier sample did, and a real bundle regression needs a size fix.

### What the evidence establishes

- [Insights on the wildfire PR](https://github.com/toddmedema/electrify/actions/runs/39805411120)
  exceeded 15 seconds while covered tests, simulations and Electron overlapped.
  [The scheduler-only follow-up](https://github.com/toddmedema/electrify/actions/runs/39811928114)
  passed all five jobs; the Insights suite fell from 165 to 70 seconds. A local
  isolated, instrumented zoom/pan run in this review passed in 994 ms. Isolation
  is evidence of the pressure difference, not proof of immunity to future flakes.
- [The Mods failure](https://github.com/toddmedema/electrify/actions/runs/39731522677)
  expected Settings to have focus after an arrow press that now selected Mods.
  It failed on all three native platforms. That was a stale journey, not a slow
  runner; increasing the focus timeout would never fix it. The existing headless
  desktop-bridge test now covers that same journey locally.
- [Native quit tests](https://github.com/toddmedema/electrify/actions/runs/39573431898)
  called `app.process()` after Playwright had disposed its app proxy. The fix
  retains the process before shutdown. [Fullscreen/focus failures](https://github.com/toddmedema/electrify/actions/runs/39488670840)
  likewise need native lifecycle synchronization, not longer arbitrary waits.
- [The clean build](https://github.com/toddmedema/electrify/actions/runs/39642311317)
  lacked `node_modules/electron/dist`.
  [The Windows notice mismatch](https://github.com/toddmedema/electrify/actions/runs/39653467213)
  compared Windows runtime bytes with a Linux-built manifest. These are artifact
  preparation/ownership problems, not test timing problems.
- [The browser failures](https://github.com/toddmedema/electrify/actions/runs/39065510670)
  included old dock-position/visibility expectations, while
  [another run](https://github.com/toddmedema/electrify/actions/runs/39363777755)
  recorded a chart tooltip that passed on retry. These are distinct from the
  covered-unit timeouts. The current local runner sets `CI=true`, enabling two
  retries, and discards successful command output. Playwright normally exits zero
  after a passed retry, so a local “ok Production browser” did not mean every
  attempt passed. The available history does not prove that a particular local
  validation actually retried; the acceptance defect is reproduced directly.

### Changes made by this follow-up

Production browser runs now share one configuration for the real static server,
worker policy, timeouts, retry behavior and acceptance criteria. Both hosted CI
and local `check:ci` retain two retries for diagnostics but fail if any test is
flaky. A stable test passes; a deliberately failing first attempt followed by a
successful retry returns exit code 1. This prevents an intermittent defect from
being silently reported as a clean local check. It may initially expose more red
runs; those failures require investigation, not automatic retries or relaxed gates.

`ci:failures` now retains Jest suite paths with duration suffixes/interleaved
progress, timeout messages and matcher failures. Covered-unit failures point to
the covered local gate; simulations point to their separate gate. All three
desktop-renderer spec families (multiplayer, Steam Input and mods) point to the
desktop-renderer gate. Failed and flaky browser cases point to a web production
build followed by `test:e2e:production`, which can select a spec outside the CI
smoke allowlist without starting a dev compiler. Web rebuilding comes after any
multiplayer reproduction because both editions write `build/`.

For example, with an unused task-specific `E2E_PORT` already set:

```sh
npm run build
npm run test:e2e:production -- e2e/game-workspace.spec.ts:31 --project=desktop-chromium
```

The regression tests exercise Playwright's actual resolved configurations and
exit codes. Disabling the new flaky-test policy reproduces the false-green exit
and fails the regression; restoring the old diagnostics implementation fails the
Jest and production-reproduction regressions. These checks keep the existing
browser matrix, assertions, coverage floors, simulation outputs and deadlines.

Native Electron remains a necessary CI-only boundary under the repository's
windowless-local-testing rule. A Windows local pass cannot establish macOS native
correctness. CI also tests the PR merge checkout, which can include base changes
absent from a local branch; the run's `headSha` identifies the PR head, not proof
that GitHub checked out that exact tree. None of these changes makes every CI-only
failure impossible. They remove the demonstrated hidden-retry and reproduction
mismatches while retaining the already merged resource-isolation fix.

Validation of this follow-up: the integrated `npm run check:ci` ran all 14 gates.
Thirteen passed, including the stricter production browser matrix and multiplayer.
The unchanged benchmark initially measured Immer overhead at 1.67 against its
1.63 ceiling; one isolated `npm run check -- --steps bench` rerun passed without
any source or baseline change. All 14 gates therefore have passing results, with
that benchmark retry recorded rather than described as a clean first run.

### Tooltip race and validation evidence follow-up

The first hosted run of this follow-up, [39874667124](https://github.com/toddmedema/electrify/actions/runs/39874667124),
failed the macOS production-browser gate after the 390 px dark chart tooltip passed
on retry. This was the same assertion at `facilities-production-chart.spec.ts:125`
as the earlier light-mode failure already cited above. The native macOS suite passed.
The tested merge tree matched the PR head, so neither native-only coverage nor base
drift explained this failure. Enforcing retry acceptance had exposed a known runtime
defect without repairing it.

The chart stored keyboard selection in React while uPlot independently owned cursor
visibility. A delayed compatibility `mouseleave` could reset the cursor after Home,
hiding the tooltip while the accessible description still announced its selected
point. A diagnostic against the exact hosted production artifact reproduced that
ordering after eight original-journey passes. Keyboard selection now owns cursor
position synchronously until Escape, blur, or intentional pointer input releases it.

The existing browser journey now sends `mouseleave` through real uPlot immediately
after Home and checks the visible tooltip and accessible selection. It also checks
pointer takeover, Escape, blur, and normal hover dismissal in both themes. The new
assertion failed against the original artifact at the intended keyboard-selection
assertion; it does not rely on encountering the browser's intermittent event timing.

The stricter integrated browser matrix also exposed a Build-header layout check that
sampled its animated heading and close button in separate frames. It now waits for
font and panel-animation readiness and measures the controls together. The one-pixel
alignment limit and all readability assertions remain unchanged.

The local production matrix also uses the same two browser workers as hosted CI.
A six-worker local rerun under concurrent machine load exhausted multiple unrelated
desktop test deadlines; its failures remain recorded. A configuration regression now
rejects a local/hosted worker mismatch without increasing timeouts.

Validation results are now retained instead of disappearing with a successful command:

- Local `check` invocations keep separate `.tmp/check-runs/` reports with commit/tree,
  dirty-source fingerprints, platform/Node/worker settings, commands, selected and
  unrun gates, explicit pass/fail/skip states, and complete command logs.
- Production browser and multiplayer configurations always write JSON attempt reports.
  Hosted diagnostics already archive their output directories; local checks give each
  invocation its own report, trace, and screenshot directory. Missing or invalid required
  reports fail the gate, and reruns cannot overwrite or borrow an earlier run's evidence.
- The runner compares source identities before and after execution and fails a run
  whose source fingerprint differs at completion. This guards an individual invocation;
  it does not automatically combine partial runs or certify their validity after later edits.

The reporting regressions exercise the real CLI, including a successful command's
stdout/stderr, source mutation by an otherwise successful gate, and a missing report
after an earlier successful run. The Playwright acceptance regression now reads the
persisted report and requires both the failed first attempt and successful retry to
remain available while the gate still fails. Local evidence and hosted CI completion
remain separate claims.

## Original test inventory review, October 15, 2026

Reviewed the complete tracked test inventory at master commit `0f71ec68` on October 15, 2026: **358 executable test files plus the golden-output snapshot**. Three subagents reviewed browser tests, React components, simulation/domain tests, and the remaining runtime/platform suites. The primary agent also reviewed saves, achievements, audio, native runtime, Firestore rules, CI tooling and the combined diff.

| Review area                                                                  | Original executable files |
| ---------------------------------------------------------------------------- | ------------------------: |
| Browser/Electron UI (e2e)                                                    |                        86 |
| React components                                                             |                        76 |
| Simulation, authored data, helpers, reducers and workers                     |                       139 |
| Saves, runtime, audio, achievements, native unit tests, rules and CI tooling |                        57 |
| Total                                                                        |                       358 |

Consolidations share setup for the same behavior while retaining independent boundaries. Tests were cut when they duplicated stronger coverage, asserted cosmetic implementation details, or passed without exercising their stated case. Seed/difficulty matrices, golden snapshots, cross-platform numeric checks, save/import safety and real native protocol boundaries remain. No application code, thresholds, CI matrix or golden output changed.

## Validation

All eight `npm run check` gates passed: types, lint, formatting, windowless desktop runtime, CI tooling, covered Jest, all long simulation suites, and the simulation CLI. After the final fixture refinements, types/lint/formatting passed again and all 74 SaveGame cases passed in a focused run.

Headless browser validation reconciles to **129 distinct passing cases, 22 existing project skips, and no unresolved failures** across desktop, 390 px, 320 px and foldable projects. It includes both themes and the retained equivalents of the removed browser journeys.

The initial covered-Jest baseline contained 240 suites and 2,575 cases. Its two media-only failures were Git LFS pointer files in the fresh worktree; after hydration, both unchanged asset suites passed (16 cases).

| Coverage scope          | Lines before / after | Branches before / after |
| ----------------------- | -------------------- | ----------------------- |
| All instrumented source | 82.61% / 82.61%      | 78.92% / 78.91%         |
| Helpers                 | 95.66% / 95.66%      | 90.12% / 90.12%         |
| Reducers                | 96.39% / 96.39%      | 90.19% / 90.19%         |

Function coverage is unchanged at 78.13%. The only lost statement/branch hits are one statement and two branch outcomes in LocationPicker's zero-delta wheel early return; the removed cancellation-only smoke is merged into actual wheel zoom/cancellation behavior. Coverage thresholds are unchanged.

The local native-window Electron UI suite is left to CI, as required by AGENTS.md. Windowless native unit tests are included in the full check.

## Saves, runtime and infrastructure review

Removed duplicate achievement artwork assertions remain covered by IconManifest's complete achievement manifest and on-disk path checks. Catalog/completion expectations now derive from domain IDs. Repository-policy checks were removed from Jest; their contributor requirements remain documented.

| Original file                                | Disposition and retained contract                                                                                                                                                                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `electron/display.test.cjs`                  | Retain: Native fullscreen sequencing, rollback, DPI correction, queued intent and quit-drain ownership.                                                                                                                                                                                             |
| `electron/edition-bundle.test.cjs`           | Retain: Actual lazy bundle inspection and web/desktop edition boundary.                                                                                                                                                                                                                             |
| `electron/packaging.test.cjs`                | Retain: Real ASAR bytes, LFS pointers, remote executable rejection and installed signing-hook behavior.                                                                                                                                                                                             |
| `electron/runtime.test.cjs`                  | Retain: Asset traversal/IPC origin boundary, display bounds, score validation and native save JSON limits.                                                                                                                                                                                          |
| `electron/steam-achievements.test.cjs`       | Trim: retain native/renderer catalog equality; remove fixed catalog counts and duplicate artwork checks covered by IconManifest. Completion counts derive from official IDs.                                                                                                                        |
| `electron/steam-activity.test.cjs`           | Retain: Native activity ABI/localization, privacy, lifecycle, callback shutdown and bounded event deduplication.                                                                                                                                                                                    |
| `electron/steam-dispatch.test.cjs`           | Retain: Single native callback pump, copied/freed memory, platform layouts, failures and shutdown.                                                                                                                                                                                                  |
| `electron/steam-native.test.cjs`             | Retain: Shipped symbol resolution, native leaderboard packing and shutdown pointer fences.                                                                                                                                                                                                          |
| `electron/storage.test.cjs`                  | Retain: Actual atomic file durability, profile isolation, tombstones, corruption and score queue retries.                                                                                                                                                                                           |
| `electron/test-mode.test.cjs`                | Retain: Explicit opt-in for native windows across every configured project.                                                                                                                                                                                                                         |
| `firebase/achievements.test.cjs`             | Retain: Real Firestore rules ownership, schema bounds and monotonic evidence; distinct from client mocks.                                                                                                                                                                                           |
| `scripts/ci/benchmark-config.test.js`        | Retain: Benchmark environment parity and unchanged coverage floors.                                                                                                                                                                                                                                 |
| `scripts/ci/browser-matrix.test.js`          | Retain: Actual browser/native test discovery and complete nonoverlapping sharding.                                                                                                                                                                                                                  |
| `scripts/ci/desktop-dependencies.test.js`    | Retain: Exact locked dependencies, nested/peer/platform resolutions and missing dependency failure.                                                                                                                                                                                                 |
| `scripts/ci/tooling.test.js`                 | Retain: Shard completeness, merged coverage rejection, path normalization and actual static server responses.                                                                                                                                                                                       |
| `scripts/ci/wait-native.test.js`             | Retain: Fail-closed native fan-in, partial reruns, superseded results, unavailable metadata and timeouts.                                                                                                                                                                                           |
| `scripts/ci/workflow.test.js`                | Retain: Eight-job capacity, complete CPU/browser/desktop groups, all native targets, required gates and serial phases within each worker.                                                                                                                                                           |
| `src/CloudSaveSync.test.ts`                  | Retain: Real IndexedDB reconciliation, distinct account/device causality, deletion races and dirty upload acknowledgments.                                                                                                                                                                          |
| `src/CloudSaveTransport.test.ts`             | Retain: Firebase transaction boundary, chunk limits, frozen sharing, expiry, validation and cleanup races.                                                                                                                                                                                          |
| `src/CloudSaves.test.ts`                     | Retain: Auth/network/event orchestration, explicit save intents, throttling, stale statuses and teardown.                                                                                                                                                                                           |
| `src/DesktopActivity.test.ts`                | Retain: Renderer state-to-native activity mapping, privacy, queued events and stale play-segment cancellation.                                                                                                                                                                                      |
| `src/DesktopGlobals.test.ts`                 | Retain: Native startup never initializes Firebase web transports.                                                                                                                                                                                                                                   |
| `src/DesktopLifecycle.test.tsx`              | Retain: Actual App lifecycle ownership keeps gameplay/audio paused until native focus returns.                                                                                                                                                                                                      |
| `src/DesktopSaveTransport.test.ts`           | Retain: Native library causal merging, recovery, failed writes and stale backup/deletion preservation.                                                                                                                                                                                              |
| `src/DesktopScores.test.ts`                  | Retain: Submission ordering, eventual leaderboard visibility and non-best-score rejection.                                                                                                                                                                                                          |
| `src/EventToasts.test.ts`                    | Retain: Event priority, actual pause attribution, aggregation and restored/action-history suppression.                                                                                                                                                                                              |
| `src/Globals.test.ts`                        | Consolidate: one lazy-load/pending-event case retains initialization timing, one instance, exact event payload and ordered delivery.                                                                                                                                                                |
| `src/GlobalsAuth.test.ts`                    | Strengthen: await the actual login failure result instead of assuming two microtasks suffice; credential redaction assertions remain.                                                                                                                                                               |
| `src/IconManifest.test.ts`                   | Retain: Generated manifest/current disk equality, literal and dynamic scenario/facility/achievement coverage and valid image paths.                                                                                                                                                                 |
| `src/LocalStorage.test.tsx`                  | Retain: Primitive choice round-trips/fallbacks and malformed/compact scenario-play history.                                                                                                                                                                                                         |
| `src/ManualFigures.test.ts`                  | Retain: Real LFS image bytes/dimensions, compressed deployment artifacts and authored aspect ratios.                                                                                                                                                                                                |
| `src/RepositoryHygiene.test.ts`              | Remove: directory-existence and literal CSS-radius policy checks do not exercise game behavior; contributor rules remain in AGENTS.md.                                                                                                                                                              |
| `src/SaveEncoding.test.ts`                   | Consolidate: compact-record shape and restored timeline/history now accompany the existing lossless, nonmutating commitment round-trip.                                                                                                                                                             |
| `src/SaveFile.test.tsx`                      | Retain: Real file/export boundary, blob resource cleanup, size/JSON/schema failures and custom/terminal round-trips.                                                                                                                                                                                |
| `src/SaveGame.test.tsx`                      | Consolidate: whole detached-game JSON equality subsumes the duplicate field/cash/facility round-trip. The missing monthly story-facts check now starts from a valid recorded month instead of an empty history entry, so it isolates the intended validation. Other untrusted import checks remain. |
| `src/SaveModel.test.ts`                      | Retain: Envelope identity/status/result consistency, names, Continue ordering and local/account authority stripping.                                                                                                                                                                                |
| `src/SaveRepository.test.ts`                 | Retain: Actual IndexedDB atomicity, leases/revisions, current-format validation, corruption recovery and transaction failure.                                                                                                                                                                       |
| `src/SaveSession.test.ts`                    | Retain: Writer/session orchestration, failed checkpoints, terminal outcomes, concurrent handoff/export and teardown recovery.                                                                                                                                                                       |
| `src/SaveWriterLock.test.ts`                 | Retain: Actual lock adapter token exclusion, idempotent release/reacquisition and unsupported-browser fallback.                                                                                                                                                                                     |
| `src/ScenarioUrl.test.ts`                    | Retain: Supported routing, malformed query rejection and preservation/clearing of unrelated route state.                                                                                                                                                                                            |
| `src/ServiceWorker.test.ts`                  | Retain: Executed worker fetch/message handlers, offline/error/cache lifetime and overlapping icon downloads.                                                                                                                                                                                        |
| `src/ServiceWorkerRegistration.test.ts`      | Retain: Browser registration scheduling, installed-app weather cache, reconnect and registration failures.                                                                                                                                                                                          |
| `src/achievements/Achievements.test.ts`      | Trim: catalog uniqueness and official-scenario coverage stay exhaustive; the finish-award hook runs for the first and last official IDs (December 2026 pruning pass).                                                                                                                               |
| `src/achievements/FirebaseTransport.test.ts` | Retain: Transactional retry against current remote history and stale-account/malformed-write rejection.                                                                                                                                                                                             |
| `src/achievements/Interface.test.tsx`        | Retain: Real award notifications over modals, sync retry and focused/hovered queue timer ownership.                                                                                                                                                                                                 |
| `src/achievements/Journal.test.ts`           | Retain: Durable guest/account claims, stale tabs, failed storage and quiet notification restoration.                                                                                                                                                                                                |
| `src/achievements/Progress.test.ts`          | Trim: merged completion count derives from official scenario IDs rather than a catalog-size literal.                                                                                                                                                                                                |
| `src/achievements/Runtime.test.ts`           | Retain: Live versus restored awards, account-switch races, offline retries and draining uploads.                                                                                                                                                                                                    |
| `src/audio/DesktopFeedback.test.ts`          | Retain: Trusted gesture binding, native focus, live milestones, preference changes and quit cancellation.                                                                                                                                                                                           |
| `src/audio/MenuAssets.test.ts`               | Retain: Real PCM bytes, deterministic generator agreement and audible-duration/amplitude limits.                                                                                                                                                                                                    |
| `src/audio/MenuFeedback.test.ts`             | Retain: Playback/haptics adapters, mute/gesture gates, decode cancellation, throttling and unsupported devices.                                                                                                                                                                                     |
| `src/audio/SoundEffects.test.ts`             | Retain: Finite synthesis, cooldown/coalescing, independent mute/volume and pause behavior.                                                                                                                                                                                                          |
| `src/audio/SoundEvents.test.ts`              | Retain: Semantic game-event to cue mapping and restored-history/cancellation suppression.                                                                                                                                                                                                           |
| `src/audio/ThemeManager.test.tsx`            | Retain: Shared audio clock, pause seeking, loop remainder and buffer-end fallback.                                                                                                                                                                                                                  |
| `src/desktop/AchievementObserver.test.ts`    | Retain: Native intent delivery, deduplication, durable retry and custom/transition suppression.                                                                                                                                                                                                     |

## Browser review

### Decisions and coverage mapping

- Delete `app-spacing.spec.ts`: exact 8/16 px gutters and adjacent-card gaps assert cosmetic implementation. Its useful storage metrics/review/overflow checks already run in `build-options.spec.ts` and `multiline-text.spec.ts`; manual scrolling is covered in `manual-sticky-headers.spec.ts`, event interaction in `event-interface.spec.ts`.
- Delete `pane-header-spacing.spec.ts`: exact header/status/progress-bar seam measurements are low-signal pixel coupling. Retain interactive/sticky/resizing checks in `pane-sticky-headers.spec.ts`, `pane-sizing.spec.ts`, `mission-evidence.spec.ts`; year-progress behavior/accessibility remains in `tutorial-auto-advance.spec.ts`, touch Build targets in `unified-design.spec.ts`.
- Merge `investor-objectives.spec.ts` into the existing Carbon Fee case in `victory-conditions.spec.ts`: preserve both the pregame percentage promise and the live absolute customer requirement, including pregame dialog fit, without restarting the same scenario in another suite.
- Delete `responsive-320.spec.ts`: setup/search/overflow are already exercised at 320 px in `custom-location-picker.spec.ts`; carry the hidden-keyboard-shortcuts check into `settings-responsive.spec.ts`, whose phone usability journey now covers both 320 and 390 px. Drop the incidental avatar/action overlap measurement. Merge the low-height footer case with the existing saved-game case in `main-menu.spec.ts`.
- Replace `main-menu-spacing.spec.ts` with `main-menu.spec.ts`: keep install/sound prompt independence in both themes; combine short-screen reachability with/without a save in one journey and check actual button/link reachability and non-overlap. Drop repeated exact 8 px gap/260 px width assertions and absence of obsolete promotional copy.
- In `home-motion.spec.ts`, remove exact decorative sweep timestamps, frequency, and hard-coded SVG path-coordinate alignment checks. Preserve reduced-motion enforcement, decorative aria-hidden semantics, and usable primary action. The removed animation choreography is deliberately no longer contractual.
- In `facility-row-surfaces.spec.ts`, drop the hover/transparent-child/border/shadow implementation test. Retain the storage tutorial ring/expanded-details regression; facility disclosure/drag behavior remains in `facility-drag-targets.spec.ts` and `unified-design.spec.ts`.
- Validation exposed a retained Storage tutorial setup race: clicking Build before tutorial initialization completed opened a transient catalog that was replaced by the entering game card. Wait for the real `Tap Build` objective and one settled main card before interacting; keep the ring/details assertions unchanged.
- Validation also exposed sticky-header fixture assumptions: the default chart stack can fit without scrolling, and a computed `overflow-y: auto` ancestor may have zero scroll range. Give the chart stack explicit scrollable fixture height (as the Events sibling already does), select the nearest ancestor with actual overflow, and require scrolling to advance before measuring pinning. This prevents vacuous desktop passes and exercises the short-phone outer scroller.
- In `intertie-order.spec.ts`, drop duplicate row separator/transparency and exact chevron-inset assertions; retain real keyboard and pointer/touch reordering, focus, cancellation/clock restoration, independent generator order, overflow, and minimum drag target height.
- In `ui-controls-regression.spec.ts`, drop its separate intertie dialog-geometry journey: `multiline-text.spec.ts` already opens that same intertie review in both themes across the viewport matrix and checks title/close separation, text bounds, overflow and reachable dialog actions. Keep the synthetic two-location wide-map clustering regression and target sizes.

No deleted/renamed spec was explicitly selected by CI or referenced in `.github/`, `scripts/`, `docs/`, README.md, or AGENTS.md. The CI-selected smoke/layout filenames are unchanged.

### Complete original-spec inventory

| Original file                       | Decision / reason retained                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| achievements.spec.ts                | Keep: gallery filtering/focus, actual unlock popup and persistence, empty/offline state.                                                |
| app-spacing.spec.ts                 | Remove: cosmetic spacing, redundant build/overflow checks; mapping above.                                                               |
| browser-theme.spec.ts               | Keep: shell fallback, pre-React first paint, persisted/system palette and browser chrome.                                               |
| build-options.spec.ts               | Keep: generator/storage choice, sorting/comparison, capacity/site limits, purchase and battery values across themes/viewports.          |
| challenge.spec.ts                   | Keep: invitation navigation, paused current run, actual seeded start, compatibility and input integrity.                                |
| chart-baseline.spec.ts              | Keep: actual canvas baseline opacity/color continuity across a month; not just CSS declarations.                                        |
| cloud-saves.spec.ts                 | Keep: current save validation, cloud state explanations/retry, incompatibility separation, invitation/sharing and URL cleanup.          |
| construction-controls.spec.ts       | Keep: construction pause/cancel/commissioning, motion preferences and intertie metric reflow.                                           |
| contextual-learning.spec.ts         | Keep: nested help preserves choices, sort/capacity and tutorial state; focus restoration.                                               |
| custom-location-picker.spec.ts      | Keep: real pointer/touch/search/keyboard selection, zoom/pan/pinch, viable-fleet constraints, forecast refresh and layout.              |
| customer-programs.spec.ts           | Keep: rooftop offer exploration, estimation, schedule/update/cancel and return focus.                                                   |
| data-centers.spec.ts                | Keep: landing/history, setup, guidance, geolocation denial, prepared grids, baseline comparison and researched defaults.                |
| decision-charts.spec.ts             | Keep: chart layer edits persist and bounded campaign evidence remains inspectable.                                                      |
| desktop-achievements.spec.ts        | Keep: native offline journal/relaunch and duplicate rejection, distinct from browser storage.                                           |
| desktop-feedback.spec.ts            | Keep: production sound/mute/volume, exiting-slider key race, controller lifecycle, renderer-crash quit recovery and highlights.         |
| desktop-keyboard.spec.ts            | Keep: packaged menu journey, native fullscreen selection and native resolution popup Escape behavior.                                   |
| desktop-startup.spec.ts             | Keep: startup handoff/failure/keyboard retry and reduced motion; unique native launch path.                                             |
| desktop.spec.ts                     | Keep: custom protocol assets/sandbox/permissions, offline save/forced exit/checkpoint failures, resolution, workers and Steam IPC.      |
| escape-close.spec.ts                | Keep: Escape/Close parity across build categories and nested dialogs; navigation cancellation semantics.                                |
| event-interface.spec.ts             | Keep: selecting upcoming events, filter state and event/manual help interaction.                                                        |
| facilities-production-chart.spec.ts | Keep: actual rendered storage/import/export/demand/blackout inspection and keyboard/pointer legends.                                    |
| facilities-scroll.spec.ts           | Keep: expanded fleets remain scrollable while real simulation ticks, including wheel/touch.                                             |
| facility-details.spec.ts            | Keep: metric grouping/reflow, resized panes, magnification and construction-specific content.                                           |
| facility-drag-targets.spec.ts       | Keep: icon and grip activation boundaries, actual pointer/touch drag, keyboard restoration and focus.                                   |
| facility-row-surfaces.spec.ts       | Trim: retain tutorial ring/expanded-details interaction, remove cosmetic hover/border/transparency snapshot.                            |
| facility-row-text.spec.ts           | Keep: readings untruncated during narrow construction/detail reflow, hydro/idle state labels.                                           |
| facility-upgrades.spec.ts           | Keep: insufficient-cash accessibility description and cold-weather upgrade details under narrow layout.                                 |
| frame-budget.spec.ts                | Keep: production frame-budget measurements through real month/year boundaries at target speed.                                          |
| game-motion.spec.ts                 | Keep: purchase/commission events and restored load, facts preserved, exchange direction and reduced motion.                             |
| gas-conversion.spec.ts              | Keep: reviewed conversion tradeoffs, purchase and cancellation, distinct from general upgrades.                                         |
| generator-capstone.spec.ts          | Keep: a different second purchase satisfies the specific capstone immediately.                                                          |
| home-motion.spec.ts                 | Trim: retain reduced motion/aria-hidden/usability; remove decorative phase/frequency/SVG-coordinate assertions.                         |
| hydro-sites.spec.ts                 | Keep: physical site maximum, whole-site purchase accounting and site returned after sale.                                               |
| insights-history.spec.ts            | Keep: public rate score and absolute customer requirement, different ownership/scenario than investor text.                             |
| insights-policy-projection.spec.ts  | Keep: paused policy preview refresh and palette change preserve chart zoom.                                                             |
| insights-responsive.spec.ts         | Keep: synchronized chart ranges, event details, compact/short-phone controls, preset names and finance readability.                     |
| interface-skin.spec.ts              | Keep: bundled-font requests/availability, actionable contrast and legible metric hierarchy without remote font services.                |
| intertie-order.spec.ts              | Trim: retain all actual reordering/cancel/focus/target behavior; remove CSS surface/chevron coupling.                                   |
| intertie-portfolio.spec.ts          | Keep: forecast disclosure, exact quoted cash/loan implications and opening before mission end.                                          |
| intertie-tier.spec.ts               | Keep: tier slider and sorting affect reviewed import access without changing export access.                                             |
| intertie-upgrade.spec.ts            | Keep: refinance, retained import/export service, persist/resume and completed upgrade capacity.                                         |
| investor-objectives.spec.ts         | Merge into Carbon Fee victory-conditions case, preserving briefing and live customer requirements.                                      |
| low-cash-warning.spec.ts            | Keep: exact warning quote applies once per month and remains paused/reload-safe.                                                        |
| main-menu-spacing.spec.ts           | Replace with main-menu.spec.ts: prompt independence and shared short-home reachability; cosmetic pixel rhythm removed.                  |
| manual-hover-preview.spec.ts        | Keep: hover preview stays open while inspected, leaves cleanly, click pins, closing does not reopen.                                    |
| manual-sticky-headers.spec.ts       | Keep: actual scrolled group/entry headers and linked entry stay visible and do not overlap.                                             |
| menu-keyboard.spec.ts               | Keep: shared keyboard-only journey plus dark selected focus/overflow; browser context differs from native.                              |
| mission-evidence.spec.ts            | Keep: mission details focus, blackout status, saved movable divider, temporary/configured evidence, large text and purchase context.    |
| modal-layout.spec.ts                | Keep: pathological unbroken names, resize-safe confirmation actions, preservation of independent saves, iPhone install help.            |
| multiline-text.spec.ts              | Keep: real text rectangles/long purchase titles in all categories, topbar target reachability and detailed metrics.                     |
| new-game-responsive.spec.ts         | Keep: shareable scenario URL/history plus prioritized/filterable/sortable catalog.                                                      |
| page-pause.spec.ts                  | Keep: browser lifecycle/nested navigation preserves explicit/catalog pause and restores only eligible previous speed.                   |
| pane-header-spacing.spec.ts         | Remove: exact pixel seams; sticky/resizing/control behavior and year progress retained elsewhere.                                       |
| pane-sticky-headers.spec.ts         | Keep meaningful pinning/handoff checks; fix helper to select an ancestor with real scroll range on short phones.                        |
| panel-polish.spec.ts                | Keep: action targets/labels and secondary-pane nav stay usable while switching panels.                                                  |
| peak-demand.spec.ts                 | Keep: distinct time-of-use/curtailment daily-window previews, scheduling/update/cancel and manual return state.                         |
| perf-census.spec.ts                 | Keep: deterministic commit/mutation/dispatch budgets, separate concern from actual frame timing.                                        |
| performance-responsive.spec.ts      | Keep: pointer gestures avoid excess chart rebuilds and defer rate dispatch until release.                                               |
| projection-review.spec.ts           | Keep: live public-rate sign/score feedback and cash-negative projection tooltip.                                                        |
| projection-worker.spec.ts           | Keep: held worker reply, stale-request sequencing and continuing real UI frames.                                                        |
| responsive-320.spec.ts              | Merge/remove: setup already covered, Settings hidden-shortcut check moved, low-height home shared with main-menu.                       |
| save-game.spec.ts                   | Keep: compact export/copy/rename/filter/delete, same-tab lease recovery, separate tabs and copied-session popup protection.             |
| save-recovery.spec.ts               | Keep: distinct quota/first-write/delete/loading/delayed-lease/corrupt-save/completed-history failure paths; data integrity.             |
| scenario-details.spec.ts            | Keep: initial vs month-scored mission details and working dismiss/actions around real scenario progression.                             |
| scenario-major-choices.spec.ts      | Keep: forced clear choice for shutdown/freeze, non-dismissible paused state and persistence.                                            |
| settings-responsive.spec.ts         | Extend phone journey to both 320/390 px and retain hidden-keyboard-shortcut behavior from responsive-320; other layout checks retained. |
| short-pane-responsive.spec.ts       | Keep: real repeated resizes across short/narrow/wide layouts keep trading/fleet/chart reachable.                                        |
| simulation-assumptions.spec.ts      | Keep: finance assumptions, accounting lifetime, loan payment timing, intertie emissions and usable citations.                           |
| transmission.spec.ts                | Keep: construction purchase, island exclusion, keyboard dispatch order, owned metrics and catalog disclosure.                           |
| tutorial-auto-advance.spec.ts       | Keep: all authored mission interaction gates, highlighting/year progress and normal/fast clocks.                                        |
| tutorial-capstone.spec.ts           | Keep: first lesson progressive disclosure, retry and actual successful completion.                                                      |
| tutorial-continuity.spec.ts         | Keep: pricing practice rate, storage/forecast fresh-challenge consent, running/paused preservation and pane-resize gate.                |
| tutorial-exit.spec.ts               | Keep: clock continuity, dismissal action and explicit exit vs returning to menu completion semantics.                                   |
| tutorial-highlight.spec.ts          | Keep: actual clipping/occlusion test of full-bleed chart tutorial ring, distinct from ordinary row surface styling.                     |
| tutorial-interties.spec.ts          | Keep: entire two-way teaching/recovery journey, including loan construction, flows, blackout and capstone.                              |
| tutorial-polish.spec.ts             | Keep: guided build choices exclude unavailable variants and consistent expanded detail behavior.                                        |
| ui-controls-regression.spec.ts      | Trim duplicate intertie dialog journey; preserve synthetic close-map-marker clustering after ResizeObserver sizing.                     |
| ui-standardization.spec.ts          | Keep: custom input affordance plus map contrast and minimum mouse/touch target sizes in both palettes.                                  |
| unified-design.spec.ts              | Keep: phone fleet/chart scroll reachability and disclosure/actions semantics/target size.                                               |
| victory-actions.spec.ts             | Keep: victory/achievement interaction, restart, failure retry difficulty and mission detail consistency.                                |
| victory-conditions.spec.ts          | Extend existing Carbon Fee flow with investor briefing/live requirements; preserve timed objectives/progress/readability.               |
| wildfire-decision.spec.ts           | Keep: specific mission preparedness tradeoff, required paused decision and saved funded outcome.                                        |
| wildfire-hazard.spec.ts             | Keep: recurring custom-grid season/budget/preparedness/onset/response/recovery, separate system from authored mission.                  |
| wildfire-scenario.spec.ts           | Keep: mission briefing and skipped-crew emergency event effects/ongoing UI.                                                             |

## Component review

### Removed/consolidated coverage mapping

| Suite                                  | Change and retained coverage                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base/AfterPaint.test.tsx`             | Mount-time synchronous value/compute assertions now start the existing deferred-key transition test; other scheduling/cancellation/disabled/scope regressions remain isolated.                                                                                                                                                                |
| `base/CloudSaveDialogs.test.tsx`       | Three routine cloud status cases now transition the same mounted store through synced/offline/syncing, checking each accessible label/description and silence. The shared hover/tap/Escape/focus-return interaction and its real delay run once. Failed sync, authentication, snapshot, copy, incompatibility and conflict flows remain.      |
| `base/DecisionImpactPreview.test.tsx`  | Removed one prop-echo smoke test. Unmocked `views/BuildGenerators.test.tsx` checks the Expected impact region and cash delta changing with the selected quote; `views/BuildStorage.test.tsx` checks impact/loan facts; `views/Facilities.test.tsx` checks detail (`Payments start now`).                                                      |
| `base/DifficultyPicker.test.tsx`       | Current-toggle no-op and selecting a different toggle now share one render. Constants completeness/order equality remains: these are separately authored collections, so it is useful.                                                                                                                                                        |
| `base/DisplayNameDialog.test.tsx`      | Removed standalone Enter-save case; pending/repeated Enter regression now also asserts the exact submitted name. Button success, invalid input, failure, cancellation and name-source precedence remain.                                                                                                                                      |
| `base/FacilityDetails.test.tsx`        | Hail/cold current-output limitation assertions now accompany their respective active outage/repair timing scenarios. Age combined with hail remains a distinct boundary.                                                                                                                                                                      |
| `base/FlowBar.test.tsx`                | Removed duplicated full reverse-flow case and empty `backgroundImage`/inline-style absence assertions, which do not verify stylesheet hatching in jsdom. Forward/reverse class, actual magnitude, both overflow clamps, and zero remain.                                                                                                      |
| `base/LocationPicker.test.tsx`         | Wheel cancellation now accompanies actual wheel zoom behavior, avoiding a second map render. Removed `WORLD_LAND_PATH` command-count check; asset complexity is not an interaction contract. Map/search selection, roving focus/keys, marker-vs-pan, pinch/clusters and all geolocation lifecycle cases remain.                               |
| `base/PurchaseReviewDialog.test.tsx`   | Affordable-loan gating now begins duplicate-submission protection test. Both-unaffordable and caller-disabled gating remain distinct.                                                                                                                                                                                                         |
| `base/Sparkline.test.tsx`              | Removed a default-render case pinning the complete rounded SVG coordinate string/default width and unused elements. Independent/shared-domain scale difference, flat finite output, filled minimum marker/baseline, and dashed no-fill behavior remain.                                                                                       |
| `base/TutorialPrompt.test.tsx`         | Removed sentence-only smoke test; `base/TutorialHud.test.tsx` renders the real prompt and asserts the exact same sentence in its navigation/progress case.                                                                                                                                                                                    |
| `base/VictoryDialogContainer.test.tsx` | Replaced the 3 outcomes x 5 difficulties product with five representative pairs covering every difficulty and all three terminal outcomes. `onRetry` does not read outcome. All state reset/navigation/stale-preview assertions are retained for every pair.                                                                                  |
| `views/Facilities.test.tsx`            | Row select, selected financial record, compact chart accessible units, and row deselect now form one open/close lifecycle. Removed two absence-only cases for obsolete per-row Move buttons.                                                                                                                                                  |
| `views/Insights.test.tsx`              | Benchmark copy and slider collapse share one initial render. Saved-default edit/save/remount/reset and custom-preset rename/remount/delete are each one lifecycle, preserving all assertions. Other forecast worker/cache/history, public score weighting, viewport follow/persist, preset unsaved state and temporary evidence cases remain. |
| `views/MainMenu.test.tsx`              | Continue/mission/library hierarchy and library action share one render. Removed exact 8 px gap and MUI outline-class assertions. Steam behavior, first-run sound, finished-save fallback and footer links remain.                                                                                                                             |
| `views/Manual.test.tsx`                | Mixed markup, keyword and hyphenated/unit searches share one mounted search loop, now checking expanded visible results. Shared-symbol case includes the severe weather visible label. Expand/highlight/collapse form one lifecycle. Deep links, remembered search, empty state, clear and related-entry focus regressions remain.            |
| `views/NewGame.test.tsx`               | Inclusive final years now accompany initial recommendations, avoiding identical setup. Catalog/theme/sort/history/fallback and action flows remain.                                                                                                                                                                                           |
| `views/NewGameDetails.test.tsx`        | Prefetch assertion/settlement now accompany visible leaderboard/difficulty change. Score-column alignment, difficulty UI adapter, expanded board and stale Steam request cases remain.                                                                                                                                                        |
| `views/SavedGames.test.tsx`            | Empty library gets a focused case; below-threshold count 3 and above-threshold count 4 remain in live search/deletion lifecycle. Player-authored titles/results/actions/corrupt recovery remain.                                                                                                                                              |
| `views/Settings.test.tsx`              | Independent enabled volumes and hidden-disabled volume controls share a flow; logged-out sign-in assertions share existing save management case. Desktop feedback opt-ins, appearance/units, profile states, cache reset and focus regressions remain.                                                                                        |

### Complete reviewed inventory

Every entry below was reviewed for duplicate setup/coverage, weak assertions, and fragility. Unchanged does not mean unreviewed.

| Suite                                                | Decision / distinct contract retained                                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CompositorContainer.test.tsx`                       | Keep: authored walkthrough navigation in both directions, one-way effects, capstone restart behavior and real action gates.                                                                 |
| `CompositorLoading.test.tsx`                         | Keep: retry loader remount before previous transition exits.                                                                                                                                |
| `CompositorSwipe.test.tsx`                           | Keep: dominant gesture axis, dismissal threshold, upward page motion.                                                                                                                       |
| `base/ActiveEventsChip.test.tsx`                     | Keep: no/single/grouped events, accessible aggregate naming and action.                                                                                                                     |
| `base/AfterPaint.test.tsx`                           | Consolidated mount assertion; retain frame deferral, stale cancellation, fallback and run scope.                                                                                            |
| `base/Audio.test.tsx`                                | Keep: StrictMode delayed load, unmount and pre-delay disable cancellation.                                                                                                                  |
| `base/BuildAvailability.test.tsx`                    | Keep: distinct availability causes, max-size affordance, remaining site grammar.                                                                                                            |
| `base/ChartFinances.test.tsx`                        | Keep: absolute months to game-minute scale and bounded month-aligned ticks.                                                                                                                 |
| `base/ChartForecastDemandByType.test.tsx`            | Keep: accessible categories, range-start ordering and authored labels.                                                                                                                      |
| `base/ChartForecastRenewableCapacityFactor.test.tsx` | Keep: monthly factors without built plants, available weather technologies, real LA hydro resource regression.                                                                              |
| `base/ChartForecastSupplyByFuel.test.tsx`            | Keep: uneven time-weighted monthly samples and missing fuel as zero.                                                                                                                        |
| `base/ChartForecastWater.test.tsx`                   | Keep: canvas-independent water series labels and reservoir unit boundaries.                                                                                                                 |
| `base/ChartForecastWeather.test.tsx`                 | Keep: accessible temperature reading; not duplicated by padding options test.                                                                                                               |
| `base/ChartSupplyDemand.test.tsx`                    | Keep: conservation, legacy optional fields, source groups, simultaneous gross flows, tooltip/a11y and storage/blackout boundary.                                                            |
| `base/ChartSupplyDemandBoundaries.test.tsx`          | Keep: storage/intertie divider order above fills in history and forecast. Geometry itself is contract here.                                                                                 |
| `base/ChartSupplyDemandRanges.test.tsx`              | Keep: extrema, coincident shortage, recorded/forecast split, empty input and derived shortfall markers.                                                                                     |
| `base/ChartViewportContext.test.tsx`                 | Keep: anchored zoom, clamp/pan bounds and point/duration framing.                                                                                                                           |
| `base/CloudSaveDialogs.test.tsx`                     | Consolidated routine status interaction; retain distinct safety/error flows.                                                                                                                |
| `base/ConfirmDialog.test.tsx`                        | Keep: callbacks, click isolation, gating, destructive safe focus, InfoDialog defaults/custom actions.                                                                                       |
| `base/ConnectToStore.test.tsx`                       | Keep: single-commit nested updates, skipped unrelated renders, own props and dispatch mapping. Render counts are the performance contract.                                                  |
| `base/DataCenterGuide.test.tsx`                      | Keep: offer eligibility/recording, native dismissal routes, step navigation, prompt/quit lifecycle.                                                                                         |
| `base/DecisionImpactPreview.test.tsx`                | Removed redundant presenter smoke; real caller coverage described above.                                                                                                                    |
| `base/DeferredProjection.test.ts`                    | Keep: subscriber sharing, stale reads/import identity, cancellation, worker/decode errors and incremental decode cancellation.                                                              |
| `base/DesktopDisplaySettings.test.tsx`               | Keep: native bridge serialization, optimistic state, canonical return, focus, queue/rejection/rollback distinctions.                                                                        |
| `base/DifficultyPicker.test.tsx`                     | Consolidated toggle interaction; retain distinct labels/select and authored ID completeness.                                                                                                |
| `base/DisplayNameDialog.test.tsx`                    | Consolidated Enter success into duplicate-save protection; retain error/validation/source/cancel cases.                                                                                     |
| `base/FacilityDetails.test.tsx`                      | Consolidated duplicate active outage renders; retain all distinct upgrade/affordability/hazard gates.                                                                                       |
| `base/FlowBar.test.tsx`                              | Remove redundant/vacuous style cases; retain direction, magnitude, clamping and zero.                                                                                                       |
| `base/ForecastChartPadding.test.tsx`                 | Keep: multiple chart types must align shared right padding; water intentionally has a right axis.                                                                                           |
| `base/GameAppBar.test.tsx`                           | Keep: routine/failed saves, viewport speed eligibility, reserve-vs-shortage semantics, event routing/tutorial and quit focus.                                                               |
| `base/InsightEventRail.test.tsx`                     | Keep: returning viewport anchor and keyboard focus restoration.                                                                                                                             |
| `base/InstallAppButton.test.tsx`                     | Keep: blocked storage reads/writes and dismissed/completed install lifecycle.                                                                                                               |
| `base/KeyboardShortcuts.test.tsx`                    | Keep: documented/bound key parity and intentional collision-free mappings.                                                                                                                  |
| `base/LocationPicker.test.tsx`                       | Consolidated wheel interaction; remove map-path complexity metric; retain accessibility and async permission safety.                                                                        |
| `base/LowCashWarning.test.tsx`                       | Keep: exact accepted rate, monthly throttling, StrictMode, pause/prompt gates and board cap.                                                                                                |
| `base/ManualHelpPopover.test.tsx`                    | Keep: anchored entry, related callback, close and closed state; ManualLink tests pinned Redux integration separately.                                                                       |
| `base/ManualLink.test.tsx`                           | Keep: mouse-vs-touch, hover handover and pinned-entry suppression.                                                                                                                          |
| `base/MissionSummary.test.tsx`                       | Keep: frame-sensitive first worker/import/stale forecasts, urgent risk priority, notices and cancellation.                                                                                  |
| `base/Navigation.test.tsx`                           | Keep: single-pane/pinned-fleet responsive navigation availability.                                                                                                                          |
| `base/OutlookForecast.test.ts`                       | Keep: compact snapshots preserve real hydro/intertie forecasts and reading cutoff.                                                                                                          |
| `base/PolicyDemandChart.test.tsx`                    | Keep: small visible deltas, nonnegative axis, flat range.                                                                                                                                   |
| `base/PowerExchangeSummary.test.tsx`                 | Keep: stable-direction debounce, stale/paused cues, chatter and animation end fallback.                                                                                                     |
| `base/ProjectionTransport.test.ts`                   | Keep: exact numeric/reference/queue round-trip, incremental time budget and full real forecast fixture.                                                                                     |
| `base/PurchaseReviewDialog.test.tsx`                 | Consolidated normal loan gating/submission; retain distinct quote and extra gates.                                                                                                          |
| `base/ScenarioChoiceDialog.test.tsx`                 | Keep: accessible choices/schedules and unaffordable paid option with free fallback.                                                                                                         |
| `base/Sparkline.test.tsx`                            | Remove rounded coordinate snapshot; retain scale/domain, finite flat, minimum/baseline and dashes.                                                                                          |
| `base/TutorialHud.test.tsx`                          | Keep: actual target/action/purchase eligibility, keyboard, delayed reminders, moving/replaced/clipped/sticky target geometry and cleanup. Geometry assertions are behavioral, not cosmetic. |
| `base/TutorialPrompt.test.tsx`                       | Removed exact duplicate sentence assertion already in TutorialHud integration.                                                                                                              |
| `base/UPlotChart.test.tsx`                           | Keep: font/resize rebuild, Ctrl-wheel, pan/pinch and restored listener lifecycle.                                                                                                           |
| `base/UPlotHelpers.test.ts`                          | Keep: fixed forecast dashes, gaps, baseline reset, event markers, recorded/projected boundaries and threshold spans.                                                                        |
| `base/VictoryConditions.test.tsx`                    | Keep: retention/reliability ownership objectives, private internal tracking and Expert blackout threshold.                                                                                  |
| `base/VictoryDialog.test.tsx`                        | Keep: asynchronous ranks, contributions, debrief, personal best states, terminal safety, ending copy, sharing/cancellation.                                                                 |
| `base/VictoryDialogContainer.test.tsx`               | Reduce nonbranching cross product; all difficulties/outcomes and retry reset assertions retained.                                                                                           |
| `base/useMenuKeys.test.tsx`                          | Keep: native inputs/modifiers/dialogs, usable action navigation, repeated activation and focus ownership.                                                                                   |
| `base/useOutlookWorker.test.tsx`                     | Keep: after-paint work, reuse/coalescing, imported run identity, cleanup and startup/runtime/reply fallback branches.                                                                       |
| `base/useWorkerRequest.test.ts`                      | Keep: idle/debounce, startup/runtime fallback distinctions, per-request/reused workers and recovery.                                                                                        |
| `views/BuildFacilities.test.tsx`                     | Keep: tab navigation history/close, keyboard and tutorial category hiding.                                                                                                                  |
| `views/BuildGenerators.test.tsx`                     | Keep: performance cache/output equivalence, economics/details, comparisons, hydro inventory and independent resilience/affordability selections.                                            |
| `views/BuildStorage.test.tsx`                        | Keep: pumped sites, duplicate purchase, unmocked impact details and max size.                                                                                                               |
| `views/CustomGame.test.tsx`                          | Keep: loaded-economy controls, preview seed/stale worker/failure gating, historical price/inflation, fleet scaling, map object and custom/hydro limits.                                     |
| `views/CustomerPrograms.test.tsx`                    | Keep: current preview before schedule, stale/errors/fallback, pending/completed/paused programs, run-end horizon and wildfire/solar-specific economics.                                     |
| `views/DataCenterSetup.test.tsx`                     | Keep: explicit location/preparation/paired seed, input/calibration separation, map selection, account recalibration and data/worker error retry.                                            |
| `views/EventLog.test.tsx`                            | Keep: malformed/persisted filters, StrictMode cleanup, event category behavior, authored upcoming actions and ongoing emergencies.                                                          |
| `views/EventLogContainer.test.tsx`                   | Keep: target adapter, inclusive persisted end, preview filtering/timing and revised data-center schedule.                                                                                   |
| `views/Facilities.test.tsx`                          | Consolidated selection/details/units lifecycle; removed obsolete absence-only controls checks; retain actual safety/economic/gesture/intertie behavior.                                     |
| `views/Insights.test.tsx`                            | Consolidated repeated initial renders/preset lifecycle; retain distinct projection, viewport, scoring, evidence and historical regressions.                                                 |
| `views/LoadingContainer.test.tsx`                    | Keep: authored capstone pane and stale callback guards.                                                                                                                                     |
| `views/MainMenu.test.tsx`                            | Consolidated Continue/library render; removed exact spacing/outline assertions; keep platform/preferences/fallback.                                                                         |
| `views/MainMenuContainer.test.tsx`                   | Keep: new-player direct tutorial vs played/saved mission list.                                                                                                                              |
| `views/Manual.test.tsx`                              | Consolidated search/symbol/expansion lifecycles; retain navigation/focus/memory/empty-state distinctions.                                                                                   |
| `views/NewGame.test.tsx`                             | Consolidated recommendation date assertion; retain recommendation/catalog/history/sort/action states.                                                                                       |
| `views/NewGameDetails.test.tsx`                      | Consolidated prefetch/initial leaderboard; retain score/difficulty/global/friends behavior.                                                                                                 |
| `views/SavedGames.test.tsx`                          | Reduce duplicate numeric examples while preserving empty/threshold states and all distinct save safety flows.                                                                               |
| `views/Settings.test.tsx`                            | Consolidated enabled volume and signed-out cases into existing flows; retain focus, feedback preferences and profile branches.                                                              |
| `views/StoryEventSelectors.test.tsx`                 | Keep: active severity/time/message grouping, stable references until boundaries, imported custom story forecast.                                                                            |

### Validation handoff

All 76 original component suites reported PASS in root's baseline before the respective edits. Ran Prettier on all 18 surviving changed files with Node 24.14.0; no test run started by this agent, per root's request to avoid competing with the final global check. Root owns full `npm run check` and before/after coverage comparison. Temporary note should be removed before the PR commit unless incorporated into the final audit report.

## Simulation and domain review

### Concrete changes and retained coverage

- Economy/FuelPrices each had the same success, HTTP 404 and offline download tests. All six runtime cases moved into SimulationDataLoading.test.ts, with the real loaders and parser still running. Historical/seeded economics remain in their original suites; SimulationDataIntegrity retains byte-integrity fetch validation.
- AdjacentMarkets drops the brittle 285/254/31/283 catalogue-size assertions. Full equality against the planned location IDs, mapped uniqueness, weather-index membership and linked finite nonnegative market data remain. The removed arrayContaining(any(Number)) only proved that one field was numeric; the retained per-field Number.isFinite checks are stronger.
- Energy combines four duplicated average/empty capacity-factor specs into a shared table. Exact independently stated numeric averages replace the old onshore/solar 0..1 smoke bounds, which allowed an always-zero implementation. The four distinct physical output curves remain separately pinned.
- ExpectedOutput replaces three integration-heavy dispatchable cases with one typed fuel-contract case. The old shopping name Natural Gas no longer exists and returned before asserting. Same-input forecast equality is removed because real seeded forecast determinism remains in data/Weather, data/FuelPrices, testing/Simulation and both whole-run parity matrices. Seasonal/hydro behavior and real chart comparison remain; the chart test now fails if its setup does not yield twelve months instead of silently returning.
- MissionStatus removes an absolute average under 10 ms performance assertion, retaining all nonmutation, timeline identity, steady-cache reuse and bounded rollover rebuild checks. Deterministic behavior no longer depends on CI machine load; dedicated performance tooling remains unchanged.
- Share drops an empty obsolete buildShareText describe only. All share/cancel/clipboard/failure branches remain.
- WildfireHazard's separate ignition smoke is subsumed by the retained nonvacuous real ignition/effect test; disconnected-demand equality/bounds are folded into that test. Separate expiry and twelve-rollover non-recreation cases are folded into the retained recovery case, which checks active removal, one persisted occurrence and one incident-specific restoration notice. The clone-only continuation case is accurately renamed without claiming real serialization. Preparedness setup now fails if no matching ignition exists instead of passing without assertions.
- Simulation's two scenario-103 24-month invariant-only Intern/CEO cases are removed. SimulationEconomicsIntern and SimulationEconomicsCeo run that same scenario/difficulty/default seed passively through its full ending with expectNoViolations plus action accounting. Dynamic keepUp strategy, harsh-era loan accounting, extreme prices, seed determinism and actual save continuation remain.
- WildfireBalance removes a twelve-run preparedness comparison using obsolete wildfire:LA:<year>:preparedness response IDs. Current offers use wildfire:LA:preparedness:<sequence>; Simulator ignores unknown optional offers, so both supposed branches were identical and <= passed vacuously. Actual current-ID protection, partial/full physical losses, budgets, save/import, preview and ramp/decay are retained in reducers/WildfirePreparedness, reducers/WildfireHazard and helpers/Wildfire. This deletion makes no claim about decade-long prepared-versus-standard balance equivalence. The future-run invariant test remains; its incidentCount >= 0 assertion is removed as tautological.

### Retention decisions

The long seeded scenario economics files, golden outputs, all-scenario and CEO live/headless parity, untrusted import validators, save/import paths and import-order startup coverage serve distinct boundaries. Their overlapping-looking inputs are intentional and were retained. The seed registration helper SimulationInternSeeds.ts and parity driver SimulationDraftParity.ts were inspected as well. No new snapshots, seed deletions, difficulty-matrix cuts or broad simulation-loop reductions were made.

### Complete source inventory

| Source                                                     | Decision           | Retained contract / rationale                                                                                                                                                                                                 |
| ---------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| src/data/AdjacentMarkets.test.ts                           | Consolidate / trim | Retain exhaustive location identity, uniqueness, geography, market linkage and archetype checks; remove catalogue-size pins and an existential type assertion already implied by finite-number checks.                        |
| src/data/Cities.test.tsx                                   | Retain             | Retain bundled fallback, download/cache/retry behavior, invalid-entry filtering and shipped index consistency.                                                                                                                |
| src/data/DataCenterCustomers.test.ts                       | Retain             | Retain researched account-count boundaries, local/reference utility selection, malformed source rejection and download retry behavior.                                                                                        |
| src/data/DataCenterPowerMix.test.ts                        | Retain             | Retain geographic/year sourcing, normalized mix, geothermal reconciliation and fallback scope.                                                                                                                                |
| src/data/DemandProfiles.test.tsx                           | Retain             | Retain climate response, demand components, industrial/technology trends, scheduled absolute load arithmetic and timing.                                                                                                      |
| src/data/Economy.test.tsx                                  | Consolidate / trim | Retain historical rates, cycle shape and bounds, cold/warm seeded equivalence, inflation indexing and cost deflation; move download callback cases to shared loader suite.                                                    |
| src/data/Facilities.test.tsx                               | Trim               | Retain availability eras, tradeoffs, site geography, airborne-wind growth/cost plateau and resilience defaults; battery, start-cost, Oil O&M, pumped-hydro and scale-premium restatements removed.                            |
| src/data/FacilitySites.test.tsx                            | Retain             | Retain finite site inventory coverage, claimed construction sites, technology exclusions and conventional/pumped-hydro separation.                                                                                            |
| src/data/FuelPrices.test.tsx                               | Consolidate / trim | Retain historical/regional pricing, immutable results, seeded cache equivalence, trend bounds and mean reversion; move download callback cases to shared loader suite.                                                        |
| src/data/Hazards.test.tsx                                  | Retain             | Retain known location/scenario references, seasonal normalization, geography ranking, fallback thresholds, design ratings and malformed profiles.                                                                             |
| src/data/HydroSiteCatalogue.test.ts                        | Retain             | Retain research/provenance completeness, physical identity, rounded capacity and authored fleet inventory corroboration.                                                                                                      |
| src/data/HydroSites.test.tsx                               | Retain             | Retain best-fit allocation, availability reasons, explicit starts, forged/stale quotes, reservation lifecycle and authoritative geography.                                                                                    |
| src/data/ImportEmissions.test.ts                           | Retain             | Retain researched time-series normalization, corridor opening years, interpolation, mix differences, price escalation and combustion-boundary anchors.                                                                        |
| src/data/LocationProfiles.test.tsx                         | Retain             | Retain regional scale/resource differences and city/state override precedence.                                                                                                                                                |
| src/data/RetailRates.test.tsx                              | Retain             | Retain historical and projected era conversion, record boundaries and exact same-year values.                                                                                                                                 |
| src/data/ScenarioPreparation.test.ts                       | Retain             | Retain every scored scenario preparation window and calendar timing; distinct from build-time formula coverage.                                                                                                               |
| src/data/Scenarios.test.tsx                                | Retain             | Retain lookup/tutorial progression, authored tutorial contracts, readable actions, fleet metadata and researched scenario objectives.                                                                                         |
| src/data/SimulationDataLoading.test.ts                     | Added shared suite | Added shared table preserving both CSV loaders success, HTTP status and network failure callback cases (six runtime cases).                                                                                                   |
| src/data/TutorialCapstones.test.tsx                        | Retain             | Retain real reducer challenge outcomes, checkpoint/retry setup, storage cycling, sustainable rates and intertie capstone rules.                                                                                               |
| src/data/Weather.test.tsx                                  | Retain             | Retain synthetic-record interpolation, forecast shape/variation/seasonality, seed/cache equivalence, offshore independence and emissions neutrality.                                                                          |
| src/data/WeatherBinary.test.tsx                            | Retain             | Retain decoder validation/scaling/optional column behavior and complete shipped binary/resource checks; do not confuse with encoder coverage.                                                                                 |
| src/data/WeatherEncoder.test.js                            | Retain             | Retain generated format bytes, offshore completeness, append preservation and catalogue-aware encoding; distinct write/read boundaries.                                                                                       |
| src/data/WildfireProfiles.test.tsx                         | Retain             | Retain reviewed geographic scope, probability seasonality and invalid authored-profile validation.                                                                                                                            |
| src/data/WorldEvents.test.tsx                              | Retain             | Retain deterministic/order-independent schedules, effect composition, exact event boundaries, preview disclosure and persisted outcome text.                                                                                  |
| src/helpers/BuildConsequences.test.tsx                     | Retain             | Retain financed/cash commitment communication and generator/storage event-title differences.                                                                                                                                  |
| src/helpers/BuildLeadTime.test.ts                          | Retain             | Retain difficulty scaling and enough authored warning lead time for CEO responses.                                                                                                                                            |
| src/helpers/BuildSizing.test.ts                            | Retain             | Retain slider magnitude boundaries, inverse ticks, flooring and most-recent facility-kind defaults.                                                                                                                           |
| src/helpers/BuildValidation.test.ts                        | Retain             | Retain untrusted resilience/gas-cycle/retrofit payload acceptance and rejection classes.                                                                                                                                      |
| src/helpers/Cache.test.ts                                  | Retain             | Retain deletion-before-reload ordering and absent/refused cache fallback.                                                                                                                                                     |
| src/helpers/Challenge.test.ts                              | Retain             | Retain canonical identity, signed score boundaries, untrusted URL transport limits, rules-mismatch rejection and bounded sharing.                                                                                             |
| src/helpers/Commitment.test.tsx                            | Retain             | Retain optimization shutdown/stay-online boundaries, zero-cost starts and forecast metadata isolation; reducer integration is a separate boundary.                                                                            |
| src/helpers/Csv.test.tsx                                   | Retain             | Retain column-order, blank-line/BOM/CRLF handling, rejected quote/field count and prototype-pollution protection.                                                                                                             |
| src/helpers/CustomGameForecast.test.ts                     | Retain             | Retain annual coverage versus instantaneous shortages, empty/noise cases and real forecast integration.                                                                                                                       |
| src/helpers/Customers.test.tsx                             | Retain             | Retain fractional switching, population growth, price/inflation response, market cap and perceived-rate memory.                                                                                                               |
| src/helpers/DataCenterScenario.test.ts                     | Trim               | Calibration matrix cut to SF, Phoenix, Reykjavik, Delhi, Johannesburg, HNL and Manassas (December 2026 pruning pass); other cases retained.                                                                                   |
| src/helpers/DateTime.test.tsx                              | Retain             | Retain clock/calendar/chart-axis boundaries, timezones/polar behavior and flow-versus-balance aggregation at both tick resolutions.                                                                                           |
| src/helpers/Debrief.test.tsx                               | Retain             | Retain starting/final fleet, curated meaningful turning points and researched Uri outcome metrics.                                                                                                                            |
| src/helpers/DispatchOrder.test.ts                          | Retain             | Retain peaker classification, generator/storage placement, empty fleets and player-arranged dispatch order.                                                                                                                   |
| src/helpers/DisplayName.test.tsx                           | Retain             | Retain supported/rejected name classes and normalized/truncated suggestions.                                                                                                                                                  |
| src/helpers/Energy.test.tsx                                | Consolidate / trim | Consolidate four capacity-factor averaging contracts into one table with numeric expected averages and exact empty outputs; retain separate output curves and dispatch-fuel ordering.                                         |
| src/helpers/Evidence.test.ts                               | Retain             | Retain semantic destinations, repeated focus requests, drag deferral and lifecycle cancellation without simulation mutation.                                                                                                  |
| src/helpers/ExpectedOutput.test.ts                         | Consolidate / trim | Consolidate dispatchable fuel cases using minimal typed fixtures; remove repeated same-input forecast equality; retain real chart comparison, seasons and hydro shape, replacing silent setup skips with explicit assertions. |
| src/helpers/Financials.test.tsx                            | Retain             | Retain loan amortization/terms, equity and debt accounting, independent LCWH/credit inputs, lifetime metrics, aging and loan-life limits.                                                                                     |
| src/helpers/ForecastSampling.test.tsx                      | Retain             | Retain short dips between regular samples and omission of redundant linear points.                                                                                                                                            |
| src/helpers/ForecastShortfalls.test.ts                     | Retain             | Retain sample-resolution energy equivalence, outage closure/separation and adequate/empty forecasts.                                                                                                                          |
| src/helpers/Format.test.tsx                                | Retain             | Retain locale/units, rounding thresholds/precision, signed flows and missing/infinite estimates; formatting is behavior here.                                                                                                 |
| src/helpers/GameSelectors.test.ts                          | Retain             | Retain current-tick indexing/empty defaults and authored/custom/unknown scenario selector boundaries.                                                                                                                         |
| src/helpers/Hazards.test.tsx                               | Retain             | Retain seeded stream addressing, eligibility, physical occurrence/impact/resilience/retrofit calculations, status windows and exactly-once charges.                                                                           |
| src/helpers/HistoryMetrics.test.ts                         | Retain             | Retain metric metadata/unit-system consistency and readable small customer changes.                                                                                                                                           |
| src/helpers/Hydro.test.tsx                                 | Retain             | Retain snow/rain/melt/water sizing, watershed isolation, short records, data reload invalidation and immutable recorded snapshots.                                                                                            |
| src/helpers/HydroOutlook.test.ts                           | Retain             | Retain prioritized reservoir states, temporary filling, seasonal water rights and refill/shortfall timing.                                                                                                                    |
| src/helpers/IntertieAccess.test.ts                         | Retain             | Retain researched scenario access, custom/location isolation, upgrades and nonduplicating shared supply/market budgets.                                                                                                       |
| src/helpers/IntertieOutlook.test.ts                        | Retain             | Retain correct import denominator, all-month prerequisite, archetype seasons/prices and plan-dependent cache invalidation.                                                                                                    |
| src/helpers/Locations.test.tsx                             | Retain             | Retain known/custom location precedence, valid coordinates/metadata and path-traversal-safe IDs.                                                                                                                              |
| src/helpers/LowCashRate.test.ts                            | Retain             | Retain rounded rescue quotes, actual month-end solvency, capped/zero-supply failure and untrusted persisted markers.                                                                                                          |
| src/helpers/Math.test.tsx                                  | Retain             | Retain independent seeded addressing/distribution, stream collision regression, finite normals, 32-bit seeds and numerical/index boundaries.                                                                                  |
| src/helpers/MeaningfulDecisions.test.ts                    | Retain             | Retain lifetime cancellation/key identity, materiality thresholds, validation and internal-only benchmarks.                                                                                                                   |
| src/helpers/MissionStatus.test.ts                          | Consolidate / trim | Retain reliability/retention/risk semantics and nonmutating cache reuse across immutable ticks; remove hardware-dependent absolute wall-clock gate.                                                                           |
| src/helpers/Mothball.test.ts                               | Retain             | Retain committed minimum-load advice, real declining-customer scenario and useful export/storage sinks.                                                                                                                       |
| src/helpers/ObjectiveRules.test.ts                         | Retain             | Retain difficulty blackout thresholds, feasible retention, early objective decisions and exact share tolerance.                                                                                                               |
| src/helpers/OfflineData.test.ts                            | Retain             | Retain active/no-active/unsupported worker behavior, watershed messages and rejected lookup/message optimization failures.                                                                                                    |
| src/helpers/PeakDemand.test.tsx                            | Retain             | Retain supply-limited billing, offer participation, demand rebound energy, rate memory and save/import invariants.                                                                                                            |
| src/helpers/PeakWindows.test.tsx                           | Trim               | Start-hour conservation samples 0, 12, 19, 20, 21 and 23 (wrap-around); independent windows, pending edits, midnight boundaries and invalid import values.                                                                    |
| src/helpers/Policies.test.tsx                              | Retain             | Retain scheduling/replacement/cancellation, monthly spending/adoption, completion, cohorts, preview isolation and save/import.                                                                                                |
| src/helpers/PolicyStatus.test.ts                           | Retain             | Retain run-relative labels, completed/build-out/operating states and scheduled window text.                                                                                                                                   |
| src/helpers/Pow.test.ts                                    | Retain             | Retain cross-platform bit patterns, special cases/ULP bounds and single-rounding/tie FMA regressions.                                                                                                                         |
| src/helpers/Projection.test.ts                             | Retain             | Retain worker adoption, within-month cache keys, distinct saves, choice/intertie invalidation and bounded long-run horizon.                                                                                                   |
| src/helpers/PurchaseFacility.test.ts                       | Retain             | Retain accepted/rejected purchase acknowledgment through the dispatching store, a separate UI-to-reducer wiring boundary.                                                                                                     |
| src/helpers/ScenarioChoices.test.ts                        | Retain             | Retain generic authored choice queue/description/reducer handling and malformed response validation.                                                                                                                          |
| src/helpers/Scoring.test.tsx                               | Retain             | Retain zero-demand finiteness, imported emissions, inflation-adjusted rate accounting, weighted annual contributions and score rule definitions.                                                                              |
| src/helpers/Share.test.tsx                                 | Consolidate / trim | Retain share/cancel/clipboard/unavailable branches; remove empty obsolete buildShareText describe with no tests.                                                                                                              |
| src/helpers/SimulationDataIntegrity.test.ts                | Retain             | Retain exact shipped-byte integrity and rejected CSV fetch propagation; separate from callback presentation tests.                                                                                                            |
| src/helpers/Story.test.tsx                                 | Retain             | Retain composed derates including full outage, completed-history windows and fleet snapshot facts.                                                                                                                            |
| src/helpers/Transmission.test.ts                           | Retain             | Retain weather/load stress, directional capacities, archetype seasons/prices, stable allocation, exact market clearing and expected-luck paths.                                                                               |
| src/helpers/Units.test.tsx                                 | Retain             | Retain metric/imperial conversion and labels, readable large mass and stored-price conversion boundaries.                                                                                                                     |
| src/helpers/Wildfire.test.tsx                              | Retain             | Retain addressed deterministic physical draws, geographic eligibility/cooldown, current preparedness IDs, seasonal timing and full/partial protection.                                                                        |
| src/helpers/WindBenchmark.test.ts                          | Retain             | Retain independent measured regional capacity-factor benchmark; distinct from curve/averaging implementation tests.                                                                                                           |
| src/helpers/WorldMap.test.ts                               | Retain             | Retain date-line/polar proximity, projections, anchored/clamped zoom/pan, clustering and directional navigation.                                                                                                              |
| src/reducers/BuildFacility.test.tsx                        | Retain             | Retain authored model acceptance, ordering, construction financing/equity, malformed/stale quotes and safe forecasts.                                                                                                         |
| src/reducers/Card.test.tsx                                 | Retain             | Retain route/back/quit behavior, URL restoration and same-destination debounce boundaries.                                                                                                                                    |
| src/reducers/Challenge.test.ts                             | Retain             | Retain accepted challenge initialization, identity equivalence, saved challenges and rejection of contradictory metadata.                                                                                                     |
| src/reducers/ConstructionEmissions.test.tsx                | Retain             | Retain exactly-once embodied accounting, rollover pre-roll, forecast isolation, cancellation and operational carbon boundaries.                                                                                               |
| src/reducers/CustomGame.test.tsx                           | Retain             | Retain all initialization settings/fleet order/ages, offshore/biomass dispatch, custom seed/location and far-future validity.                                                                                                 |
| src/reducers/EventLog.test.tsx                             | Retain             | Retain blackout consequence, newest-first dating, construction/sale and one-time fuel crossover messages.                                                                                                                     |
| src/reducers/FacilityLifetime.test.tsx                     | Retain             | Retain real initialized/accumulated lifetime totals, forecast nonmutation and operational fixed/variable/start bookkeeping.                                                                                                   |
| src/reducers/ForecastDraft.test.tsx                        | Retain             | Retain draft versus plain/immutable parity for forecasting and completed monthly summaries.                                                                                                                                   |
| src/reducers/GasConversion.test.tsx                        | Retain             | Retain dispatch near completion, once-only charge/cancel, eligible/affordable targets and full save/import parity.                                                                                                            |
| src/reducers/GeneratorCommitment.test.tsx                  | Retain             | Retain real tick integration of stay-online versus shutdown/ramp decisions, distinct from helper cost predicates.                                                                                                             |
| src/reducers/HydroPersistence.test.tsx                     | Retain             | Retain actual save validation, historical/reserved claims, build/sale/cancel persistence and invalid starting fleets.                                                                                                         |
| src/reducers/ImportOrder.test.tsx                          | Retain             | Retain all startup import permutations and worker-safe data imports; protected cycle boundary.                                                                                                                                |
| src/reducers/IntertieUpgrade.test.tsx                      | Retain             | Retain construction/upgrade/tier ceilings, cost/ownership, malformed imports, pause/cancel and deterministic simulation.                                                                                                      |
| src/reducers/MajorScenarioChoices.test.tsx                 | Retain             | Retain grants/load/winterization effects, one-time cost/forecast isolation, save/import and speed ownership.                                                                                                                  |
| src/reducers/ManualPause.test.tsx                          | Retain             | Retain manual/catalog/contextual-help pause ownership, switching/back/forward restoration and explicit user speed changes.                                                                                                    |
| src/reducers/PagePause.test.tsx                            | Retain             | Retain visibility/invitation pause layering, stale visibility events and owner changes while hidden; different owner from manual controls.                                                                                    |
| src/reducers/PublicRateCap.test.tsx                        | Retain             | Retain inflation cap, recorded capped decision, investor exclusion and whole-run capped-rate equivalence.                                                                                                                     |
| src/reducers/ReprioritizeFacility.test.tsx                 | Retain             | Retain actual reorder regression after recorded ticks enter forecast timeline.                                                                                                                                                |
| src/reducers/ReprioritizeTransmissionLine.test.tsx         | Retain             | Retain line-order pricing/emissions impact, generator separation, invalid moves, persistence and exact simulation.                                                                                                            |
| src/reducers/Resume.test.tsx                               | Retain             | Retain real saved slice restoration, paused loading, completed-month ownership, midmonth commitment and blackout continuation.                                                                                                |
| src/reducers/ScenarioEnd.test.tsx                          | Retain             | Retain real-store scoring/submission, bankruptcy/firing/draft safety and tutorial completion boundaries.                                                                                                                      |
| src/reducers/SellFacility.test.tsx                         | Retain             | Retain exact midmonth cash proceeds for completed sales and construction-equity refunds.                                                                                                                                      |
| src/reducers/Settings.test.tsx                             | Retain             | Retain browser/Electron initial permissions, explicit mute/zero volume and independent persisted preferences.                                                                                                                 |
| src/reducers/StartingDispatch.test.tsx                     | Retain             | Retain all authored default dispatch priorities and explicit order preservation.                                                                                                                                              |
| src/reducers/Storage.test.tsx                              | Retain             | Retain storage request ordering/limits, conversion losses, actual revenue allocation, reserve ramps and energy conservation.                                                                                                  |
| src/reducers/StoryEffects.test.tsx                         | Retain             | Retain reducer application of authored supply/cost/demand effects, quotes versus commitments and once-only pause/log boundaries.                                                                                              |
| src/reducers/TickCadence.test.tsx                          | Retain             | Retain deterministic frame-budget accounting at several refresh rates, long-run rate and frozen-page resume.                                                                                                                  |
| src/reducers/TickWorkingState.test.tsx                     | Retain             | Retain mutation/reference ownership and full live-batch parity at rollover, policy, intertie, blackout and tutorial boundaries.                                                                                               |
| src/reducers/TogglePauseFacility.test.tsx                  | Retain             | Retain forecast/live-fleet isolation and real gradual shutdown/start ramp behavior.                                                                                                                                           |
| src/reducers/Transmission.test.tsx                         | Retain             | Retain build/trade/equity/dispatch/cost/emissions/flow integration and complete Mission 7 construction/import/export exercise.                                                                                                |
| src/reducers/Tutorial.test.tsx                             | Retain             | Retain real middleware gates, responsive navigation, deterministic capstone completion/failure/restart and explicit exit recording.                                                                                           |
| src/reducers/UI.test.tsx                                   | Retain             | Retain pending guide lifecycle and matching purchase/arrival acknowledgment.                                                                                                                                                  |
| src/reducers/User.test.tsx                                 | Retain             | Retain auth/profile/name/score writes, ownership races, limits and rejected network states.                                                                                                                                   |
| src/reducers/WeatherHazard.test.tsx                        | Retain             | Retain actual hail/cold/retrofit integration, once-only charges, repair windows, real save/import, reused IDs and mission eligibility.                                                                                        |
| src/reducers/WildfireDecision.test.tsx                     | Retain             | Retain authored fixed-event advance choices, full effects/costs/deadlines, real save/import and deterministic public outcomes.                                                                                                |
| src/reducers/WildfireHazard.test.tsx                       | Consolidate / trim | Consolidate ignition/disconnected-demand and expiry/occurrence/recovery exactly-once assertions; retain cloned continuation, current preparedness and authored-event exclusion; reject previously silent setup skips.         |
| src/reducers/WildfirePreparedness.test.tsx                 | Retain             | Retain current optional-program IDs, continuous ramp/decay/restart, actual budgets/effects/preview, save/import and trimmed history.                                                                                          |
| src/testing/ColdClimate.test.tsx                           | Retain             | Retain every playable weather city and recorded/future climate classifications, regional shocks and default design ratings.                                                                                                   |
| src/testing/GoldenOutputs.sim.test.tsx                     | Retain             | Retain every scenario absolute golden output plus invariants. Snapshot is a protected baseline and unchanged.                                                                                                                 |
| src/testing/Invariants.test.tsx                            | Retain             | Retain valid real consecutive ticks plus deliberately corrupted tick/month/hail states and bounded violation reporting.                                                                                                       |
| src/testing/InvestorObjectives.sim.test.tsx                | Retain             | Retain physical retention objectives, construction cancellation and viable solvent rate-only plans.                                                                                                                           |
| src/testing/PerfCensus.test.tsx                            | Retain             | Retain deterministic commit/dispatch/mutation accounting, frame-gap statistics/query state and budget labels; no runtime wall-clock gates.                                                                                    |
| src/testing/PolicyBalance.sim.test.tsx                     | Retain             | Retain real multi-climate economic/demand/spending consequences and completion; distinct from helper bounds.                                                                                                                  |
| src/testing/PublicUtilitySimulation.sim.test.tsx           | Retain             | Retain researched annual energy/peak calibration, completed-month/save/import ownership, Uri effects and distinct viable strategies.                                                                                          |
| src/testing/ScenarioChoiceBalance.sim.test.tsx             | Retain             | Retain all option/difficulty outcome comparisons and meaningful tradeoffs under consistent physical operating plans.                                                                                                          |
| src/testing/ScenarioOverrides.test.ts                      | Retain             | Retain unchanged defaults, same-era money, historical/future conversion and explicit location/rate overrides.                                                                                                                 |
| src/testing/Simulation.test.tsx                            | Consolidate / trim | Cut two partial scenario-103 Intern/CEO invariant-only runs covered by full passive economics matrices; retain dynamic-credit strategy, loan stress, rate extremes, determinism/save/load, hydro and airborne dispatch.       |
| src/testing/SimulationEconomics.sim.test.tsx               | Retain             | Retain deadline/hardening requirements, actual customer billing/rate competition, renewable emissions and proportional carbon fees.                                                                                           |
| src/testing/SimulationEconomicsCeo.sim.test.tsx            | Retain             | Retain all passive full runs and ten-decision CEO playbooks with categories, unique keys and invariants.                                                                                                                      |
| src/testing/SimulationEconomicsCeoSeeds.sim.test.tsx       | Trim               | Retain all CEO playbooks on representative seeds 1 and 20 (seed 7 repeated them); default-seed suite is different.                                                                                                            |
| src/testing/SimulationEconomicsIntern.sim.test.tsx         | Retain             | Retain all passive full runs and one-build Intern balance playbooks with action accounting and invariants.                                                                                                                    |
| src/testing/SimulationEconomicsInternSeeds107.sim.test.tsx | Retain             | Retain registered scenario-107 passive/active Intern seeds 1-20; separate file enables parallel scheduling.                                                                                                                   |
| src/testing/SimulationEconomicsInternSeeds111.sim.test.tsx | Retain             | Retain registered scenario-111 passive/active Intern seeds 1-20; separate file enables parallel scheduling.                                                                                                                   |
| src/testing/SimulationTestHelpers.test.ts                  | Retain             | Retain blocked-tick escape, rejected month counts and precise requested-month advancement.                                                                                                                                    |
| src/testing/TickWorkingStateCeoParity.sim.test.tsx         | Retain             | Retain real live Immer/headless parity through every CEO build/policy/intertie/dispatch playbook.                                                                                                                             |
| src/testing/TickWorkingStateParity.sim.test.tsx            | Retain             | Retain every authored scenario full baseline live/headless output parity; not interchangeable with golden hashes.                                                                                                             |
| src/testing/WeatherHazardBalance.sim.test.tsx              | Trim               | Retain twenty-year hazard invariants, controls and regional hail distributions; clean-run and hail-count checks share one case per location.                                                                                  |
| src/testing/WildfireBalance.sim.test.tsx                   | Consolidate / trim | Retain six-seed enabled/disabled accounting/reliability/solvency and future/unprofiled runs; cut inert obsolete-choice preparedness comparison and tautological nonnegative event-count assertion.                            |
| src/workers/Projection.worker.test.ts                      | Retain             | Retain same-run initialization/cache reuse, city/watershed/seed invalidation and selective failed-load retries.                                                                                                               |

| src/testing/**snapshots**/GoldenOutputs.sim.test.tsx.snap | Retain unchanged | Reviewed protected absolute scenario-output baselines; no rebaseline. |

## Performance follow-up: October 21, 2026

The timing inventory and focused runs pointed to repeated forecast work in Insights. Layer,
preset and viewport controls now reuse a frozen real game and its frozen real projection,
with simulation data reset before each case. Cache-invalidation regressions keep independent
games. The overlapping unsaved/saved preset journeys share their editing setup while retaining
both remounts and restore behavior, and now verify the displayed layer order. An icon-component
assertion was replaced with the enabled, named control it represented.

Projection tests inspect the real generator's arguments and a detached copy of its enumerable
output, avoiding four duplicate twenty-year simulations. Copying before returning preserves
detection of downstream mutations; omitting hidden metadata matches the original equality.

Paired local runs on Node 24.14.0 used `test:ci -- --runInBand --runTestsByPath` with the two
files below and coverage enabled. These are single-run timings, not runtime ceilings or an
estimate of whole-suite savings.

| Suite                                    |   Before |                After |
| ---------------------------------------- | -------: | -------------------: |
| `src/components/views/Insights.test.tsx` | 27.456 s |             23.058 s |
| `src/helpers/Projection.test.ts`         |  6.113 s |              5.833 s |
| Combined suite time                      | 33.569 s | 28.891 s (14% lower) |

All 42 retained cases passed, compared with 43 before consolidation. The focused coverage
runs do not meet repository-wide coverage thresholds on their own. Valid forecast cases passed;
temporary wrong-input and in-place-output mutations both failed at the intended assertions.
The merged preset journey and a viewport case also passed individually. A subagent review
identified output aliasing and mutable simulation-data leakage; both were corrected before
integrated validation.

All fourteen `npm run check:ci` gates passed, including repository-wide coverage thresholds,
long simulations, tick performance, production builds, browser layouts and multiplayer.

Weather validation was already below one second locally. The data-center calibration matrix (later trimmed in the December 2026 pruning pass), simulation seed/difficulty matrices, golden outputs and import safety checks remain:
their distinct domain coverage does not justify further trimming in this pass.

## Pruning pass: December 2026

This pass cut about a tenth of the slowest or most repetitive cases. It overrides earlier "Keep" or
"Retain" notes where they conflict; each cut repeats an equivalence class that a kept case covers.

- **Browser themes.** Spec loops that set a theme but assert no colour, contrast or forced colours run
  in one theme, alternating light and dark across specs. Loops whose assertions depend on the theme
  still run both: `build-options` sparkline stroke, `facility-row-text` idle opacity, `learning-pages`
  and `main-menu` contrast, `intertie-portfolio`/`intertie-upgrade` dialog surfaces,
  `ui-chart-build-polish` card colours and `toggle-borders` forced colours (both app and system
  themes). Loops that used the theme to pick a variant (`challenge` invitations,
  `scenario-major-choices` options) also keep both.
- **Browser matrices.** `facility-details` alignment runs 360, 540, 1024 and 1440 px; multiplayer
  territorial maps run 2 and 4 players; `game-workspace` phone checks run at 360 px;
  `menu-keyboard` drops "Space opens Settings" (native button activation, covered by Space on Play).
- **Jest UI.** Removed absence-only, copy-only and mirror cases, and near-identical `.each` rows (for
  example `GlobalShortcuts` keys that share a binding, `StructureModels` medium size, `CoastModels`
  edges 2, 4 and 5). Direct cancellation after an animation frame and the build forecast cache and
  missing-frame checks still guard behavior beyond the render and forecast parity suites.
- **Jest backend.** Shared-loop matrices keep their ends (`ScenarioRulesSchema` difficulties, couch
  `Bindings` 2 and 4 companies, `Achievements` first and last official IDs, `PeakWindows` hours 0,
  12, 19-21 and 23). Data-center calibration keeps seven climates (about 60 s less). Lookup-table
  mirrors (controller glyphs, currencies, territory technologies, malformed stored settings) and data
  restatements in `data/Facilities.test.tsx` and `CtaColor` were trimmed; `GoldenOutputs` still pins
  their economic effect.
- **Simulation.** CEO playbooks and utility-expansion pressure drop seed 7; expansion pressure drops
  purchase month 110 between 108 and 112; hail probes drop Kansas City and London.
- **Not cut.** Save validation and migration (`SaveGame`, `SaveUpgrade`), share-ID and service-worker
  guards, rule-identity hashing, reducer-level hail order independence, map tile actions that confirm
  a sale, and the main-menu Escape return all stayed.
