# Regional maps

The regional map centers on the city selected for the run. The map shows approximate geography and the player's simulated facilities. Plant sites, wires and land cover are schematic. Utility labels identify a local reference or the regional system that inspired the scenario. Across the Valley keeps its fictional utilities around Burlington and Lake Champlain; see [Across the Valley](across-the-valley.md).

New solo maps use one 10 km lattice centered on the [weather catalogue](../public/data/weather/index.json)
location, with north toward the top. Marine water comes from land outlines. Lake polygons and river
crossings supply the inland water. Two adjacent freshwater hexes share an opening when the source
connects them through that face. New regional co-op maps project both the water and the cities
onto one lattice. The tile size grows with the distances between starting cities. City-specific
land values and weather follow the nearest starting city. Embedded locations can declare a
schematic river or a shore oriented toward a vetted offshore weather point.

The [data-center utility research](data-center-customers.md) supplies a verified local reference
when its date fits the run. Unresearched locations use a city-named model grid.

New regional boards sample local terrain across the weather catalogue. Within each hex, elevation range determines hills and mountains, and substantial tree cover shows as forest on lower terrain. A high, level plateau stays flat. The current water atlas extends through the legal solo placement radius plus one look-ahead ring.
The coarse world outline supplies water outside that detail. Lowland desert stays open, while a dry region can still have rugged mountains. The area around the city determines the ground palette. Wildfire Emergency and co-op games without shared territory keep their authored terrain through ring 5. Beyond that ring the survey continues the ocean, including the Channel Islands off Los Angeles.

City terrain follows 2021 built-up land samples at the same 10 km spacing, including in historical
scenarios. The center is the grid hub. Every adjacent city hex reachable from it through city
terrain starts connected, and vacant city land is available for ordinary projects. The starting
board also provides at least two connected outlying project sites. Outside neighborhoods can be
connected through the normal expansion rules. City land prices follow local or regional estimates
and the run's year. [Land values](regional-land-values.md) and [facility acreage](facility-acreage.md)
describe the inputs. The LA wildfire scenario retains the relief on the four hexes in its authored
fire front.

