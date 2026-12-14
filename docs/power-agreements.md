# Power purchase agreements

A scenario with neighboring utilities declares finite power contracts in its
`utilityMarket`. Players acquire utilities by connecting land to their border. The
acquisition transfers the seller's existing contracts with their original
reduction and expiry dates. Contracts use fictional supplier interfaces, with no
separate construction, financing, upgrade or upkeep charge. Across the Valley, its
base mods and the agreement tutorial share the contract rules.

## Inherited supply and renewals

Champlain starts with 100 MW of regional nuclear at $40/MWh and 120 MW of
Québec hydro at $60/MWh. Valley has 160 MW of nuclear and 120 MW of Québec
hydro at the same rates. Ridge has 40 MW of firm regional supply at $55/MWh.
These are nominal ratings and 2005-dollar price ceilings. Deliverability is
95%. Valley nuclear falls to 80 MW in January 2017. In January 2020,
Champlain nuclear ends, each Québec contract falls to 60 MW, and Ridge firm
supply falls to 20 MW. All remaining inherited supply expires in January 2025.
Events lists those changes, including the final cutoff for players who keep
playing.

A replacement offer opens two years before the loss it covers or the prior
term's end. Signing on time starts delivery at that boundary. Signing late
starts delivery at the next calendar month. A replacement must start before
January 2025. It can keep delivering afterward. Acquiring a seller ends any
separate agreement the buyer signed with it. There is no spot-purchase
fallback when coverage runs out.

Purchase terms run from one to ten whole calendar years. The discount rises
from 1% at one year to 20% at ten years. The signing spot benchmark sets the
original ceiling for new contracts. That ceiling follows inflation from the
signing month. The interval price is the lower of the indexed ceiling and
the current spot benchmark, less the duration discount. The benchmark is
a pricing reference. It is not a separate source of supply.

## Dispatch, sales and accounting

Supplier readiness is allocated by price and then contract ID, within the
available route and source limits. Fleet order changes which available
agreement delivers the next watt. It does not change the payable readiness.
A purchase agreement bills delivered energy and has a minimum of 70% of
supplier-available monthly energy. At the calendar-month or contract end,
an unused minimum is billed at the availability-weighted rate. A supplier
outage can reduce readiness. Low customer demand cannot. Paying for unused
energy adds expenses without delivering electricity.

Champlain can also sign a surplus sale for up to 38 MW deliverable. It earns
revenue only for local generation available after customer demand and storage
charging. Sales have no minimum or duration discount and do not resell imports.

Receipts record the block, term, signing conditions and accepted quote.
Per-agreement accounts record available energy, useful energy and their values
at the actual rates. The last elapsed interval before expiry still settles.
Initial display, paused time and current-frame forecasts do not add payments
or energy to the live ledger. The save parser validates canonical dates,
capacity and bounded payment arithmetic, and completes price checks after
economic data loads.

## Historical context, not reconstructed utility books

[CVPS's 2006 Form 10-K](https://www.sec.gov/Archives/edgar/data/18808/000001880807000013/fnl10k.htm)
describes long-term purchases alongside hourly market balancing. Its quoted
nuclear and Québec costs inform the scale of the inherited game assumptions.
The [2011 Québec agreement filing](https://www.sec.gov/Archives/edgar/data/18808/000001880811000012/fm8k41811.htm)
describes a different real contract, delivered from November 2012 through 2038
with inflation and market indexing. It does not establish the game's $65 quote.
[Hydro-Québec's New England account](https://www.hydroquebec.com/clean-energy-provider/markets/new-england.html)
distinguishes physical interconnection capacity from agreement energy. The game's
five-year regional bridge and delivered-energy simplifications are authored
choices, not historical offers or claims of absolutely firm nuclear output.

The [2011 Seabrook announcement](https://newsroom.nexteraenergy.com/Green-Mountain-Power-Strikes-Long-Term-Low-Cost-Power-Deal-With-NextEra-Energy-Resources?l=12)
describes a 23-year agreement with inflation adjustment and changing delivery
volumes. [VEC's 2021 audited accounts](https://vermontelectric.coop/client_media/files/FINAL_Financial_Audit_Report_for_2021.pdf)
describe both a twenty-year nuclear contract and a four-year shortfall purchase.
These support offering long-term supply and shorter bridge products; they do not
establish the game's replacement prices or its simplified payment terms.

The [World Bank PPA overview](https://ppp.worldbank.org/sector/energy/energy-power-agreements/power-purchase-agreements)
describes purchase obligations and capacity payments even when buyers do not take
energy. The [DOE PPA overview](https://www1.eere.energy.gov/wip/solutioncenter/pdfs/exploringpowerpurchaseagreementsthebasicspart1.pdf)
describes commitments to purchase delivered output. These support modeling an
explicit commitment, but do not establish a universal minimum percentage or a
guaranteed discount; the original v2 full available-block product was an authored choice.

## Decision forecast

The selected agreement is compared against otherwise identical ordinary market
purchases through its exact exclusive delivery end, including years beyond the
mission. Both branches use the real forecast reducer and the same seeded expected
weather. Only the assessed agreement is omitted in the market branch; other agreements, current fleet, trading rules, policies and scheduled effects stay
in place. The Forecasted savings row shows the signed difference in closing
company cash, including customer and export income, all operating and financing
costs, and unused minimum payments. A loss remains a negative amount. It is future
nominal money, undiscounted, not agreement profit or an equivalent-energy price
saving.

This decision comparison uses the same 15-minute intervals as live settlement.
The general hourly outlook remains a sampled estimate and can approximate contract
changes inside a sample when opened between hours.

The reducer also computes each alternative's requested and served customer energy
internally; the terms table displays the cash comparison over the selected
term. Offers compare the full delivery term, while signed agreements compare the
remaining term. Recorded use and payments appear separately with their accounting
start date, including for expired accounts. Earlier missing history is identified.
Inherited signing dates remain unknown. Across the Valley has no uncovered spot purchases. The comparison measures the
difference between signing the agreement and running the same grid without it.

Changing the duration updates the quoted terms immediately and launches a worker
comparison when the slider change is committed. A new comparison key cancels the
previous worker, and only the latest request can supply the savings row. Both runs
execute off the main thread. A bounded result cache and shared with-agreement
baseline avoid repeated work. Monthly and meaningful decision changes invalidate
the general projection. Agreement comparisons additionally bind their current
cutoff and weighted monthly meter, so a changed duration or updated actual use
cannot reuse a stale result.
The general projection signature stays stable across ordinary ticks; stale request
IDs are discarded. Forecast results retain their exact accounting
cutoff: newer live actuals are never added to an overlapping cached remainder.
Unavailable, loading, updating, error and retry states keep acceptance accessible.
