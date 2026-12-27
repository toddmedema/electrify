# Territories: connections and site allowances

Single-player games, including Across the Valley and the tutorials, use the
[regional map](regional-maps.md). Co-op uses its own shared territorial board.
Each hex holds a city with no construction slot, or exactly one facility site.
Facilities and storage serve every owned customer's demand automatically. On the
regional map, location never limits power transfers or adds a separate line
project or fee beyond a tile's connection cost. Regional weather remains shared.
Local [terrain modifiers](terrain-modifiers.md) apply on regional and co-op boards.

The map labels the player's utility "You" and names neighboring utilities directly,
with distinct ownership borders. Acquired utility land joins the player's border.
Unowned tiles have no proper names. Terrain is a separate 3D surface
beneath cities, generators, storage or transmission towers. Empty developed sites
show towers, with automatic wires joining adjacent developed cells of the same
company. Wires are visual: they add no transfer limit, price or upkeep. Selecting
a hex opens its floating inspection or construction surface. A vacant connected
site offers **Build here**, which opens the generator and storage catalogue locked
to that tile; occupied sites show the actual facility controls. City tiles show
customers and demand by use.

Terrain and structures desaturate over three distance bands from the company's
land. Open any competitor's tile and choose **Acquire** to review its deal. A
connected tile beside any of the seller's tiles enables confirmation. The review
shows the cash price, customers, plants, supply contracts and the change in
expected supply margin. [Across the Valley](across-the-valley.md) lists what each
seller transfers.

Cities share one visual family: small towns, medium urban centers and large city
skylines. Customer counts determine the tier on the regional map: fewer than 50,000
accounts is small, fewer than 500,000 medium, and the remainder large. Every city
has a seed-and-ID-derived mixture of residential, commercial and industrial demand. Discovery and connection order do
not change that mixture. Inspection and the company demand calculation use the
same profile, including for cities the player does not own.

## Connection prices

Connecting is the only way to add land. A vacant, ordinary land hex that
touches company land, or a tower still going up, can be connected. Cities, water
and competitors' tiles can't. Prices use 2005 dollars, indexed by the existing
seeded CPI:

- A connection costs **$2.4 million plus $600,000 per hex** from the home city.
  The line cost per hex is multiplied by **1.00** on plains, **2.25** in forest,
  **1.40** in hills or **1.75** in mountains, using the terrain of the tile you
  connect. A plains tile costs $3 million at one hex and $4.8 million at four.
  Ordinary onshore generators and storage can use connected land within the usual
  siting and technology limits.
- Water and resource hexes aren't connected. Dams, offshore wind, conventional
  geothermal and pumped hydro use the hexes their terrain rule offers; see
  [regional maps](regional-maps.md). Selling a dam leaves its reservoir in place and opens the site for another hydro project.

