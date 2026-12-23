# Across the Valley

Scenario 116 is a fictional Vermont Investor utility, January 2005–December 2024.
Acquire three competing utilities by December 2014. Build facilities, sign power
agreements, and connect land as your service area grows. All owned customers and
facilities share one company power pool. Acquisitions need no additional intertie. Champlain starts with a 300 MW
regional intertie for market purchases and sales.

The scenario is data on the standard game, with no engine logic of its own. It
plays on Burlington's [regional map](regional-maps.md), the board every
single-player scenario uses, and its neighbors are declared as
`ScenarioType.utilityMarket` in `src/data/UtilityExpansion.ts`: competitors with a
real town, latitude and longitude, plants, debt, supply contracts, dated notices and
the acquisition goal. Any scenario can declare one. A mod based on it inherits the
declaration.

Inherited nuclear and Québec hydro commitments retain their original dates.
Each deal transfers the seller's customers and operating plants. Regional deals
also transfer debt and inherited power contracts. Buying the seller leaves the regional intertie in service. Competitor tiles can't be connected.
Connect your own land until it borders one of the seller's tiles, then acquire
the utility. Connection prices and timing are in [territories](territories.md).

## The board

The map is the usual low-poly 3D hex board, following the visual direction in
[issue 603](https://github.com/toddmedema/electrify/issues/603). It is centered
on Burlington and extends to include every competitor. Small, medium and large cities indicate customers.
Plains, forest, hills, mountain, river and lake have distinct terrain meshes, with
separate upright cities, generators, storage and towers. The simulated day drives
sun/moon lighting and simple shadows. The map requires WebGL2. See
[the 3D style](map-3d-style.md).

Each hex holds one facility or a city; construction reserves its slot immediately.
Competitors show their authored plants until you buy them. Empty developed hexes
show towers and automatic wires to adjacent developed cells of the same utility.
Selecting an individual hex opens its floating facility, city or construction
surface. Empty owned tiles select their build destination automatically.
Selecting a vacant, connectable tile shows its connection price in the inspection,
where **Connect** starts the hookup while the map stays open.
**Build** lets players choose a technology and size first, then compare compatible
connected sites. Inspection spends nothing. The selected site shows project costs,
expected output and commissioning date; only explicit confirmation starts construction.
The map stays visible while Fleet, Agreements and the other dock icons open one
inspection or tool panel; selecting the active icon closes that panel. There is no
separate Map button. Terrain and structures fade slightly with distance from company
land. Signing an agreement or operating an intertie does not change the fading. The wires
are visual and add no transmission management. Utility names float above their land,
with the player labeled "You" and distinct ownership borders. Native map buttons
support keyboard, touch and controller selection without a numbered key.

Towns add homes, shops and workshops as their modeled long-term residential,
commercial and industrial demand grows. Each January the map compares the
town's public sector profile with its opening profile. A sector adds one block
once its increase reaches 5% of the town's opening demand across those three
sectors. The buildings reflect regional market growth and each town's starting
demand mix. The city inspector shows current demand for owned cities and
estimated demand elsewhere.

## Neighbors

Each competitor's town and plants stand where its real coordinates fall on the
regional map, 10 km to a hex. A town on water or on another site moves to the
nearest free land hex. Every site stays within 18 rings of Burlington, and nothing
the company builds or buys moves them. See [regional maps](regional-maps.md).

| Utility                    | Town                 | Rings out | Customers | Listing (2005) | Plants                                |
| -------------------------- | -------------------- | --------: | --------: | -------------: | ------------------------------------- |
| Vergennes Electric         | Vergennes            |         4 |    16,000 |         $58.6M | 55 MW gas peaker                      |
| Bristol Power              | Bristol              |         4 |    16,000 |         $58.6M | 55 MW gas peaker                      |
| Waterbury Light & Power    | Waterbury            |         5 |       400 |         $26.2M | 30 MW oil                             |
| Middlebury Municipal Light | Middlebury           |         6 |       400 |         $26.2M | 30 MW oil                             |
| Valley Electric            | Rutland              |        11 |   159,000 |          $410M | 45 MW hydro, 27 MW oil, 11 MW biomass |
| Ridge Electric             | White River Junction |        13 |    50,000 |          $260M | 100 MW gas CC, 60 MW wind, 20 MW oil  |

The four municipal utilities carry no debt, contracts or network upkeep of their own. A listing is
the town's connection price plus its plant at its opening book value: $32 million
for a residential town or $12 million for an industrial one, $3 million for the
plant's parcel, and the plant's value at 15 years old. Residential towns add
16,000 accounts. Industrial towns add 400 service accounts, each with demand
equivalent to 20 ordinary accounts. Account transfers scale with the existing dated
market growth and update the company's demand mix. Valley Electric and Ridge Electric
add $200 million and $100 million of debt, fees of $5 million and $3 million, dated
power contracts and service-network upkeep.

## Authored portfolios and historical references

The three utilities, their ownership, fleet capacities,
source entitlements, network costs, base prices, deadlines and geographic
service areas are game assumptions from [issue 683](https://github.com/toddmedema/electrify/issues/683).
They are not a reconstruction of Green Mountain Power, Central Vermont Public
Service, VELCO, Hydro-Québec or ISO New England ownership or contracts.

The scale references are GMP's approximately 90,000 customers, 2.01 TWh retail
sales, 351.9 MW peak and 10.38 cents/kWh blended rate in 2005
([GMP 2005 SEC report](https://www.sec.gov/Archives/edgar/data/43704/000004370406000023/gmpform10k2005.htm))
and CVPS's approximately 159,000 customers, 2.20 TWh metered sales and 406.1 MW
peak in 2010 ([CVPS 2010 SEC report](https://www.sec.gov/Archives/edgar/data/18808/000001880811000007/fm10kye2010.pdf)).
The reference years differ. CVPS's 2.36 TWh native-load supply requirement includes
losses and is not its metered retail energy. Ridge Electric is wholly fictional.

The 2011 CVPS acquisition headline was approximately $472.3M equity and $230M debt
([issuer announcement](https://www.sec.gov/Archives/edgar/data/18808/000114036111036498/ex99_1.htm)).
The [BLS annual CPI-U series](https://www.bls.gov/opub/mlr/2019/highcharts/data/paulin-fig2.stm)
converts these to approximately $410M and $200M in 2005 dollars, using
195.3/224.939. These are valuation references, not exact adjusted closing cash.
Regional base prices, assumed debt, fees and service-network O&M are authored
in 2005 dollars and indexed to the purchase month. In new games, seller
generators start between four and 30 years old, using the game seed
and each plant's identity. Every quote replaces the opening fleet value in the
listing with the seller fleet's current depreciated value.

The $0.105/kWh retail-style rate accompanies explicit service-network O&M; no
additional generation-share discount applies. Assumed loans use 5% fixed interest
and 240 remaining months, while new purchase borrowing uses the player's credit
rate and the existing 360-month purchase terms. Equipment carries its calendar
age and receives no new construction-emissions charge when acquired.

Purchased nuclear power has zero operating CO2, not zero lifecycle emissions.
Québec hydro purchases retain the existing Québec market intensity series.
Regional purchases and pools use the rounded ISO-NE Table 5.4 generation-intensity
proxy: 417 kg/MWh in 2005, 376 in 2010 and 354 in 2011, interpolated and held at
354 through 2024 ([ISO-NE 2011 emissions report](https://www.iso-ne.com/static-assets/documents/genrtion_resrcs/reports/emission/2011_emissions_report.pdf)).
These are average operating-generation intensities, not marginal or lifecycle
rates. Prices, source-interface ratings, fixed 95% deliverability and Valley's
January 2017 nuclear-cap reduction are authored assumptions; that date makes no
claim about Vermont Yankee's closure.

## Weather and demand calibration

The existing `scripts/fetch-weather.js` pipeline fetched separate 1980–2025 ERA5
records via Open-Meteo for Burlington (44.4759, -73.2121), Rutland (43.6106,
-72.9726) and White River Junction (43.6489, -72.3193). Each binary contains
13,248 hourly observations of the game's representative monthly days. All three
records resolve to `America/New_York`; all locations have `VT` state metadata and
therefore use the shared fuel-heating archetype. The merged company uses
Burlington weather for its one operating area. The other records remain authored
location data. The shared runtime retains its established 2019 historical cutoff; subsequent play uses
seeded weather forecasts, while the downloaded later observations remain on disk.

Seller-profile calibration fixes each utility's accounts, disables customer
switching and growth, and uses neutral pricing. It evaluates the real `areaBaselineDemand` and
`demandByTypeAt` helpers at every quarter-hour of the 2005 weather. Structural
end-use growth is frozen while fitting. Shape exponent is fitted to peak/mean;
scale is fitted second to annual delivered energy, using the game's normal
representative-day annualization. Account counts are never fitting parameters.

| Utility   | Accounts / addressable pool |    Demand exponent |       Demand scale | Fitted annual MWh | Fitted peak MW |
| --------- | --------------------------: | -----------------: | -----------------: | ----------------: | -------------: |
| Champlain |            90,000 / 180,000 | 1.1099837624991467 |  6.595735259684209 |         2,000,000 |            352 |
| Valley    |           159,000 / 318,000 | 1.1856851657201783 | 4.1378209720279155 |         2,200,000 |            406 |
| Ridge     |            50,000 / 100,000 | 0.9882172536490237 |  5.877229717601884 |         1,000,000 |            160 |

`src/data/UtilityExpansion.test.ts` checks annual energy within 5% and peak within
10%. The acquired portfolio contributes to one combined demand profile and sector
mix; it does not keep its own customer population, weather or dispatch.
Old callers retain their original demand calculation exactly. Later regional
end-use trends continue normally; no data-center or mining block is scheduled.
Acquired facilities join the existing fleet and use the same operating-area
weather. Terrain draws the map but leaves wind speed and construction cost
neutral; the [terrain modifiers](terrain-modifiers.md) apply on co-op boards only.

Existing Champlain and Valley hydro plants have bounded, explicitly fictional
inherited inventory claims. The catalogue provenance names the issue rather than
claiming these are researched historical sites. New conventional hydro and
geothermal follow the regional map's resource rules. Acquired reservoirs activate
at half full.

## One combined company

An acquisition adds the seller's current customers and addressable market once.
After that transfer there is one customer count, one demand profile, one fleet,
one policy ledger and one dispatch calculation. All generation and storage can
serve the combined load. There are no service-area selectors, separate customer
retention tests or internal transfer-capacity constraints.

The combined demand profile blends the authored portfolios using their fixed
customer counts to weight demand scale and shape. Sector shares use customer
counts multiplied by demand scale. The resulting composition applies to one
evolving company customer count and Burlington weather. Customer switching and
growth apply to the whole company. Existing customer-program installations, stored
energy, incentives and historical benefits are preserved at their actual amounts;
buying customers does not install another copy of that equipment.

Acquisition receipts retain target identity and timing for purchased-power
contracts, scenario progress, and transaction validation. Corporate borrowing
and the non-resellable service-network assets remain in their financial ledgers.
They do not track separate operating customer populations. Network impairment
uses combined company retention while each asset keeps its purchase vintage and
480-month depreciation schedule.

A purchase during Keep playing leaves the recorded mission result final.
Valley's nuclear purchase drops from 160 MW to 80 MW in January 2017, and all bounded
purchased-power rights serve the combined company without external resale.

Inherited Ridge gas keeps a fixed $147,475 opening cold-weather package value,
quoted by the normal winterization owner for 100 MW in January 2005. This authored
book component keeps offline save validation exact; new construction and
retrofits continue to use current dated quotes.

## Renewal and replacement decisions

The service network has an inherited cost floor. Its annual operating cost scales
with the combined customer's count relative to the acquired portfolios' authored
opening accounts, with no discount below that opening cost. Routine maintenance
and renewal are included in this operating budget and follow ordinary monetary
inflation; there are no dated renewal-cost jumps. The opening costs are authored
game assumptions, not estimates of historical Vermont utility spending. The live
simulation, forecasts and company offers use the same `utilityNetworkAnnualOM`
owner. Offers show the incremental combined-company cost, which can differ from
the seller's standalone cost.

The dated purchased-power changes are visible before acquiring a utility.
Valley's nuclear right falls from 160 to 80 MW in January 2017 (152 to 76 MW
deliverable). In January 2020, Champlain's 100 MW nuclear right ends, both Québec
rights fall from 120 to 60 MW (114 to 57 MW deliverable), and Ridge's firm pool
falls from 40 to 20 MW (38 to 19 MW deliverable). Remaining agreements retain
their existing real prices. Players can sign a standard agreement, buy spot power on
the remaining intertie capacity or build their own supply. The Valley reminder arrives in 2013, and
the common 2020 change is announced in 2016. All remaining inherited purchases
end in January 2025. Events lists that final cutoff for players who keep
playing. New agreements must fit within the remaining scenario term.

Use **Acquire** from any competitor's tile to review price, customer transfer,
plants, and expected supply margin. Every offer lists the operating plants it
transfers. Regional offers add financing and dated power contracts. Confirmation
requires connected land that borders one of the seller's tiles, an up-to-date
quote, and enough cash. Agreements shows the forecasted cash impact against
omitting the agreement rather than assuming unlimited substitute purchases.

Drag a supply agreement higher in **Fleet** to use it first when your grid needs power.
You can put an inherited agreement ahead of a newly signed one. Your firm supplier
still earns its minimum payment on the power it had ready.

Scenario's Supply plan shares the existing tariff-sensitive projection. It shows
the next year's customer count and peak demand, the first projected month below
the difficulty's service threshold and future contract limits. Preparation dates use the real dated, difficulty-scaled quote
for a reference 150 MW combined-cycle plant. Other projects and demand programs
remain choices; the reference does not claim to cover the whole forecast gap.

A mod based on any scenario with a `utilityMarket`, Across the Valley included,
inherits its competitors, contracts, notices and ownership goal. It keeps the
base's opening so the dated seller portfolios stay consistent: start year, term,
starting customers, demand scale, location and starting fleet. For Across the
Valley that is the 2005 Burlington opening, 90,000 customers and 240 months.
Cash, tariffs, construction/program modifiers and authored events remain
customizable. The base's ownership goal is inherited unless the package replaces
it. Importing only the official arc into another base adds no global shock:
utility ownership and dated seller contracts belong to the base.

## Verification and balance

The reusable fixture is `src/testing/UtilityExpansionBalanceFixtures.ts`; the
runner is `src/testing/UtilityExpansionBalance.sim.test.tsx`. Full authoring
coverage uses seeds 12345, 1 and 7 at every difficulty: each target with cash and
financed purchases, firm and mixed portfolios, independent-generation and unprepared controls,
and an optional purchase of both targets.

```sh
ELECTRIFY_EXPANSION_BALANCE=full \
ELECTRIFY_EXPANSION_BALANCE_REPORT=/tmp/electrify-expansion-balance.json \
npm run test:once -- UtilityExpansionBalance --runInBand
```

Reports record company-wide energy, finances, customer retention, accepted
transactions and the acquisition outcome. Early losses are not evidence about
later events. Current-format saves persist the aggregate customer and market
totals, transaction and financial ledgers, and one forecast timeline.

Each purchase in the matrix first connects land to the seller's border through the
real connection command, so the cases include that spending. Separate controls
check that unused finite agreements still charge their minimum and that acquired supply uses its own interface. Legacy saves also check that a purchase
from a neighboring utility ends when its seller joins the company.

Prepared cash and financed portfolios track full-term service, acquisitions, customer
retention and financial invariants. The inherited-only controls switch off spot purchases to isolate the
2020 loss of contracted coverage. CEO cash plans also exercise neighboring acquisition dates in
January and May 2014. Report current integrated outcomes with the PR;
historical physical-routing results do not establish this revision's balance.

The save regression uses a normal first-year rollover with inactive optional
customer-battery meters, raw validation before JSON normalization, and a full
IndexedDB write/read/reopen. Chart accumulation omits absent optional meters while
preserving zero values. Malformed untrusted chart records remain rejected. This
catches the annual autosave failure that JSON-only round trips had hidden.
An additional regression plays a natural early acquisition through a terminal
reliability loss, then writes and reopens its raw result in IndexedDB. The immediate
ownership verdict omits a cleared optional reason instead of retaining an own
undefined value; strict untrusted-result validation remains unchanged.

## Production performance

The combined-company model uses the original tick and bundle budgets from
`master`, with the existing 10% bundle tolerance. Current production measurements
are reported with the integrated PR checks. No npm dependencies are added.
Web and desktop production builds use two Terser compression passes while
preserving CRA's other compiler and profiling options and the existing bundle ceilings.
Scenario 116's economic outputs reflect the combined
model; earlier scenarios retain their seeded economic outputs. Six variant
result hashes also reflect the clarified retention-definition text. Restoring
only that sentence in memory reproduces all six earlier hashes exactly.
