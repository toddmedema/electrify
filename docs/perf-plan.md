# Performance checks

Pick the measurement that corresponds to the change. Record the base and candidate commands,
builds, runtime, browser, and device or runner. Compare like-for-like runs and put the before/after
evidence in the PR. See [development workflow](development-workflow.md#choose-local-checks) for
the integrated checks and [run compatibility](run-compatibility.md) when touching simulation code.

## B1 and B7 · Tick and rollover cost

Run `npm run perf:bench`. The [benchmark workload](../src/testing/PerfBench.tsx) measures the same
seeded simulation on a plain state and on a Redux Toolkit Immer draft. It warms both paths before
measurement and includes an in-progress build and a long history. The two gates compare draft/plain
ratios for the overall tick and the median month rollover against
[the committed ceilings](../scripts/perf/bench-baselines.json). Absolute timings and UI
forecast timings help locate the cost. Pair runs in the same process to reduce machine noise.

For presentation stalls, profile the production build around ordinary ticks, month boundaries, and
January. Include a developed save when fleet, history, or chart size matters.
[`frame-budget.spec.ts`](../e2e/frame-budget.spec.ts) measures animation-frame gaps, observed
idle cadence, and long tasks without a fake clock. Start a production web server, then run:

```sh
E2E_BASE_URL=http://127.0.0.1:3189 ELECTRIFY_E2E_ALL_SPECS=1 npm run test:e2e -- frame-budget.spec.ts --project=mobile-390px --project=desktop-1440px --workers=1
```

Use the URL for the running build. A viewport emulates screen size, so use a physical device to
make claims about phone performance or 120 Hz cadence. See
[3D map rendering and performance](map-3d-performance.md) for scene diagnostics.

## B2 · Simulation output

[`GoldenOutputs.sim.test.tsx`](../src/testing/GoldenOutputs.sim.test.tsx) pins the output of seeded
scenario playthroughs in `npm run test:sim`. A performance change should preserve these hashes and
the simulation invariants. Variant and multiplayer hash checks cover other seeded paths. Review
any changed hash against the intended behavior and the
[deterministic math guardrails](../AGENTS.md#guardrails).

## B3/B4 · React and DOM work

The development-only [census](../src/testing/PerfCensus.tsx) exposes React commits, DOM mutations,
and store notification counts through `window.__perf`. [The census spec](../e2e/perf-census.spec.ts) advances
the clock a frame at a time and lets React settle between frames. It measures ordinary ticks, a
month boundary, and build catalog opening. Counts are checked against the
[census baselines](../scripts/perf/census-baselines.json).

```sh
ELECTRIFY_E2E_ALL_SPECS=1 npm run test:e2e -- perf-census.spec.ts --project=desktop-chromium --project=mobile-390px
```

## B5 · Bundle size

Run `npm run build` then `npm run perf:bundle`. The gate checks gzip bytes for main JS and CSS,
initial JS, and all JS against [the bundle baselines](../scripts/perf/bundle-baselines.json).

## B6 · Frame-budget overlay

Add `?perf=1` to a development URL to show refresh cadence, the worst recent frame gap,
and long-task timing where supported. Use `?perf=0` to clear the remembered choice.

## Update baselines

Run the checks against the existing baselines first. For an intentional change, generate the
candidate's manifest with `npm run compatibility:generate`, then run `npm run perf:rebaseline`
to update golden snapshots and tick ceilings. The command also uses any existing `build/asset-manifest.json`
to update bundle sizes, so build the candidate first if you intend to update that baseline.
For the census, add `PERF_UPDATE=1` to the two-project census command. Review the generated diff,
explain each baseline change in the PR, and rerun the affected checks.

[Historical performance measurements and decisions](https://github.com/toddmedema/electrify/blob/ba98179753c4c5ccc9a63534bc90fd4b9f82b595/docs/perf-plan.md)
include the completed optimization roadmap and the before/after lab evidence.