The fixed hookup and per-distance line cost follow the structure of
[NREL's bottom-up transmission cost model, §§4.3.7–8](https://www.nrel.gov/docs/fy23osti/84875.pdf#page=24).
[MISO's 2024 cost guide, Tables 4.1-1 and 4.2-1/2](https://cdn.misoenergy.org/MISO%20Transmission%20Cost%20Estimation%20Guide%20for%20MTEP24337433.pdf)
estimates $1.8–2.2 million per mile for 115 kV overhead line and $8.3 million
for a new four-position 115 kV substation. The board uses schematic hex distance.
The game sets the one-hex plains cost at $3 million with a 20% line share.
The line terrain ratios come from the
[U.S. DOE National Transmission Planning Study, Chapter 3, Table D-3](https://www.energy.gov/sites/default/files/2024-10/NationalTransmissionPlanningStudy-Chapter3.pdf).
The study models clearing and access in forests as more expensive than the
mountain category. The game uses the destination terrain as a proxy for the route.

The connection cost is paid when work starts. Land is a non-depreciating capital
asset with no recurring upkeep. The price reduces cash available for facilities.
Utility acquisitions credit customers once and count toward any competitor goal.
The transferred customers join the retention baseline.

A new connection takes 1 month on Intern, 2 on Employee, 3 on Manager, 4 on
VP and 6 on CEO. You can start connections from tiles already under construction.
Tower assembly progresses with the game clock. Wires appear once the tower is
complete and has a live route to the grid. At that point, the tile can host
facility construction.

Select a vacant, connectable tile to see its price. **Connect** starts the work
and leaves the map open. Dragging, changing focus and using the arrow keys
never spend money. While a purchase awaits confirmation, its cost is reserved
and the same site cannot be purchased twice. Once confirmed, the company pays
immediately and can start another connection while the first tower is going up.

Construction and paused projects reserve their cell immediately. Cities cannot be
built over. Inland water supports only its designated hydro sites. Other rivers
and lakes are scenery.

## Co-op site allowances

The co-op board limits each tile's power. Single-player maps have no per-tile
allowance. The historical industrial, wind and open-land labels all describe
ordinary building land. Any ordinary onshore generator or storage technology can use
those cells, within a finite terrain-and-technology power allowance. Limits in MW,
in plains/forest/hills/mountain order, are:

- Solar: **150 / 75 / 100 / 25**.
- Onshore Wind and Airborne Wind: **300 / 200 / 450 / 450**.
- Thermal plants, Enhanced Geothermal and storage: **1000 / 600 / 750 / 400**.

These are fictional gameplay siting allowances, not surveyed hex areas or literal
hectares-per-MW conversions. Solar receives the smallest ordinary-land allowance;
mountain solar has little contiguous suitable ground. Wind shares its surrounding
land with other uses, while thermal and battery plant footprints are compact.
The technology's own calendar, size and resource limits also apply, and the lower
ceiling wins. Named hydro and conventional geothermal sites retain their
technology restrictions and physical power limits, and inland water does not
permit new offshore construction. Ocean wind retains its site's resource ceiling.
Storage retains the existing technology quote for power and energy duration:
four-hour batteries on a 400 MW mountain site can hold at most 1600 MWh, provided
their current technology energy ceiling also permits it. A smaller project still
uses the whole slot; no unused allowance can be pooled with another tile. Paused
and unfinished projects reserve sites; selling an ordinary project frees one.
Existing plants retain their placement, capacity and finances when terrain
allowances change. New construction and capacity-expansion targets must fit
today's allowances.

The relative allowances draw on primary-source mechanisms rather than equal-area
engineering comparisons. [NREL's solar land-use study (2013)](https://docs.nlr.gov/docs/fy13osti/56290.pdf)
describes extensive array cover. [NREL's wind land-use study (2009)](https://docs.nlr.gov/docs/fy09osti/45834.pdf)
separates permanent disturbance from much larger turbine spacing, explaining why
the game's shared-land allowance differs from total wind lease area.
[BLM's solar-zone identification protocol](https://blmsolar.anl.gov/solar-peis/sez/identification/)
considers slope and contiguous suitable area. [SMUD's proposed Dry Creek battery project](https://www.smud.org/Corporate/Environmental-Leadership/Power-Sources/Dry-Creek-Energy-Storage-Project)
places 160 MW / 640 MWh on about 15 acres, illustrating compact storage without
establishing a universal density. None of these sources specifies this game's
rounded caps. `territoryTilePowerLimit(tile, facility)` owns the selected
technology allowance; omitting the facility returns the greatest physical
allowance for inventory displays. `tileFitsFacility` applies it at site selection
and authoritative purchase validation.

On co-op maps, the host resolves competing claims in command order. Each player's
map fades from their own property, including land they claim during play.
The shared board grows by the same rule as the [regional map](regional-maps.md):
every company's land keeps five spare rings beyond it, up to ring 18. Each client
reads every company's land from the shared owners, so all players draw the same
board, and a claim always borders the claimant's own land, which is enough for the
host to check it. Appended rings never change the opening board. On the shared
projected board, appended rings sample water traced out to ring 18, while the opening
keeps the water it was built with.

## Capacity upgrades

An existing generator or storage facility offers **Upgrade capacity** in its
details. The cash price is the current quote for the target size less the current
quote for its installed size, retaining its technology, location and build options.
The review shows the total target, added capital, cash remaining and construction
time. Added capacity uses the normal target project's construction duration;
existing capacity continues operating under its ordinary dispatch rules. Storage
retains its actual stored energy, and hydro retains its stored water.

Each facility supports one capacity project at a time. A pending retrofit prevents
another project. Completion preserves the plant's identity, age, loans and history;
it adds the paid capital and operating-cost difference. Cancellation returns the
capacity project's capital once without undoing already emitted construction
carbon. Co-op commands and save validation bind each project to its own identity.

Producing plants use a green plus, idle plants a red minus, and active 3D models
gain saturation and illuminated windows. Charging remains a separate storage state.
The bottom-right **Map layers** menu has one **Facility status** checkbox for
operating, idle, paused and construction markers, along with city-name labels.
Facility operation continues when the overlay is hidden.
