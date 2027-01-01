# Hosted CI and diagnostics

[The Test Code workflow](../.github/workflows/workflow.yml) owns the current job matrix. It
compiles the shared web and desktop renderers once, runs CPU checks independently, shards
production-browser tests, and packages separate native depots. Desktop integration consumes
the shared renderers and runs packaged Electron journeys on Linux under Xvfb. The platform jobs
verify native packaging on Linux, Windows, and macOS. See the
[required merge gate](development-workflow.md#merging-to-master) for which outcomes allow a merge.

Each worker runs its heavy phases in sequence. The CPU worker runs covered units and static checks
alongside a separate simulation worker. Each restores its own transform cache. Desktop
integration restores the world-advance cache. Native package workers use a lean locked
dependency profile. Test workers restore the full locked toolchain.

For a windowless reproduction of both workers, use Java 21 and run
`npm run compatibility:generate` and `npm run icons:generate` before
`npm run test:ci-all -- --group=cpu`. To reproduce a single worker, use `--group=cpu-checks`
or `--group=simulation`. The CI harness suppresses redundant generation hooks.
For ordinary local checks, use the [development workflow](development-workflow.md#choose-local-checks).

Workers upload `diagnostics-cpu-attempt-<attempt>`, `diagnostics-simulation-attempt-<attempt>`,
`diagnostics-browser-<shard>-attempt-<attempt>`, and `diagnostics-desktop-attempt-<attempt>`
even when a phase fails. Use the attempt number to select the report for the job you are
diagnosing. Each Jest worker uploads its suite manifest. CPU diagnostics also include coverage.
Browser, multiplayer, and controller diagnostics preserve failing action traces and screenshots,
including failures that pass on retry. Packaged Electron includes DOM and network traces. Each harness saves
`test-results/ci-<group>.json` with the tested commit and tree, runner metadata, phase results,
and timings.

## Reliability evidence

`npm run ci:history -- 100` groups recent failed PR runs by stable test file/title across
viewports, shifted source lines and branches. It counts each run once per test or gate,
separates passed retries, and links the contributing runs. It reports unreadable logs instead
of treating them as passes. Counts describe the latest attempt of each run; a later successful
rerun provides another execution of that test.

Run `npm run ci:history -- --master 20` for recent `master` pushes. It separates
cancelled coverage, tests that passed on retry, tests that stayed red, and
runner-acquisition failures confirmed by job annotations. These signals can
overlap on the same run.

To compare a green PR and a red `master` run, read `source.tree` in their
`ci-browser.json` reports or use the trees of the actual checkout SHAs in the job
logs. A different tree needs a diff before assigning a cause. On matching trees,
compare first attempts by spec, test title and project in the Playwright JSON
reports. Report the first-attempt failures, median and slow-tail case durations,
and the slowest shard's elapsed time. Use the same Playwright version, artifact
and runner settings when measuring a timing change. Include all shards in coverage
counts and report queue time and total runner minutes separately.

## Downloadable QA builds

Run **Test Code** manually with **Archive and upload all three verified offline desktop builds**
enabled, or `gh workflow run workflow.yml --ref <branch> -f qa-artifacts=true`. This runs the
full workflow. PRs retain diagnostics but omit downloadable archives. Tar preserves
executable permissions; compressed archives upload without another compression pass.

[Historical workflow timings and isolation notes](https://github.com/toddmedema/electrify/blob/ba98179753c4c5ccc9a63534bc90fd4b9f82b595/docs/ci-performance.md#timing)
record the measurements made during the CI split.