A local account reference supplies the map label from its published observation year. Undated references use 2026, the year of the customer research. Where utility histories are documented, the map uses their chronology. London starts show the London Electricity Board in 1980, EDF Energy Networks in 2005, and UK Power Networks from 2010. [Data center customer research](data-center-customers.md), [UK Power Networks history](https://www.ukpowernetworks.co.uk/our-company/our-history), [London Electricity Board archives](https://www.nationalarchives.gov.uk/accessions/2000/00returns/00ac74.htm), [1990 London Electricity record](https://www.legislation.gov.uk/uksi/1990/1319/schedule/made)

The seed and facility IDs place ordinary plants on distinct sites. Local dams and offshore wind use water. A starting dam outside the window is represented in its general direction near the edge.

New projects follow one terrain rule on every map, from `requiredTerrain` in `src/helpers/TechnologySiting.ts`. Conventional hydro needs a named site, offshore wind the ocean, and conventional geothermal and pumped hydro hills or mountains: the model's pumped hydro is closed-loop storage, which needs elevation separation rather than a waterway. Enhanced geothermal and every other technology use ordinary land. A map never offers ordinary land to a technology that needs a resource, so a window without that resource offers no site for it. On solo regional maps, conventional Hydro and ordinary land projects can include a paid route to a distant plot. The Build review includes all connection charges and the time to finish the line before the plant comes online. Other resource projects keep their existing links. On solo maps each dam has a dedicated freshwater tile. Nearby dams get first choice of surveyed water. Distant sites use available water in their direction or a schematic reservoir when water is scarce. Some opening plants still use schematic plots. Chernobyl's four historical reactor units share a compact site north of Kyiv in the regional schematic. Links trace representative connections to the home city. Facility commissioning, dispatch, construction and maintenance use the live game.

## Bengaluru

Bengaluru (also called Bangalore) sits on Karnataka's inland plateau. The regional map samples the
Arkavathy and Dakshina Pinakini drainage systems. The existing ERA5 record uses 12.9716° N,
77.5946° E and covers 1980–2025. The distribution label follows Karnataka Electricity Board,
Karnataka Power Transmission Corporation from 2000, and Bangalore Electricity Supply Company
(BESCOM) from 2002. [Karnataka district profile](https://investkarnataka.co.in/our-districts/bengaluru-urban/),
[IISc watershed survey](https://wgbis.ces.iisc.ac.in/sdss/BLIS/about.html),
[Open-Meteo historical archive](https://open-meteo.com/en/docs/historical-weather-api),
[Forum of Regulators utility history](https://forumofregulators.gov.in/data/HomePage/Assessment_of_reasons_for_financial_viability_of_utilities.pdf#page=19)

## Connecting more land

Every single-player map extends the player's grid the same way, Across the Valley and the tutorials included. Land the schematic already wires to the home city is company property. Select a reachable tile and choose **Connect**. The inspector shows the price and lead time for the shortest legal route from company property, including towers under construction. Rivers, single-hex lakes and named dam sites can carry the line. Each purchased tile immediately belongs to the company and stays in its borders after cancellation or sale.

The board grows with the company. Whenever land the company owns, connects, acquires or builds on comes within five rings of the edge, rings are appended so that five spare rings surround the farthest such tile, up to the 18-ring limit (1,027 hexes). `grownBoardRadius` in `src/helpers/BoardGrowth.ts` states the rule once for single-player games, tutorials, custom and mod scenarios and co-op. Growth is derived from the saved receipts, acquisitions and fleet. Rings are appended after every plant, town and site is placed, so growth never moves or re-terrains an existing tile. A lesson's compact view stays in place while it runs; the board beneath it grows like any other. Named dams have fixed sites within the 18-ring limit. Legacy reserves all four fictional dams from the start. The board expands to include each as its construction year unlocks. The physical water samples reach ring 19, so rings 13 to 18 show real coasts, lakes and rivers; land there is drawn as plains because the terrain atlas ends at ring 12. A small island's board can run out of land within the limit; spare land is then filled in from the open water nearest home rather than growing past ring 18.

A connection's price is a fixed hookup of $2.4 million plus $600,000 per hex of distance from the home city (2005 dollars, indexed to the game's date), scaled by the destination's terrain: 1.00 on plains, 2.25 in forest, 1.40 on hills and 1.75 on mountains. The [Legacy campaign](legacy-campaign.md) adjusts early prices for smaller grids. Each new tile adds a charge and one construction interval (1 month on Intern up to 6 on CEO). The order pays for the entire route up front. A pending upstream tower can delay the first segment. The land counts toward net worth. On shared multiplayer boards the host settles the claims and construction together. Starting grids connect immediately. [Territories](territories.md) gives the sources for the hookup, line and terrain figures.

Receipts live in `regionalConnections` on the saved game and exist only after the first purchase. See [saves](saves.md).

## Neighboring utilities

### Municipal utilities

New solo regional games show real population centers as the board grows, through ring 18.
Towns inside the opening grid become ordinary city parcels. They have no separate label or purchase offer.
The game records those parcels at startup so expanding the grid never absorbs a seller for free.
Select a neighboring town to see its customers and peak demand. Zoom in or select a compact marker
to read its name. A town has its own distribution network even where the built-up areas touch.
Extend the grid to its border to bid. Where mapped open water separates the networks, the
purchase includes the cable and the town becomes available when it appears on the board.

The buyer takes on customers, operating plants, network upkeep and debt. Municipal fleets
are modeled from the regional capacity mix, era, seed and customer count (900 W of desired
nameplate per account, with local technology limits and one or two representative plants).
They are not claims about real utilities' equipment. No firm supply contracts transfer.
A town's dispatchable plants arrive running; authored sellers' plants restart from zero.
Plants occupy stable available land within three tiles of their town. Where space is scarce,
the fleet is smaller or absent; the original grid and its opening plots
stay intact. The same acquisition, book-value and loan rules apply to authored utility fleets.
The population estimates describe modern settlements even in historical games. Each network
uses a regional household-size proxy of 2.5 to 5 residents per account, informed by
[UN DESA household size estimates](https://www.un.org/development/desa/pd/sites/www.un.org.development.desa.pd/files/files/documents/2020/Jan/un_2019_household_size_and_composition.pdf).
In opening-year game dollars, the model assigns $1,600 of network equity, $800 of debt, a $20 fee
and $160 of annual network upkeep per account. The purchase price includes the plant fleet's
depreciated book value. These are game assumptions.

Older games keep their original sites and paid routes. Tutorials, co-op, Wildfire Emergency
and scenarios with authored markets keep their existing boards.

### Authored markets

A scenario can declare neighbors in `ScenarioType.utilityMarket`: competitors with a real town, latitude and longitude, plants, debt and supply contracts. Across the Valley and the Trade lesson do. The generator draws each competitor's town as a city and each plant as a facility, using only the coordinates and the regional terrain, so the company's fleet and purchases never move them. Hexes are 10 km apart: a town 100 km away stands about ten rings out. A town that falls on water or on another site moves to the nearest free land hex. Each plant takes the nearest free suitable hex to its town, and a hydro plant takes a river or lake hex within two hexes when there is one, or turns the nearest free land hex into a reservoir. Every site stays within 18 rings of home, and the board extends as far as it needs to include them. On a board with too little land, a town or plant fills in the nearest free hex. The home city's wired urban area stops at a competitor's town and plants.

Competitor tiles can't be connected. They stay the competitor's until the company buys the utility: connected land beside any of its tiles lets **Acquire** confirm. The purchase moves the town, plants and customers to the company, and those tiles join its border. The deal's terms come from the scenario's data; see [Across the Valley](across-the-valley.md). No engine code names a scenario.

### Trade

In new solo regional games, an existing, operating intertie makes three modeled agreements
available. The contract reserves at most 35% of the smaller of that corridor's rating and its
neighboring supply allocation; weather-adjusted physical delivery remains finite. The quoted
maximum is 95% of that reserved block. These are commercial game assumptions rather than
historical contracts. They rely on the same regional price trajectories, hourly/seasonal supply
shapes, line derates and import emissions used by spot power.

- **Seasonal surplus:** 80% of spot when signed, indexed to inflation. Delivery follows the
  neighbor's seasonal and hourly availability, and adds no firm reserve.
- **Firm supply:** 125% of the signing spot price, indexed to inflation. A 10% monthly minimum
  pays for reserved access; unused accessible headroom can contribute to reserve. An outage or regional scarcity can still
  reduce physical delivery.
- **Long-term supply:** 95% of signing spot, indexed to inflation and discounted by term.
  At least three years; pays for 70% of available energy each month even when less is used.
  Firm and long-term contracted lines cannot be paused while committed.

Long-term imports serve demand before dispatchable plants; seasonal and firm agreements fill
residual shortfalls before optional spot purchases. One product may occupy the corridor at a
time, and contracts and spot imports share the same physical line and regional market budget.
Terms end by the end of the run. Saves with an existing transmission network and no regional contract marker
keep their original catalog. When a Legacy campaign first opens transmission in 1962, it
starts with regional agreements even if you resumed a save from before that opening.
Across the Valley and Mission 7 use the same offers and spot controls.
Wildfire Emergency applies the same outage limits to agreements and spot imports. Co-op keeps its peer trading rules.

A scenario can set `startingAgreements` without declaring competitors. Set `corridorId` to
the opening intertie and list the inherited purchases in `purchases`. The line starts in
service. These purchases share its capacity with spot power and one new agreement.
Each purchase has a unique ID, name, nominal watts, deliverability and price per MWh in
opening-year dollars. Set `indexedPrice: true` to apply only inflation to that rate. Otherwise
the inherited price is a ceiling subject to the term discount and spot price. Set `endYear`
for a January expiry, or use `reductionYear` and `reducedNominalW` for a partial step down.
The original dates stay in effect when the player acquires a utility.

## Tutorials

The map lessons run on the regional board of their own location. A lesson's worked project is a technology and size, not a fixed tile: the guide picks the vacant connected site that suits it nearest home, outlying land before city parcels (`tutorialGuideSite` in `src/helpers/TutorialGuide.ts`), and a step that prepares the order keeps other projects off that site. Lessons with `guidedMap` open a compact view, the hexes within three rings of home, widened to the farthest plant the lesson starts with. Practice and a finished walkthrough show the whole board.

## Official locations

- **San Francisco** sits on a hilly peninsula between the Pacific and San Francisco Bay. Pacific Gas and Electric is the distribution reference from 1905. Earlier Legacy generations use the city's model grid label. [National Park Service geography](https://www.nps.gov/goga/learn/nature/hydrologicactivity.htm), [California State Parks PG&E history](https://ohp.parks.ca.gov/pages/1067/files/CA_Multiple_PGE%20Historic%20Era%20Electrical%20Infrastructure%20MPDF%20DRAFT.pdf), [San Francisco electricity programs](https://www.sfpuc.gov/programs/clean-energy)
- **Pittsburgh** lies where the Allegheny and Monongahela join to form the Ohio River. Duquesne Light Company is the historic distribution reference. [U.S. Army Corps of Engineers](https://www.lrd.usace.army.mil/pittsburgh/), [Duquesne Light's regional history](https://newsroom.duquesnelight.com/powering-pittsburgh-through-generations)
- **Honolulu** lies on Oʻahu's south shore below the Koʻolau and Waiʻanae ranges. Hawaiian Electric serves the island in the 2003 scenario. [Hawaiʻi Tourism Authority geography](https://www.gohawaii.com/islands/oahu/travel-info/maps), [State of Hawaiʻi 1991–2004 utility data, table 17.13](https://files.hawaii.gov/dbedt/economic/databook/db2004/section17.pdf)
- **San Juan** sits around the entrance to San Juan Bay on Puerto Rico's north coast. The Puerto Rico Electric Power Authority is the 2000 utility reference. LUMA Energy operates the transmission and distribution system from 2021. [National Park Service San Juan geography](https://www.nps.gov/articles/sanjuan.htm), [Puerto Rico Electric Power Authority Act](https://energia.pr.gov/wp-content/uploads/sites/7/2025/03/83-1941-2.pdf), [Puerto Rico Energy Bureau filing on the handover](https://energia.pr.gov/wp-content/uploads/sites/7/2025/05/20250514-MI20190016-Motion-Subm-Interconnections.pdf)
- **Manassas** is in the Virginia Piedmont near Bull Run, with the Potomac farther east. The city operates its own Electric Department. [National Park Service Manassas geology](https://www.nps.gov/mana/learn/nature/geology.htm), [City of Manassas electric program](https://cms9files.revize.com/manassasva/Finance/CIP/2025/Section%2008%20-%20Electric.pdf)
- **Austin** follows the Colorado River where the Texas Hill Country gives way to lower terrain to the east. Austin Energy is its city utility. [Lower Colorado River Authority](https://www.lcra.org/water/flood-management/), [Austin Energy service area](https://austinenergy.com/about/company-profile/electric-system/service-area-map), [Austin Energy history](https://austinenergy.com/about/history)
- **Madrid** lies east of the Manzanares with the Sierra de Guadarrama to its northwest. UFD Distribución Electricidad serves parts of the city and is the map's local reference for the Spain-inspired scenario. [City of Madrid river works](https://diario.madrid.es/programambientales/renaturalizacion-del-manzanares/), [Community of Madrid on Guadarrama](https://www.comunidad.madrid/centros/guadarrama), [Naturgy's UFD launch](https://www.naturgy.com/notas-de-prensa/naturgy-lanza-ufd-la-nueva-marca-para-su-negocio-de-distribucion-de-electricidad-en-espana/), [Madrid distribution project](https://www.comunidad.madrid/transparencia/2024p655-proyecto-ejecucion-instalacion-linea-subterranea-circuito-casa-campo-manuel-becerra-madrid)
- **Paris** is on the Seine. Enedis distributes electricity under a city concession. The historical names follow the distributor's chronology. [City of Paris geography](https://www.paris.fr/pages/la-seine-aurait-plus-de-14-000-ans-et-autres-anecdotes-surprenantes-sur-le-fleuve-parisien-19981), [City concession](https://presse.paris.fr/communiques/9671), [Enedis history](https://www.enedis.fr/enedis-en-bref/notre-histoire)
- **Los Angeles** lies between the Pacific coast and the Santa Monica and San Gabriel mountains. Los Angeles Department of Water and Power is the municipal utility. [National Park Service geography](https://home.nps.gov/articles/nps-geodiversity-atlas-santa-monica-mountains-national-recreation-area-california.htm), [LADWP utility history](https://www.ladwp.com/who-we-are/our-history/power-past-present)
- **Johannesburg** sits on the inland Witwatersrand ridge. Load Shedding represents part of Eskom's national supply. The same city's custom map references City Power Johannesburg. [City environmental report](https://joburg.org.za/documents_/Documents/Growth%20Management%20Strategy/BUDGET%202003-04/STATE%20OF%20THE%20ENVIRONMENT.pdf), [City Power](https://joburg.org.za/departments_/municipalownedentities/Pages/city-power.aspx), [Eskom and City Power responsibilities](https://www.eskom.co.za/eskom-and-city-power-sign-memorandum-of-understanding-on-possible-transfer-of-johannesburg-electricity-distribution-to-city-power/)
- **Lusaka** stands on a plateau north of the Kafue and Zambezi. The River Runs Dry models ZESCO supply, with major dams outside the city. [Lusaka City Council](https://lusakacitycouncil.co.zm/lusaka/), [ZESCO](https://www.zesco.co.zm/about), [Zambezi River Authority on Kariba](https://www.zambezira.org/node/20)
- **Delhi** lies west of the Yamuna, with the Aravalli-derived Delhi Ridge to the west and south. The city label references the BSES and Tata Power-DDL distribution networks. [Delhi Forest Department ridge guide](https://forest.delhi.gov.in/sites/default/files/generic_multiple_files/an_introduction_to_the_delhi_ridge.pdf), [City Yamuna floodplain information](https://ifc.delhi.gov.in/ifc/flood-problem-due-river-yamuna), [Delhi distribution licenses](https://www.derc.gov.in/license-issued-to-utilities)
- **Burlington** stands on the eastern shore of Lake Champlain. Burlington Electric Department is the historical and modern utility reference for custom games there. [City of Burlington waterfront geography](https://www.burlingtonvt.gov/1048/Greenway-Multi-Use-Path), [Burlington Electric history](https://www.burlingtonelectric.com/history/)
- **Kyiv** lies on the Dnipro. The 1986 scenario retains its Ukrainian SSR setting and references Kyivenergo for the city. The Chornobyl plant site is near the Pripyat river, beyond the local city window. [City of Kyiv Dnipro guide](https://guide.kyivcity.gov.ua/places/richka-dnipro), [Historical Kyivenergo](https://kievenergo.com.ua/en/about-company/company/), [Modern distributor transition](https://reforma.dtek.com/en/publications-about-the-reform/s-1-marta-potrebiteley-elektroenergii-kieva-udet-obsluzhivat-chao-dtek-kievskie-elektroseti/), [Chornobyl plant siting](https://gallery.chnpp.gov.ua/en/41-about/building/423-2010-09-08-09-57-41423)

## Updating the physical water atlases

Solo version 5 and regional co-op version 7 share these offline source layers:

- Use [Natural Earth v5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson)
  public-domain 1:10m land, lakes and ranked river centerlines, including the lake and river
  supplements for Europe and North America. The existing 1:110m world outline supplies a
  coarse coastline beyond the catalogue detail.
- Use [HydroLAKES v1.0](https://www.hydrosheds.org/products/hydrolakes) lake polygons from
  Messager, Lehner, Grill, Nedeva and Schmitt (2016). The generator filters, simplifies and
  samples the polygons. [Paper](https://doi.org/10.1038/ncomms13603) ·
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Use [GRWL V01.01, simplified vector product](https://doi.org/10.5281/zenodo.1297434) from
  Allen and Pavelsky (2018), converting the median-width river centerlines and tidal flag.
  [Paper](https://doi.org/10.1126/science.aat0636) ·
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- The [regional supplement](../scripts/physical-water-supplement.geojson) records the source for
  each narrow passage, survey addition or small island below the global data’s resolution.
  It includes the charted San Francisco Bay, Bosphorus and Hvalfjörður passages and surveyed
  islands around Malé. Narrow passage hexes show the water route and have no offshore building
  plots. Narrow tidal rivers retain their source faces without granting freshwater hydro sites.
  Surveyed terminal points remain separate from the edges of the packed line fragments. The
  Caspian uses its source shoreline and supports offshore construction.
- Selected U.S. harbor passages use the NOAA Office of Coast Survey Electronic Navigational
  Charts. The supplement records the source chart cells and traces the mapped waterways through
  the charted depth and dredged-area geometry. The 10 km board renders these as passage water
  without offshore project sites. [NOAA ENC dataset](https://repository.library.noaa.gov/view/noaa/71555)
- The supplement can classify a matching HydroLAKES polygon as brackish or marine using
  the surveyed water type. Confirmed navigation and managed drainage corridors can also retain
  their source faces without offering conventional hydro. [HydroLAKES](https://www.hydrosheds.org/products/hydrolakes)
- Cần Giờ’s land correction uses modified Copernicus Sentinel data (2021) processed by the
  ESA WorldCover consortium under CC BY 4.0. The St. Lawrence classification extent uses the
  Canada–Québec freshwater boundary and retains independently mapped river reaches and islands.
  [WorldCover](https://doi.org/10.5281/zenodo.7254221) ·
  [St. Lawrence Action Plan](https://www.planstlaurent.qc.ca/en/st-lawrence-river)
- The surveyed Johor arms remain separate across the Causeway. The Pulicat Lagoon uses
  WorldCover water and shoreline samples checked against the Indian wetland atlas. Its brackish
  water has no freshwater hydro or offshore wind sites. The sampled Sriharikota barrier stays dry.
  [Johor charts](https://www.mpa.gov.sg/port-marine-ops/marine-services/charts-tidal-info-atons-and-hydrography/dual-badged-nautical-charts) ·
  [Indian wetland atlas](https://www.sac.gov.in/data/Publication/193/NWIA_Andhra_Pradesh_Atlas.pdf#page=154)
- Lake Burley Griffin uses the measured Geoscience Australia footprint. Its explicit small-lake
  representative preserves the documented lake where both the center and nearby samples miss.
  [DEA Waterbodies](https://knowledge.dea.ga.gov.au/notebooks/DEA_products/DEA_Waterbodies/)
- The supplement uses selected named reaches from the [World Bank World Perennial Water Courses](https://datacatalog.worldbank.org/search/dataset/0042072/world-perennial-water-courses)
  dataset under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Archive SHA-256
  `b7d37845cc0537528b5bccde68e5004985a63bc62ceb81dae5361cb3e95de261`. The supplement retains
  source record and junction IDs. The Kiso River entry comes from the NII National Land Numerical
  Information River Dataset, adapted from Japanese Ministry of Land, Infrastructure, Transport and
  Tourism data under CC BY 4.0, as does the lower Ishikari survey.
  [Japanese river dataset](https://geoshape.ex.nii.ac.jp/river/)
- Grill et al.’s [Free-flowing Rivers of the World v1](https://doi.org/10.6084/m9.figshare.7688801)
  supplies selected named reaches under CC BY 4.0. The supplement records each backbone ID and
  original segment IDs. The source archive has MD5 `2df6c603904f61f5dc482d3f9873900f`. Only these
  clipped reaches enter catalogue sampling. The complete archive stays offline.
- Ziga uses the reservoir footprint from [Lehner et al., GLWD v2.0](https://doi.org/10.6084/m9.figshare.28519994)
  under CC BY 4.0. Guaíba uses the Natural Earth shoreline within the
  [FEPAM lake zoning limits](https://www.fepam.rs.gov.br/upload/arquivos/202402/27153106-00-p04-modulo-iii-final.pdf#page=11).
  The Oslofjord passage uses the Norwegian Coastal Administration’s published fairway under the
  Norwegian Licence for Open Government Data.
  [Norwegian fairway data](https://data.norge.no/nb/datasets/27a196fa-e586-448b-8c5e-e3c91048289e/hovedled-og-biled)
- Sambhar uses a representative seasonal core from EC JRC and Google’s Global Surface Water
  v1.5 occurrence data. It appears on the board without hydro or offshore project sites.
  [Pekel et al. (2016)](https://doi.org/10.1038/nature20584) ·
  [Surface water data](https://global-surface-water.appspot.com/download) ·
  [Ramsar wetland inventory](https://rsis.ramsar.org/ris/464)

Place the Natural Earth GeoJSON files in one local source directory and extract the GRWL
and HydroLAKES shapefiles outside the repo. The upstream ZIP SHA-256 hashes are
`16830e5444d47d6ba74790613533b6a81b4036a15f3ad7a7066241da28f95306` for GRWL and
`9ef63498569dd7ccd0b8d8852da026e009a75f42d293f00e483f3b9fcfe8e1f9` for HydroLAKES.
Use PyShp 2.3.1, Shapely 2.0.7 and Node 26. From the repository root run:

```sh
python scripts/convert-regional-grwl.py /path/to/GRWL_summaryStats.shp /path/to/inputs/GRWL_summaryStats.geojson
python scripts/convert-regional-hydrolakes.py /path/to/HydroLAKES_polys_v10.shp /path/to/inputs/HydroLAKES_10km2_simplified.geojson 10
python scripts/generate-physical-water.py /path/to/inputs --output /path/to/detail.json
python scripts/generate-physical-water.py /path/to/inputs --shared
node scripts/generate-solo-physical-water.cjs /path/to/detail.json
```

The solo sampler emits compact terrain and reciprocal face masks in
`public/data/physical-solo-water-v5.json`. New co-op boards use that local detail
in their common coordinates and use `public/data/physical-shared-water-v6.json` outside it.

The San Francisco row simplifies the [surveyed Sacramento–San Joaquin confluence](https://www.water.ca.gov/Programs/All-Programs/National-Hydrography-Dataset-Stewardship)
to a single tidal channel through the Suisun and Carquinez approaches into open water. The two main branches meet at one hex. At this
scale, short sloughs and overlapping fragments give way to the longer mapped reach
so separate rivers don’t share a tile edge. The tidal reach does not offer freshwater
hydro or offshore wind sites.
Co-op boards have coarser tiles, so they keep the narrow Carquinez and Delta approaches
as bay (`SHARED_BAY` in `src/data/PhysicalSoloWater.ts`).

The Sacramento projection extends the same tidal channel to the bay approaches near Sherman Island and
the Rio Vista reach ([USGS Delta report](https://pubs.usgs.gov/publication/ofr20231087/full)).
Narrow tidal stretches also keep their surveyed river faces across the Delaware at
[Fort Mifflin](https://waterdata.usgs.gov/monitoring-location/USGS-01474703/), the lower
[Han–Imjin junction](https://hangang.seoul.go.kr/www/contents/779.do?mid=588), and the
[Guadalquivir navigation channel](https://www.puertodesevilla.com/en/navigable-channel/navigation).
These are local corrections. Bays, reservoir tiles and real forks remain water; a
river touching another reach is not enough evidence to erase it or invent a junction.

To audit other cities, decode each catalogue row with `packedWaterRow`. Check ocean
cells with two or more river faces and follow restricted approaches from the last
river face toward open water. Compare each candidate's projected coordinates with
the survey. At 10 km per tile, a sea loch or [marine inlet](https://www.keybiodiversityareas.org/en/site/factsheet/8061)
can have the same face pattern as a river. Preserve those inlets and the open
water beyond river mouths. The [tidal layouts](../scripts/refine-tidal-layout.cjs)
mark individual river cells as passage-only and keep the surveyed faces.

The [regional supplement](../scripts/physical-water-supplement.geojson) records the
Brisbane, Demerara, Derwent, Douro, Daugava and Tamsui approaches. Other references
for interpreting the GRWL lines include the [Delaware Estuary report](https://www.delawareestuary.org/wp-content/uploads/2018/01/TREB-2017-complete.pdf#page=34),
[inner Tay](https://www.dundeemaritime.co.uk/sites/default/files/2021-05/Inner_Tay_Leaflet.pdf#page=2),
[Thames tide tables](https://pla.co.uk/sites/default/files/2025-12/PLA-Tide-Booklet-2026.pdf#page=11),
[Guayas delta](https://nhess.copernicus.org/articles/23/3169/2023/nhess-23-3169-2023.html),
[Pearl River distributaries](https://www.cedd.gov.hk/filemanager/eng/content_255/er106.pdf#page=12),
[lower Yangtze](https://link.springer.com/article/10.1007/s44218-024-00050-0),
[Padma system](https://en.banglapedia.org/index.php/Ganges-Padma_River_System),
[Karnaphuli port](https://en.banglapedia.org/index.php?lang=en&title=Chittagong_Port),
[Hải Phòng waterways](https://en.haiphong.gov.vn/social-and-natural-conditions/rivers-335493)
and [Bago River survey](https://openjicareport.jica.go.jp/pdf/12304598_01.pdf#page=142).

Co-op boards with tiles wider than 10 km can't resolve these channels, so they keep
reading the sea that was there (`CITY_MAP_CHANNELS` in `src/data/PhysicalSoloWater.ts`). Add
new city-map channels to that list too.

Run `node scripts/generate-solo-physical-water.cjs --refine-layout` to reapply the
corrections without a full resample. The generated `refined` index lists the locally
changed cells per region, including both ends of changed water faces and any removed
cells. When retrofitting a previously corrected packed atlas without this index,
pass its output path and the original pre-refinement atlas as the second and third
arguments after `--refine-layout`.

The full game, simulation workers, and headless tools verify these two atlases before
opening a board. The web build warms them for offline launch and the desktop inventory
includes their exact bytes. The bundle check reports their combined gzip transfer.
Keep unfiltered source data and intermediate vectors out of commits.

## Rebuilding the fallback water atlas

Download `ne_10m_land.geojson`, `ne_10m_lakes.geojson` and `ne_10m_rivers_lake_centerlines.geojson` from the pinned [Natural Earth v5.1.2 GeoJSON release](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) into one directory. After changing the weather catalogue, regenerate the water samples from the repository root.

```sh
node scripts/generate-regional-water.js /path/to/natural-earth-geojson
```

The generator writes `src/data/RegionalWater.json` for schematic coverage where the surveyed
atlas lacks a match and for authored boards. The terrain sampler also uses its map scale.

## Updating the terrain atlas

The terrain atlas samples 10 km hexes out to 12 rings. The height difference between the 10th and 90th percentiles of land samples is the local relief. Mountains begin at 450 m of relief, hills at 75 m. Flatter cells can show forest if at least 45% of their sampled land cover is trees or mangroves and the sampled climate is outside the desert classes. The city palette groups surrounding Köppen–Geiger classes and uses tree cover to distinguish wooded dry-summer climates.

Inputs are [NOAA ETOPO 2022, 60 arc-second surface elevation](https://www.ncei.noaa.gov/products/etopo-global-relief-model), [Beck et al. (2023), Köppen–Geiger classes for 1991–2020](https://doi.org/10.1038/s41597-023-02549-6) as [distributed by Stanford NatCap](https://data.naturalcapitalalliance.stanford.edu/dataset/sts-b04939b0df93eb3f4305a065933c66122a0edc6fa425b157b99aa7b4b4446d20), and [ESA WorldCover 2021 v200](https://doi.org/10.5281/zenodo.7254221). The climate and land-cover inputs are CC BY 4.0. Terrain contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium.

Download `ETOPO_2022_v1_60s_N90W180_surface.tif` and `koppen_geiger_climatezones_1991_2020_1km.tif`. With Python 3.13 and Rasterio 1.4.4, run from the repository root. The script reads coarse WorldCover overviews from ESA's public bucket and writes `src/data/RegionalTerrain.json`.

```sh
python scripts/generate-regional-terrain.py ETOPO_2022_v1_60s_N90W180_surface.tif koppen_geiger_climatezones_1991_2020_1km.tif
```

Terrain influences regional connection prices and available plant sites. Keep the version 3 terrain data and classification available if changing terrain on a published board.

## Updating the urban atlas

Using the same Python environment as the terrain generator, run:

```sh
python scripts/generate-regional-terrain.py --urban-only
```

This writes `src/data/RegionalUrban.json` from WorldCover 2021 built-up samples (class 50) inside
the regional water atlas radius. A city hex needs at least four built-up samples covering at least
20% of the sampled land. Tiles classified as water by the regional map keep their waterways.
The urban atlas contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover
consortium. [WorldCover product and attribution](https://doi.org/10.5281/zenodo.7254221)

## Updating municipal locations

The catalog adapts names, coordinates and populations from the 22 December 2026
[GeoNames cities500 export](https://download.geonames.org/export/dump/cities500.zip)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The
[2024 US Census Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip)
helps prioritize incorporated places. Noida and Greater Noida use separate populations from
[India’s 2011 district census handbook, page 45](https://censusindia.gov.in/nada/index.php/catalog/1212/download/3862/DH_2011_0910_PART_A_DCHB_GAUTAM_BUDDHA_NAGAR.pdf#page=45).

Run one batch at a time from the repository root with the two downloaded archives.
Batch 1 begins with Delhi, followed by the weather index in order. Batches 1–28 have
ten locations each and batch 29 has six.

```sh
python3 scripts/generate-neighbor-cities.py cities500.zip 2024_Gaz_place_national.zip 1
npx prettier --write public/data/neighbor-cities-v1.json
npm run test:once -- NeighborCities MunicipalAcquisition
```

Each row stores the GeoNames ID, name, latitude, longitude, population, axial q and r,
and a flag for separation by water. Up to eight seats appear in rings 1–6, seven in
7–12 and six in 13–18. The generator ranks by incorporation and population, allows up
to 12 km of displacement, avoids landmark lots and usually leaves a free hex between towns.
The result samples nearby places, including some unincorporated communities and towns
across national borders. Iqaluit has no qualifying neighbor. Review changed rows for
aliases, city districts, repeated population estimates, missing close neighbors and
island access. Existing purchases reference stable IDs, positions and account counts.
Treat changes to those terms as a save compatibility decision.

## River widths

The [286-location review](river-width-audit.md) covers the current weather catalog. The renderer intersects each existing river face with a simplified copy of Allen and Pavelsky's [GRWL V01.01](https://zenodo.org/records/1297434) summary centerlines ([paper](https://doi.org/10.1126/science.aat0636), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Both neighbors use the same face. A shared board supplies its actual projection, including placement retries. The rendered course is separate from dam eligibility, land ownership, resource access and simulation routing.

The generator intersects original reaches with the 10 km atlas hexagons before rounding. It stores pairs of entry and exit faces for apparent sources, neighboring river tiles and four-way crossings. A mouth can continue to another mapped river cell when the same surveyed path goes through the source. A conflicting receiving path rules out a join. Two disjoint adjacent pairs can pass through a cell separately. Pittsburgh illustrates both cases. The Ohio and Allegheny had gaps and the Monongahela passed through one cell twice. Off-grid shared maps do not inherit a solo city's crossings.

On all regional boards, a source tapers once instead of sprouting arbitrary tributaries. Three connected neighboring river tiles can create a tiny triangular loop. The renderer omits a shortcut, preferring one between junctions, while keeping a continuous route through all three tiles. This trades some island detail for readability. Hydro mouths are protected and lakes and coastlines retain their original boundaries. A single current animation cannot represent separate bends, so those tiles use only the water surface animation.

### Repairing gaps

Routing uses all eligible GRWL widths, including the reaches below 50 m, and the checked-in [supplement](../scripts/physical-water-supplement.geojson). Only the GRWL measurements determine width. Short surveyed reaches can have no complete pair of face crossings. The generator traces points in order, retaining the incoming and outgoing neighbors around a tight bend. It checks GRWL endpoint meetings within 150 m and allows a coarser supplemental endpoint within 200 m of a trunk. At a degree seam, comparably sized reaches may be paired when both ends are each other's nearest open endpoint within 2.5 km and one lies within 50 m of the seam. These tolerances support cartographic generalization and can miss a real junction.

The renderer applies each additional route as a whole, on the matching 10 km projection. It requires a terminal arm and avoids closing a route already linked through the river network. It can add a second face to a one-ended hydro site while preserving its original outlet and bank reservations. An ordered source trace can span up to two ordinary forest or plains plots. The scene fits structures to the riverbanks. The underlying plots retain their terrain, resource rules and ownership. Cities, landmarks, special sites and relief block intermediate crossings. Physical flow, dam placement and saved water masks still use the original board.

### What the player sees at bends and mouths

The near bank can hide an entire narrow stream at low water. Its water mesh now sits higher within the existing banks at low runoff. This adjustment fades as the water rises and matches at shared edges. At a three-way bend, a quadratic curve rounds the long outside bank. A reach entering and leaving the same face within 1.5 km of a junction gets a short rounded end if no other reach intersects the tile. Other headwaters keep a longer taper.

The generator retains sparse measurements lost in compression. An isolated reach cutting across a shared corner within 1.5 km can supply the width on a two-port bend. Between two crossings of the same measured reach it can also recover up to four missed faces within 2 km of that reach. A fork or competing nearby line stops this interpolation. These allowances reflect the grid resolution. They do not establish the exact position of a local bank.

A unique surveyed traversal into a neighboring basin can open a mouth. An unconnected tidal endpoint within 1 km of a single ocean face can also reach the sea. At Detroit, the lake reach ends above Amherstburg. The route continues to [Detroit River Light at the Lake Erie entrance](https://nauticalcharts.noaa.gov/publications/coast-pilot/files/cp6/CPB6_C07_WEB.pdf#page=4). Near Alton, the surveyed 1,008 m Mississippi reach crosses west into the adjoining lake cell. Two verified short returns close whole rivers in projection. The first 482 m of the Río Cobre in Kingston and an 891 m excursion near Darwin can be trimmed only where the other path remains connected.

### Stroke sizes

| Reach median in metres | Stroke across the tile |
| ---------------------- | ---------------------: |
| Below 50 or no match   |                     7% |
| 50 to below 150        |                  12.2% |
| 150 to below 400       |                  19.2% |
| 400 and above          |                    29% |

These are legible symbols on a 10 km grid. The thresholds are design choices. The upper cutoff follows the existing atlas's broad-channel class. River, lake and tidal centerlines can supply evidence for an existing river, including the White Nile backwater at Khartoum. Where several reaches cross a face the widest class wins. A single missing or minimum face between two river cells inherits broad only when every other connected face on both sides directly matches broad and each side has at least one. This interpolation can overstate a small link between large branches. Lake joins flare to the original basin opening. Marine passages retain their original profile.

Johannesburg's [Jukskei](../scripts/physical-water-supplement.geojson) at Lone Hill has a surveyed route but no qualifying width. Madrid's Manzanares also gets the minimum symbol. The Thames changes from a 67 m reach median to 868 m downstream. A reach median can miss substantial local variation, as shown by the [London Bridge survey](https://services.southwark.gov.uk/assets/attach/1866/1.1.1-Bankside-Borough-and-London-Bridge-Characterisation_Study_July_2013_LR.pdf#page=11). Width does not establish navigability, perennial flow or salinity.

Run `python scripts/generate-river-widths.py /path/to/GRWL_summaryStats.shp` with the pinned archive above, PyShp 3.2.1 and Shapely 2.2.0. Regenerate after changing the catalog or its atlas centers. The generator clips reaches to degree squares within the catalog's 205 km sampling windows, simplifies them at 0.001° for broad reaches and 0.008° otherwise, and rounds to 0.004°. This can miss or displace crossings, particularly near corners. Distant shared maps outside coverage and unavailable surveys use the minimum stroke. The hashed binary ships with the renderer in the offline web manifest and desktop package. It is independent of simulation data.

The service worker prewarms the content-hashed survey with the rest of the build and serves it cache-first. On a map, a shared request loads it without blocking play. After a failure, a mounted map retries once after 1.5 seconds or when connectivity returns if offline. If both attempts fail, the map keeps the minimum stroke until a later visit succeeds.

The shared board keeps its projection in memory. The renderer reads it once per map render from the cached opening, without putting functions on tile views. The opening algorithm can retry with a finer scale. For example, San Juan and Santo Domingo at seed 931 use four anchor steps (50.4 km per step) instead of three (67.2 km). Homes can move to dry land and the board grows with claims, so neither home positions nor visible radius reliably identifies that scale. Recomputing it outside the board would duplicate placement logic.

Of the river changes, only `MultiplayerTerritory.ts` changes inside the runtime graphs. Exposing the projection there changes the generated official, mod and co-op fingerprints. Current authored saves follow the [rules refresh](saves.md) path. Earlier mod snapshots and co-op checkpoints require matching runtimes. No saved fields, map versions or score seasons change.
