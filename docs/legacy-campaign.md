# Legacy campaign

The Campaign entry on Choose a game opens a fictional Northern California utility from
1882 through 2061. Each of its nine CEO terms lasts 240 simulated months. The existing
speed controls still simulate every tick; a completed objective never skips the remaining
years. The company pauses at a handover until the player continues or saves and exits.

| CEO term                               | Distinct required objective                                                                           |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| First Light (1882–1901)                | December electricity revenue covers December operating costs by 1885.                                 |
| Beyond the Dynamo (1902–1921)          | End the term with 150% of opening customers, capped at 95% of the addressable market.                 |
| Affordable Growth (1922–1941)          | End the term with a billed rate within 110% of the frozen reference benchmark.                        |
| Everybody Plugs In (1942–1961)         | Achieve reachable supply headroom of at least 10% of the opening peak by 1952.                        |
| The Power You Don't Build (1962–1981)  | End the term saving at least 5% of eligible home and business electricity through efficiency.         |
| The Price of Power (1982–2001)         | Have cash covering one month of operating costs by 2000.                                              |
| The Sun Moves the Peak (2002–2021)     | End the term serving at least 99.5% of evening demand, between 17:00 and 21:00.                       |
| Renew the Grid (2022–2041)             | Retire oil equipment commissioned through 2000 by 2035.                                               |
| A Different Kind of Growth (2042–2061) | Keep cumulative operational, imported and construction emissions within the frozen whole-term budget. |

Only the first term initializes a company. Later terms preserve facilities and their purchased
engineering, construction progress, hydro-site claims, loans, cash, customers, price memory,
program cohorts, interties, and the continuous 1882-based clock. Customers are game-scale
accounts; a handover never replaces them with a new starting population. A company that avoids
oil or import dependence can legitimately avoid the corresponding shock.

First Light opens with 75 kW of steam capacity. Each term's generator slider opens at the
smallest step covering forecast peak demand within the available technology and site limits.
Demand rises by 35% in 1884, 40% in 1890 and 50% in 1896.

A municipal grid below 50,000 demand-adjusted opening accounts starts with one district
per 5,000 accounts, rounded up, or one plus the number of twenty-year periods since 1882,
whichever is larger. Larger grids use the full survey. The footprint stays fixed between
handovers. Each district adds a neighboring utility and a downtown tile. Once downtown
fills, each further district adds two utilities. The first offer favors land beside the
connected city core. Acquired utilities stay on the board.

The Golden Gate crossing stays reserved until the bridge appears in 1937.

Each CEO earns points for service and closing net worth and loses points for unmet demand
and emissions. The [scales](../src/data/LegacyCampaign.ts) change each term. One service point
takes 400 MWh in First Light and 150 GWh in the final term. Scores are uncapped.
Completing all nine terms submits their sum under ID 117, season 4. Intermediate
handovers and failed campaigns do not submit scores. Campaign setup and the final result show
the campaign leaderboard, with the usual difficulty filters and personal bests.

IDs 117–125 resolve native definitions without adding them to the
challenge catalog. Public links to any of these IDs open campaign setup. The headless simulator
can initialize the later definitions as independent balance fixtures; the player cannot use
them to bypass inheritance.

## Rules and money

Campaign goals have exactly two timing forms: **by YEAR** means one check at the end of
December of that year; an **undated goal** is checked once at the end of the CEO term.
A completed checkpoint stays complete. Earlier debt, prices, service or reserves do not fail
a goal, and later changes do not reopen a completed milestone. Monthly measurements use the
checkpoint month's data rather than a multi-year average. The carbon budget still counts
all term emissions, but its verdict is made only at term end. These timing changes apply to
campaign definitions; existing challenge and mod goals retain their authored behavior unless
explicitly marked as checkpoints.

Every term requires solvency, reliability and one historical objective. The handover
dialog previews the incoming CEO's goal from the company they will inherit.
Completed terms retain the goals and verdicts recorded under their original rules.

Financial coverage excludes grants, capital purchases and loan principal; it includes fuel,
maintenance, imports, interest, carbon charges and program expenses. Efficiency uses measured
saved energy divided by eligible gross load, not the program switch or an unweighted average.
Evening service has its own tick-level energy meters. Reserve uses the lowest reachable headroom,
not nameplate capacity or an average that could hide shortages. Paused old oil plants still count;
newer replacements and equipment not yet commissioned by 2001 do not. A company that already
retired this cohort has legitimately fulfilled that goal. Missing measurements cannot earn a pass.

Each term's bounded rules compile on a local 240-month clock. The trusted runtime translates
events and reports to the continuous clock while objective evidence stays local. Completion
records archive their bounded evidence, recomputed verdicts, and debriefs. Save import checks
the generation sequence, physical and financial baselines, and evidence, including after the
global clock passes 1,200 months. These corruption checks do not authenticate edited saves.

Cash and purchases use the current year's nominal dollars. The campaign's affordability goal is frozen in the CEO term's final-year nominal
dollars and compares directly with actual billed rates. Published targets are rounded to three significant digits;
the displayed value is the enforced limit. Large goal amounts use k/M/B suffixes. The
authored competitor benchmark is rebased at each handover, independently
from the player's price; price memory is preserved. Opening cash is the down payment for the
100 kW steam quote plus six months of opening forecast operating outlay.

Archived terms can include a published debt target scaled to opening peak demand.
The frozen conversion factors let cold imports verify those recorded goals.

The final carbon budget is a planning proxy: opening representative-month average demand,
annualized to 8,760 hours and twenty years, at 0.25 tonnes/MWh with a 1.3 demand allowance.
It is frozen before play and includes the simulation's operational, import, and construction
emissions. It is not a claim to predict twenty years of consumption or to reproduce SB 100.

