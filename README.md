# Electrify

Build power plants, keep the lights on, and make your grid cleaner. Electrify is a
mobile-friendly tycoon game about electricity markets, where weather, fuel prices,
and unexpected events put your plans to the test.

**[Play Electrify](https://electrifygame.com)** in your browser, on desktop or mobile.

![Electrify gameplay: a fleet of power plants, supply and demand forecasts, and upcoming events](public/images/gameplay-preview.png)

## Run locally

Install **Node.js 26** and **[Git LFS 3.2 or newer](https://git-lfs.com/)**, then:

```sh
git clone https://github.com/toddmedema/electrify.git
cd electrify
git lfs install
git lfs pull
npm ci
npm run check:assets
npm start
```

Open [localhost:3000](http://localhost:3000). The app reloads as you edit.
Online accounts and leaderboards need a Firebase API key from a maintainer; see
[setup notes](CONTRIBUTING.md#setup-notes).

## Start contributing

There are plenty of ways to help: tune game balance, write a scenario, improve a
tutorial, fix a bug, or make the interface easier to use.

- [Browse issues](https://github.com/toddmedema/electrify/issues) to find work or
  share a bug report or idea.
- Read the [contributor guide](CONTRIBUTING.md) for repository conventions and how to
  submit a change. The app uses React 18, Redux Toolkit, and TypeScript.
- Keep your pull request focused and explain what changed and how you checked it.

## Explore further

- Choose local checks, run browser tests, or diagnose CI in the [development workflow](docs/development-workflow.md).
- Run scenarios and investigate game balance with the [headless simulator](src/testing/README.md).
- Measure simulation, rendering, and bundle size with the [performance checks](docs/perf-plan.md).
- Add cities, update weather, or work with artwork in the [weather and assets guide](docs/weather-and-assets.md).
- Edit scenario pages and generate metadata with the [public pages guide](docs/site-pages.md).
- Deploy the website and run production acceptance checks with the [release guide](docs/releases.md).
- Build the offline app or prepare a release with the [desktop and Steam guide](docs/desktop-steam.md).
- Create and share community scenarios with the [modding guide](docs/mods.md).

## License

Electrify is source available under the [MIT License with Commons Clause](LICENSE.md).
The Commons Clause is a condition on the MIT License, not an alternative license.

You can use, study, modify, and share Electrify subject to these terms. The license
does not permit selling the software as defined by the Commons Clause: providing
a product or service for a fee or other consideration whose value derives entirely
or substantially from Electrify, including paid hosting and related consulting or
support services. See the [full license](LICENSE.md) and
[Commons Clause FAQ](https://commonsclause.com/) for the scope of this restriction.

Versions containing this license notice use the combined license. Versions
previously distributed under MIT retain their MIT permissions. Third-party
components and assets with separate license notices retain their own licenses.

## Modding

Community scenarios work in solo play and co-op in the Steam/desktop edition.
Open **Mods** to import a JSON file or browse Steam Workshop. Choose **Play** to
review a scenario's setup, goals and announced events before starting. Co-op guests
receive the host's scenario without installing it. Modded games are unranked and
earn no official scores or achievements.

Installed scenarios work offline. Updates apply to new games; existing saves keep
their rules even if you update or remove the package.

To create a scenario, choose **Save authoring template**, edit the JSON, then
reimport it to try your changes. You can change costs, schedule events, offer
choices, set goals and reuse bundled challenge arcs. Packages contain data only;
scripts and custom media are unsupported.

Start with the [authoring guide](docs/mods/authoring.md) and
[example packages](docs/mods/examples/README.md). Use the
[format reference](docs/mods.md) for fields and limits, and the
[arc reference](docs/mods/arc-reference.md) for reusable challenge content.

To share, send the JSON file directly or connect to Steam and choose **Publish**.
After editing, reimport with the same `id` and choose **Upload update** to update
its Workshop item. Complete Steam's Workshop agreement if prompted.
