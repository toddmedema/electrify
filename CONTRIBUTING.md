# Contributing to Electrify

Help make the game more interesting, more understandable, and more fun to play.
Bug fixes, balance improvements, scenarios, interface work, and documentation are
all welcome. [Browse or open an issue](https://github.com/toddmedema/electrify/issues)
to share what you have in mind, especially before starting a large change.

Follow the [README's local setup](README.md#run-locally) to get the game running.
Keep changes focused: the simulation is centralized and several authored data
files are large, so broad rewrites are difficult to review.

## Reporting issues

Use the [new issue form](https://github.com/toddmedema/electrify/issues/new). Include reproduction
steps, expected and actual behavior, and the device and browser where the problem occurs.

## Setup notes

Development commands work in standard Windows, macOS, and Linux shells. The web
deployment script requires a POSIX-compatible shell such as Git Bash.

For online accounts and leaderboards, ask a maintainer for a Firebase API key.
Put it in a git-ignored `.env.local` file at the repository root, then restart the
development server:

```dotenv
REACT_APP_FIREBASE_API_KEY=your-key
```

## Find your way around

Use the [repository map](AGENTS.md#repository-map) to find the code that owns a feature.
The [simulation guide](src/testing/README.md) explains how to run the game reducer headlessly
to check balance. See [weather and assets](docs/weather-and-assets.md) for data and artwork
changes.

## Style guide

Format the files you changed with the repository Prettier settings. See the
[development workflow](docs/development-workflow.md#choose-local-checks) for commands.

Lint rules live under `eslintConfig` in `package.json`, on top of the create-react-app
defaults. `npm run lint` runs with `--max-warnings=0`, so anything it reports fails CI. The
rules worth knowing about, and why they are on:

- **`@typescript-eslint/no-explicit-any`** -- `any` switches off checking for everything
  downstream of it, and the ones this codebase had were hiding real bugs. If you genuinely need
  one, disable it on the line with a comment saying why.
- **`no-console`**, allowing `warn` and `error` -- `console.log` is for debugging and should
  not survive review. Warnings and errors are how the game reports real problems, so they stay.
- **`@typescript-eslint/no-unused-vars`**, including caught errors -- an error that is caught
  and never looked at is usually a swallowed bug. Prefix with `_` (`catch (_err)`) to say the
  swallowing is deliberate.
- **`eqeqeq`** (`null` exempt), **`no-var`**, **`prefer-const`**.

## Check your changes

Use the [development workflow](docs/development-workflow.md#choose-local-checks) to select local
checks, run affected browser specs, and interpret or retry a failed check.

## Open a pull request

Fork the repository and create a focused branch from `master`. Add tests for new
behavior and regressions, then open your pull request against
[`master`](https://github.com/toddmedema/electrify/tree/master).

Explain the problem, the resulting behavior, and how you verified the change. Record the
commands, results, and any remaining validation in the PR. Include screenshots for visible
interface changes, with desktop and mobile views when responsive behavior is involved.
Attach the screenshots to the PR. For simulation changes, include the scenario or invariant
evidence that supports the new behavior.

When behavior changes, update the existing reference people use for it. Keep review
measurements and other PR-specific evidence with the PR. Preserve reusable sources and
reproduction steps with the feature. See [performance checks](docs/perf-plan.md) before
changing performance baselines.

## Debugging

The app supports the [Redux DevTools browser extension](https://chromewebstore.google.com/detail/redux-devtools/lmhkpmbekcpmknklioeibfkpmmfibljd)
for inspecting application state.

## Questions?

Email [Contact@Fabricate.io](mailto:Contact@Fabricate.io).