These targets are authored board requirements, not historical regulations. The themes draw on
[early commercial electricity](https://edison.rutgers.edu/images/archive/innovations/EL/PearlStreetHeadnote.pdf),
[California's regional grid development](https://seuc.senate.ca.gov/background-electricity-policy),
[postwar electricity growth](https://docs.cpuc.ca.gov/published/report/3822.htm),
[the efficiency response to the 1970s crisis](https://www.energy.ca.gov/about/50-years-energy-leadership),
and [CAISO's evening flexibility analysis](https://www.caiso.com/Documents/FlexibleResourcesHelpRenewables_FastFacts.pdf).
Customer growth represents aggregate accounts, not equitable geographic access. The crisis goal
teaches liquidity under constrained supply: [GAO's account](https://www.gao.gov/assets/a234932.html)
also identifies market power and market-design restrictions, which this game does not reconstruct.
The oil cohort is a fictional modernization commitment, not a universal 30-year retirement law;
[California's cooling policy](https://waterboards.ca.gov/water_issues/programs/ocean/cwa316/index.html)
permits retirement, repowering and retrofits, with reliability extensions. The final budget is a
future planning exercise; [SB 100](https://www.energy.ca.gov/sb100) concerns annual retail sales,
not this simulation's cumulative lifecycle emissions measure.

## Historical data and explicit assumptions

Each term's scenario data in `src/data/LegacyCampaign.ts` turns on what the campaign does
differently. The engine reads generic `ScenarioType` fields, so a custom or modded copy gets none
of it. `periodTechnology` selects the engineering, availability, and scale assumptions in
`src/data/LegacyEra.ts`. They run through the normal facility quote path before inflation,
difficulty, and LCOE. The operating asset retains its purchased vintage. The catalog's normal
modern path is unchanged.

- Early steam uses the existing Coal identity, 50–500 kW sizes, a 138 Btu/Wh heat rate, and
  authored small-project capital and operating costs. The 1902 and 1922 vintages improve new
  equipment; old plants do not improve automatically.
- Four fictional, dated Sierra hydro sites use the existing reservoir dispatch and permanent
  site ledger. Their capacities and costs are authored proxies, not reconstructions of dams.
  Each occupies surveyed freshwater on the SF map: First Falls at (13, −9), Upper River at
  (16, −11), Valley Reservoir at (18, −13), and Regional Reservoir at (18, −18).
  In January 1892, players can spend $15,000 on a private survey to open First Falls three
  years early. Waiting for the free public survey leaves one year before demand rises 50% in 1896. The survey only opens the site. Players still fund the dam and the line separately.
  The board reserves the sites from the start and extends to each unlocked dam if needed.
  The dam order buys every unowned tile along the shortest legal route to the grid. Players pay
  the connection price up front even when financing the dam. Canceling or selling the dam keeps
  the land and reopens the site.
- Regional line prices use the same terrain and distance charges for individual and automatic
  purchases. Before 2005, the engine converts the 2005 cost to the purchase year's dollars. Local
  feeders start at 3% of that cost in 1882. Their share rises to 100% in 2005 by adding 97
  percentage points times the squared fraction of the period elapsed. Reservoir capacity sets
  the generation limit independently. Later generations validate receipts at the purchase date.
- Postwar Oil represents steam generation, with slower response and the national 1955/1960
  steam heat-rate benchmarks. Gas combined cycle, geothermal, wind, solar, nuclear ordering,
  and storage retain explicit regional availability dates.
- Before 1980, seeded weather resamples complete recorded 1980–2019 years with city/basin
  coherence. Native campaign calls explicitly opt into this historical model. Before 1975,
  fuel prices use the first available receipts scaled by modeled CPI;
  the 1973–74 oil transition is authored. The recorded 1979 and 2000–01 shocks are not doubled
  by event multipliers. Pre-1913 CPI is held flat and early prime is modeled at 6%.
- Efficiency and curtailment open in 1973, time-of-use in 1982, rooftop solar rebates in 2000,
  and home battery enrollment in 2022. Managed charging opens once the local fleet and
  charging load can provide meaningful relief. The catalog, commands, and forecasts use the same eligibility.
- Crisis corridor limits, future demand steps, and future emissions targets are scenario
  assumptions. Absolute corridor limits use frozen opening demand/capacity, so later upgrades
  do not silently change the authored event's surviving MW.

Research context and the accepted design are in
[issue 611](https://github.com/toddmedema/electrify/issues/611#issuecomment-6567837989).
Source comments distinguish observed benchmarks from authored engineering and cost proxies:
[IURC historical glossary](https://pubs.naruc.org/pub/DD7DB67E-1866-DAAC-99FB-36526B06C7C6#page=87),
[EIA national steam heat rates](https://www.eia.gov/totalenergy/data/annual/txt/ptb1206.html),
[BLS annual CPI](https://www.bls.gov/regions/mid-atlantic/data/ConsumerPriceIndexAnnualandSemiAnnual_Table.htm),
and [Rutgers' Pearl Street account](https://edison.rutgers.edu/images/archive/innovations/EL/PearlStreetHeadnote.pdf).
Pearl Street's district investment is not treated as generator-only capital cost.

## Verification

Focused suites cover legal sub-MW quotes, vintage preservation, dated hydro claims, weather
reload determinism, program gates, projected term clocks, loan settlement, all nine handovers,
and save rejection for manipulated context or evidence. The headless campaign suite exercises
real construction, pricing, cash, dispatch, objective windows, and successive CEO terms.
The browser campaign spec checks entry placement, setup, an actual financed 50 kW purchase,
and saved handovers in both themes at desktop, 390 px, and 360 px widths. Its near-boundary save
fixture tests the interface and continuity; the headless simulation separately tests economics.
