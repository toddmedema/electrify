# River scale by location

Three reviewers covered shards 01–10, 11–20 and 21–29 respectively. Each checked current Data Center openings (2025, 5M customer accounts, seed 931), the 18-ring physical map, GRWL and the linked local evidence from the [earlier audit](regional-geography-audit.md). The last column identifies a review focus, including features below map resolution. Follow the shard link and matching location ID for local sources and historical gaps. These are data and map checks, not a field survey or a screenshot of every location.

Each profile counts internal river faces once in the order **minimum / small / medium / broad / lake join**. Minimum includes missing measurements. Broad includes single gaps flanked entirely by broad crossings. Lake joins retain the basin opening. See [source classes and limitations](regional-maps.md#river-widths). All-zero rows retain the existing geography without adding rivers. Opening counts reflect the placed fleet and land allocation. The expanded column samples the underlying atlas before those adjustments.

The follow-up review covered all locations again in three alphabetical groups (95, 95 and 96). The course columns count **added links / omitted shortcuts / separate double bends / single sources / rounded tight bends**. Links and shortcuts count each internal crossing once. A zero course profile means the existing course needed no change under these rules. All counts describe the presentation layer, with width counts taken after route corrections.

A 10 km tile may contain several bends, a confluence or distinct channels. Shortcuts through three-cell loops are omitted where possible. This can simplify actual braids. Three opening loops remain in San Francisco and San Antonio where every side touches a protected channel or hydro site.

For the junction review, 58 independent QA batches covered the catalog in sorted ID order, five locations per batch and one in the final batch. Reviewers compared the opening and expanded channel graphs against GRWL and the supplemental reaches. They repeated the review after the first corrections. Follow-up checks compare each changed location with the previous pass. These diagrams show projected connections, not the finished 3D terrain. The [course rules](regional-maps.md#river-widths) explain which interruptions can be bridged.

The review corrected both latitude-40° seams south of Pittsburgh and the Youghiogheny junction near McKeesport. Madrid's 42 m Manzanares needs the minimum stroke and a real connection to the Jarama. Other examples include the Arve in Geneva, the Aniene in Rome and the Limmat near Zurich. Short lines can also be separate rivers. In Santo Domingo the Haina passes through a cell already containing the Isabela. A shared cell alone does not establish a confluence.

Residual uncertainty includes absent tributaries, channels leaving a cropped board and cases where projected topology conflicts with reserved parcels. For example, the St. Louis opening reserves Alton on the Mississippi and Porto's candidate crosses hills. The renderer leaves those sites intact. The counts are conditional on this seed and map extent. An added link is one reciprocal pair, including both ends of a route through an intermediate plot as separate links.

### Production screenshot review

QA inspected all 286 opening maps twice in production Chromium, in 58 batches per pass. Each batch contained five cities except the final batch of one. Reviewers used Custom Game at 1280 × 880, paused the map, checked the saved city ID, waited for the survey response and a drawn WebGL scene and compared the same seed on the next pass. The table below uses the fixed Data Center run for reproducible counts. The screenshot review used the default custom grid, with a separate recorded seed for each city.

The first pass exposed breaks hidden by the connectivity diagrams. The near bank hid narrow streams, including in Atlanta. A displaced corner pinched the Paraguay at Asunción. The Detroit River ended before Lake Erie and the Rosetta branch near Alexandria stopped short of the sea. Reviewers also found a closed Río Cobre and a repeated bend in Darwin's expanded data. The second pass caught pointed junctions at Ahmedabad, Hanoi and Guayaquil, along with oversized returns at Geneva and Hyderabad. Shortening those returns initially left triangular gaps in the ground. The final pass rechecked all 119 opening scenes containing either affected geometry plus ten comparison views in 26 batches. All 157 other final captures matched their previously reviewed PNGs byte for byte. QA found no further material rendering defects in the rechecked views. Across the catalog, 257 opening screenshots changed relative to the first pass.

Some apparent breaks have no safe surveyed connection under these rules. A hydro site near Azambuja on Lisbon's map already has two ports. Alton still interrupts the eastern arm near St. Louis. The endpoints near Tunis and Vladivostok lack a unique nearby sea crossing. Montréal's repeated pools include schematic hydro sites. The two channels south of Wilmington on Philadelphia's map are present in GRWL. These features were retained. The review does not cover every seed, pan position, water level or expanded board in screenshots.

### Catalog profiles

| Location             | Opening tiles | Opening        | Ring 18          | Opening courses | Ring 18 courses | Evidence and review focus                                         |
| -------------------- | ------------: | -------------- | ---------------- | --------------- | --------------- | ----------------------------------------------------------------- |
| PIT                  |          1027 | 96/83/52/17/8  | 95/83/54/17/8    | 13/1/2/18/79    | 14/1/2/17/80    | [Ohio and its two feeders](regional-geography-audit.md#shard-01)  |
| SF                   |          1027 | 51/30/1/7/6    | 50/31/1/7/6      | 0/0/0/7/11      | 1/2/0/5/14      | [Bay and delta](regional-geography-audit.md#shard-01)             |
| LA                   |           331 | 11/0/0/0/0     | 15/0/0/0/0       | 1/0/0/4/1       | 1/0/0/6/1       | [Concrete urban channels](regional-geography-audit.md#shard-01)   |
| CAMountains          |          1027 | 172/34/2/0/19  | 172/34/2/0/21    | 4/2/0/21/77     | 4/2/0/19/79     | [Tahoe outlet](regional-geography-audit.md#shard-01)              |
| HNL                  |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Pearl Harbor passage](regional-geography-audit.md#shard-01)      |
| SJU                  |           217 | 0/4/0/0/0      | 0/4/0/0/0        | 0/0/0/2/0       | 0/0/0/2/0       | [Loíza mouth](regional-geography-audit.md#shard-01)               |
| NewYork              |           397 | 12/16/11/10/2  | 37/56/23/22/3    | 0/0/0/4/19      | 2/0/0/15/43     | [Hudson and harbor](regional-geography-audit.md#shard-01)         |
| Chicago              |           817 | 35/63/35/0/5   | 47/86/40/0/9     | 6/1/0/9/34      | 6/1/0/11/48     | [Lake Michigan and canal](regional-geography-audit.md#shard-01)   |
| Houston              |           331 | 2/42/0/0/0     | 27/104/1/0/7     | 1/0/0/0/25      | 2/0/0/5/51      | [Ship channel and bay](regional-geography-audit.md#shard-01)      |
| Phoenix              |           331 | 18/28/5/0/1    | 39/42/5/0/4      | 2/0/0/3/17      | 3/0/0/5/29      | [Regulated Salt and Verde](regional-geography-audit.md#shard-01)  |
| Philadelphia         |           631 | 25/26/15/28/0  | 33/34/25/37/0    | 3/1/0/10/42     | 3/1/0/12/58     | [Delaware estuary](regional-geography-audit.md#shard-02)          |
| SanAntonio           |           919 | 180/17/3/0/15  | 194/18/3/0/16    | 1/2/1/13/61     | 1/4/1/14/68     | [Small urban channels](regional-geography-audit.md#shard-02)      |
| SanDiego             |           331 | 20/0/0/0/0     | 29/0/0/0/0       | 0/0/0/1/6       | 0/0/0/5/6       | [Seasonal outlets](regional-geography-audit.md#shard-02)          |
| Dallas               |           547 | 32/43/7/0/21   | 53/71/34/1/35    | 2/1/0/10/29     | 3/1/1/16/55     | [Reservoir interfaces](regional-geography-audit.md#shard-02)      |
| Austin               |           331 | 28/17/4/0/9    | 131/59/9/0/17    | 0/1/0/4/18      | 1/2/0/16/65     | [Colorado reservoirs](regional-geography-audit.md#shard-02)       |
| Manassas             |           331 | 31/20/27/0/0   | 103/45/40/13/0   | 4/2/0/11/22     | 4/3/0/27/61     | [Bull Run stream](regional-geography-audit.md#shard-02)           |
| Jacksonville         |           217 | 16/9/1/12/0    | 88/47/1/21/5     | 1/1/0/6/8       | 1/1/0/16/42     | [St Johns estuary](regional-geography-audit.md#shard-02)          |
| Columbus             |          1027 | 105/60/18/34/6 | 105/60/18/34/6   | 6/2/0/21/64     | 6/2/0/20/65     | [Urban tributaries](regional-geography-audit.md#shard-02)         |
| Indianapolis         |           919 | 94/113/0/7/3   | 103/126/0/11/3   | 4/2/0/10/70     | 4/2/0/14/77     | [White River feeders](regional-geography-audit.md#shard-02)       |
| Charlotte            |          1027 | 103/74/19/2/21 | 103/74/19/2/22   | 2/0/0/22/56     | 2/0/0/21/57     | [Reservoirs](regional-geography-audit.md#shard-02)                |
| Seattle              |           919 | 66/64/0/5/6    | 70/65/3/13/8     | 4/1/0/20/43     | 5/1/0/21/44     | [Puget Sound](regional-geography-audit.md#shard-03)               |
| Denver               |           331 | 17/12/0/0/2    | 68/38/0/0/5      | 1/0/0/0/10      | 1/0/0/5/33      | [Mountain feeders](regional-geography-audit.md#shard-03)          |
| BurlingtonVT         |           217 | 35/7/3/0/8     | 92/99/34/16/46   | 0/0/0/7/21      | 5/1/0/27/95     | [Lake Champlain](regional-geography-audit.md#shard-03)            |
| RutlandVT            |           217 | 27/17/13/0/3   | 90/73/38/12/22   | 2/0/0/6/17      | 4/0/0/24/66     | [Otter Creek](regional-geography-audit.md#shard-03)               |
| WhiteRiverJunctionVT |           217 | 21/22/8/0/5    | 93/98/36/6/23    | 1/0/0/5/17      | 5/2/0/28/76     | [White River junction](regional-geography-audit.md#shard-03)      |
| Boston               |          1027 | 21/25/39/4/7   | 21/25/39/4/7     | 2/1/0/10/33     | 2/1/0/10/33     | [Charles estuary](regional-geography-audit.md#shard-03)           |
| Detroit              |           331 | 4/9/3/6/5      | 41/35/16/6/7     | 2/0/0/7/3       | 2/0/0/16/22     | [Detroit River](regional-geography-audit.md#shard-03)             |
| Nashville            |           919 | 53/55/25/4/30  | 62/60/27/11/34   | 2/5/1/17/54     | 3/6/1/18/65     | [Cumberland bends](regional-geography-audit.md#shard-03)          |
| Portland             |           919 | 95/26/14/40/6  | 107/29/15/41/6   | 5/1/0/17/48     | 9/3/0/17/55     | [Columbia and Willamette](regional-geography-audit.md#shard-03)   |
| LasVegas             |           331 | 4/0/4/2/11     | 15/12/13/2/18    | 1/0/0/1/5       | 1/0/0/2/22      | [Reservoir and washes](regional-geography-audit.md#shard-03)      |
| Memphis              |           331 | 47/7/0/28/4    | 179/60/29/57/10  | 3/0/0/7/20      | 7/5/0/27/110    | [Mississippi continuity](regional-geography-audit.md#shard-04)    |
| Baltimore            |           331 | 14/2/13/11/0   | 45/57/31/32/0    | 1/0/0/3/16      | 8/2/0/15/51     | [Harbor passages](regional-geography-audit.md#shard-04)           |
| Milwaukee            |           331 | 20/23/0/0/11   | 36/60/31/0/26    | 0/1/0/11/20     | 3/2/0/18/55     | [Lake Michigan](regional-geography-audit.md#shard-04)             |
| Albuquerque          |           331 | 22/23/0/0/0    | 49/44/0/0/3      | 0/0/0/4/10      | 0/0/0/6/25      | [Rio Grande](regional-geography-audit.md#shard-04)                |
| Tucson               |           331 | 0/0/0/0/0      | 68/9/6/0/2       | 0/0/0/2/3       | 2/0/0/7/32      | [Intermittent washes](regional-geography-audit.md#shard-04)       |
| Fresno               |          1027 | 180/3/0/0/15   | 180/3/0/0/15     | 0/0/0/12/58     | 0/0/0/12/58     | [Sierra reservoirs](regional-geography-audit.md#shard-04)         |
| Sacramento           |          1027 | 154/53/1/8/17  | 155/52/1/8/19    | 4/2/0/22/73     | 5/3/0/19/76     | [Delta and tributaries](regional-geography-audit.md#shard-04)     |
| KansasCity           |           331 | 27/0/42/0/0    | 114/42/64/3/10   | 1/0/0/3/16      | 5/1/0/10/61     | [Missouri–Kansas junction](regional-geography-audit.md#shard-04)  |
| Atlanta              |          1027 | 86/101/15/7/32 | 86/102/15/8/32   | 3/1/0/23/82     | 5/1/0/21/82     | [Chattahoochee reservoirs](regional-geography-audit.md#shard-04)  |
| Miami                |           331 | 0/0/0/0/0      | 4/5/0/0/3        | 0/0/0/0/0       | 0/0/0/1/4       | [Coastal waters](regional-geography-audit.md#shard-04)            |
| Minneapolis          |           721 | 57/48/34/10/9  | 74/59/42/13/10   | 0/0/0/10/41     | 2/1/0/13/52     | [Upper Mississippi lakes](regional-geography-audit.md#shard-05)   |
| NewOrleans           |           331 | 21/13/0/23/15  | 54/42/16/41/27   | 1/3/0/2/20      | 7/3/0/7/56      | [Mississippi delta](regional-geography-audit.md#shard-05)         |
| SaltLakeCity         |           331 | 10/0/0/0/2     | 69/0/0/0/8       | 0/0/0/2/1       | 0/0/0/4/24      | [Great Salt Lake](regional-geography-audit.md#shard-05)           |
| Anchorage            |           331 | 4/11/11/10/4   | 13/81/23/14/8    | 4/1/0/7/11      | 9/3/0/22/43     | [Inlet and creeks](regional-geography-audit.md#shard-05)          |
| Fairbanks            |           217 | 37/0/15/5/0    | 108/54/62/39/0   | 0/0/0/1/13      | 13/3/0/10/82    | [Tanana and Chena](regional-geography-audit.md#shard-05)          |
| StLouis              |           331 | 6/21/5/42/2    | 78/43/18/72/6    | 7/3/0/9/16      | 11/3/0/15/57    | [Mississippi confluence](regional-geography-audit.md#shard-05)    |
| Cleveland            |           331 | 25/0/0/0/1     | 67/56/9/25/8     | 0/0/0/4/11      | 6/2/0/15/59     | [Lake Erie](regional-geography-audit.md#shard-05)                 |
| Buffalo              |           631 | 66/25/5/1/7    | 102/34/15/3/13   | 2/0/0/12/39     | 5/0/0/17/60     | [Niagara and Erie](regional-geography-audit.md#shard-05)          |
| Toronto              |           331 | 19/17/1/2/7    | 84/32/9/2/23     | 2/1/0/8/13      | 3/2/0/19/41     | [Lake Ontario](regional-geography-audit.md#shard-05)              |
| Montreal             |           331 | 17/17/17/19/27 | 95/63/36/33/47   | 6/0/0/9/28      | 14/1/0/24/70    | [St Lawrence](regional-geography-audit.md#shard-05)               |
| Vancouver            |           331 | 5/12/11/6/2    | 37/55/29/6/10    | 0/0/0/5/7       | 3/0/0/19/27     | [Fraser delta](regional-geography-audit.md#shard-06)              |
| Calgary              |           217 | 23/11/10/0/3   | 118/67/66/0/9    | 1/0/0/6/16      | 2/2/0/18/74     | [Bow and tributaries](regional-geography-audit.md#shard-06)       |
| Winnipeg             |           217 | 0/19/5/0/2     | 56/48/5/7/22     | 1/0/0/1/3       | 1/0/0/8/33      | [Red and Assiniboine](regional-geography-audit.md#shard-06)       |
| Halifax              |           217 | 6/0/0/0/2      | 34/0/0/3/5       | 0/0/0/1/0       | 1/0/0/9/2       | [Harbor mouth](regional-geography-audit.md#shard-06)              |
| Yellowknife          |           217 | 11/0/0/0/18    | 57/13/0/7/55     | 0/0/0/1/9       | 3/2/0/7/44      | [Lake shoreline](regional-geography-audit.md#shard-06)            |
| Iqaluit              |           217 | 4/34/0/0/4     | 5/102/8/5/14     | 1/0/0/6/14      | 2/1/0/23/39     | [Marine inlet](regional-geography-audit.md#shard-06)              |
| MexicoCity           |           331 | 19/0/0/0/2     | 100/22/0/0/4     | 0/0/0/3/3       | 1/1/0/12/28     | [Basin lakes](regional-geography-audit.md#shard-06)               |
| Guadalajara          |           217 | 17/14/0/0/3    | 114/49/0/0/6     | 1/0/0/0/6       | 1/0/0/9/44      | [Lake and outlet](regional-geography-audit.md#shard-06)           |
| Monterrey            |           271 | 30/0/0/0/0     | 124/9/0/0/7      | 0/0/0/2/10      | 1/0/0/10/51     | [Seasonal urban reach](regional-geography-audit.md#shard-06)      |
| Tijuana              |           331 | 23/0/0/0/0     | 29/0/0/0/0       | 0/0/0/1/7       | 0/0/0/3/8       | [Border channel](regional-geography-audit.md#shard-06)            |
| Cancun               |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coastal lagoons](regional-geography-audit.md#shard-07)           |
| Havana               |           217 | 3/0/0/0/0      | 3/0/0/0/0        | 0/0/0/2/1       | 0/0/0/2/1       | [Urban channels](regional-geography-audit.md#shard-07)            |
| SantoDomingo         |           217 | 15/1/0/0/0     | 24/8/0/0/0       | 0/0/0/8/5       | 0/0/0/9/7       | [Ozama](regional-geography-audit.md#shard-07)                     |
| PortAuPrince         |           217 | 6/0/0/0/0      | 9/5/0/0/0        | 0/0/0/1/3       | 0/1/0/2/7       | [Bay and drainage](regional-geography-audit.md#shard-07)          |
| Kingston             |           217 | 7/0/0/0/0      | 7/0/0/0/0        | 0/2/1/2/3       | 0/2/1/2/3       | [Harbor and gullies](regional-geography-audit.md#shard-07)        |
| Nassau               |           469 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-07)                    |
| Bridgetown           |          1027 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-07)                    |
| GuatemalaCity        |           217 | 20/11/0/0/3    | 94/76/0/0/4      | 0/0/0/9/12      | 4/1/0/25/63     | [Highland streams](regional-geography-audit.md#shard-07)          |
| SanSalvador          |           217 | 18/0/7/0/6     | 72/13/9/0/8      | 1/0/0/1/5       | 3/1/0/8/31      | [Urban feeders](regional-geography-audit.md#shard-07)             |
| Tegucigalpa          |           217 | 26/12/0/0/0    | 97/73/3/2/7      | 1/0/0/7/7       | 4/1/0/20/43     | [Mountain channels](regional-geography-audit.md#shard-07)         |
| Managua              |           217 | 7/0/0/0/3      | 55/22/0/0/3      | 0/0/0/1/1       | 0/0/0/7/29      | [Lake basin](regional-geography-audit.md#shard-08)                |
| SanJoseCR            |           217 | 19/11/0/0/0    | 38/47/13/3/1     | 0/0/0/7/9       | 6/2/0/13/33     | [Urban streams](regional-geography-audit.md#shard-08)             |
| PanamaCity           |           217 | 7/0/0/0/3      | 15/1/0/0/4       | 0/0/0/5/4       | 0/0/0/7/5       | [Canal lakes](regional-geography-audit.md#shard-08)               |
| Bogota               |           217 | 21/11/2/0/0    | 41/107/56/7/0    | 0/0/0/7/12      | 10/2/0/27/60    | [Highland river](regional-geography-audit.md#shard-08)            |
| Medellin             |           217 | 14/20/0/0/0    | 22/145/42/15/0   | 1/0/0/3/12      | 12/2/0/38/57    | [Valley channel](regional-geography-audit.md#shard-08)            |
| Caracas              |           217 | 9/0/0/0/1      | 27/1/0/0/3       | 0/0/0/3/0       | 0/0/0/4/7       | [Urban channels](regional-geography-audit.md#shard-08)            |
| Quito                |           217 | 10/9/0/0/0     | 36/141/29/15/0   | 1/0/0/4/4       | 11/2/0/41/67    | [Highland drainage](regional-geography-audit.md#shard-08)         |
| Guayaquil            |           217 | 1/32/13/6/0    | 6/92/13/6/1      | 5/1/0/10/19     | 10/4/0/22/39    | [Tidal Guayas](regional-geography-audit.md#shard-08)              |
| Lima                 |           217 | 4/5/0/0/0      | 4/14/0/0/0       | 0/0/0/2/4       | 0/0/0/3/5       | [Rímac](regional-geography-audit.md#shard-08)                     |
| LaPaz                |           217 | 9/11/0/0/0     | 17/99/47/0/4     | 1/0/0/4/6       | 9/1/0/23/46     | [Mountain drainage](regional-geography-audit.md#shard-08)         |
| Santiago             |           271 | 1/40/4/0/0     | 13/105/18/0/5    | 3/0/0/7/11      | 6/0/0/20/33     | [Mapocho and Maipo](regional-geography-audit.md#shard-09)         |
| BuenosAires          |           331 | 11/1/4/18/0    | 21/47/13/34/0    | 2/0/0/6/9       | 9/2/0/15/30     | [Río de la Plata](regional-geography-audit.md#shard-09)           |
| Cordoba              |           217 | 25/0/0/0/3     | 51/0/0/0/3       | 1/0/0/4/1       | 1/0/0/6/14      | [Urban reach](regional-geography-audit.md#shard-09)               |
| Mendoza              |           217 | 0/14/0/0/2     | 54/34/0/0/4      | 0/0/0/3/6       | 2/0/0/10/21     | [Irrigation and reservoirs](regional-geography-audit.md#shard-09) |
| Ushuaia              |           217 | 0/0/0/0/0      | 1/10/0/0/0       | 0/0/0/0/0       | 1/1/0/1/4       | [Coastal opening](regional-geography-audit.md#shard-09)           |
| Montevideo           |           271 | 1/4/7/0/0      | 3/5/7/0/0        | 0/0/0/4/3       | 0/0/0/8/3       | [Estuary](regional-geography-audit.md#shard-09)                   |
| Asuncion             |           217 | 10/4/0/21/0    | 33/52/0/43/0     | 0/0/0/8/10      | 5/1/0/17/37     | [Paraguay River](regional-geography-audit.md#shard-09)            |
| SaoPaulo             |           331 | 6/24/0/1/4     | 11/81/9/2/9      | 1/0/0/4/12      | 5/2/0/11/34     | [Reservoirs](regional-geography-audit.md#shard-09)                |
| RioDeJaneiro         |           331 | 0/12/0/0/0     | 12/26/16/0/2     | 0/0/0/2/1       | 0/1/0/4/19      | [Bay opening](regional-geography-audit.md#shard-09)               |
| Brasilia             |           217 | 1/4/0/0/1      | 21/64/0/0/2      | 0/0/0/1/4       | 1/0/0/9/34      | [Lake opening](regional-geography-audit.md#shard-09)              |
| Salvador             |           217 | 0/0/1/0/1      | 1/23/1/0/3       | 0/0/0/1/1       | 0/0/0/5/11      | [Bay opening](regional-geography-audit.md#shard-10)               |
| Fortaleza            |           217 | 4/0/0/0/0      | 5/10/0/0/0       | 0/0/0/2/1       | 0/0/0/5/4       | [Coastal channels](regional-geography-audit.md#shard-10)          |
| Manaus               |           217 | 8/13/11/29/4   | 11/47/68/86/29   | 10/0/1/8/14     | 24/4/2/27/62    | [Negro and Solimões](regional-geography-audit.md#shard-10)        |
| PortoAlegre          |           331 | 2/16/13/5/0    | 2/48/38/5/0      | 2/1/0/4/15      | 3/3/1/11/34     | [Guaíba](regional-geography-audit.md#shard-10)                    |
| Recife               |           271 | 14/0/0/0/0     | 26/10/0/0/0      | 0/0/0/2/6       | 1/0/0/4/14      | [Urban channels](regional-geography-audit.md#shard-10)            |
| Belem                |           217 | 4/16/24/18/3   | 6/89/82/55/4     | 8/2/0/11/25     | 13/5/0/51/78    | [Guajará Bay](regional-geography-audit.md#shard-10)               |
| Georgetown           |           217 | 1/12/0/14/0    | 8/57/15/45/0     | 1/0/0/2/10      | 5/2/1/13/30     | [Demerara mouth](regional-geography-audit.md#shard-10)            |
| Paramaribo           |           217 | 1/26/1/14/0    | 1/68/14/39/2     | 1/1/0/4/11      | 2/1/0/14/28     | [Suriname estuary](regional-geography-audit.md#shard-10)          |
| London               |           271 | 9/20/0/6/0     | 30/32/6/6/0      | 1/0/0/2/17      | 2/0/0/9/30      | [Thames tidal transition](regional-geography-audit.md#shard-10)   |
| Manchester           |           331 | 27/15/0/6/0    | 70/30/2/12/0     | 1/0/0/10/10     | 1/0/0/17/33     | [Irwell and ship canal](regional-geography-audit.md#shard-10)     |
| Edinburgh            |           331 | 14/24/0/6/0    | 28/50/0/12/6     | 1/0/0/8/10      | 1/1/0/18/26     | [Forth and Leith](regional-geography-audit.md#shard-11)           |
| Dublin               |           331 | 23/1/0/0/2     | 50/7/22/1/15     | 1/1/0/7/6       | 3/2/0/16/27     | [Liffey](regional-geography-audit.md#shard-11)                    |
| Paris                |           217 | 11/32/16/0/0   | 76/89/54/0/0     | 2/3/2/2/23      | 4/7/3/20/64     | [Seine and Marne](regional-geography-audit.md#shard-11)           |
| Marseille            |           721 | 12/37/2/13/3   | 14/44/6/13/4     | 2/0/0/9/14      | 2/0/0/14/17     | [Huveaune and Berre](regional-geography-audit.md#shard-11)        |
| Lyon                 |          1027 | 57/105/53/0/3  | 58/106/52/0/3    | 6/1/0/18/65     | 8/2/0/16/66     | [Rhône and Saône](regional-geography-audit.md#shard-11)           |
| Madrid               |           331 | 35/14/0/0/5    | 145/38/1/2/12    | 2/0/0/4/7       | 2/0/0/13/43     | [Manzanares](regional-geography-audit.md#shard-11)                |
| Barcelona            |           331 | 19/0/0/0/0     | 46/14/14/0/3     | 0/0/0/3/8       | 2/1/0/13/28     | [Besòs and Llobregat](regional-geography-audit.md#shard-11)       |
| Seville              |           331 | 15/10/10/6/0   | 31/24/22/6/3     | 2/0/0/4/6       | 2/0/0/6/22      | [Guadalquivir and Guadaíra](regional-geography-audit.md#shard-11) |
| Lisbon               |           331 | 11/2/11/8/0    | 34/15/24/8/5     | 1/0/0/3/14      | 2/0/0/7/31      | [Tagus estuary](regional-geography-audit.md#shard-11)             |
| Porto                |           331 | 16/11/13/0/2   | 47/22/42/0/4     | 2/1/0/7/9       | 5/1/0/14/27     | [Douro and Leça](regional-geography-audit.md#shard-11)            |
| Rome                 |           217 | 23/17/0/0/0    | 57/25/0/0/0      | 1/0/0/4/13      | 2/1/0/8/25      | [Tiber and Aniene](regional-geography-audit.md#shard-12)          |
| Milan                |          1027 | 82/117/31/1/15 | 82/117/31/1/15   | 5/2/0/24/56     | 5/2/0/24/56     | [Lambro and Po](regional-geography-audit.md#shard-12)             |
| Naples               |           217 | 11/10/0/0/0    | 46/10/0/0/0      | 0/0/0/2/4       | 0/0/0/6/12      | [Bay and Sarno](regional-geography-audit.md#shard-12)             |
| Palermo              |           217 | 2/0/0/0/0      | 14/0/0/0/0       | 0/0/0/2/0       | 0/0/0/3/8       | [Oreto](regional-geography-audit.md#shard-12)                     |
| Berlin               |           271 | 30/8/19/0/6    | 95/77/53/9/12    | 3/0/0/2/17      | 10/3/0/16/69    | [Spree and lakes](regional-geography-audit.md#shard-12)           |
| Munich               |          1027 | 105/89/35/0/6  | 105/89/35/0/6    | 5/0/0/16/65     | 5/0/0/16/65     | [Isar and Würm](regional-geography-audit.md#shard-12)             |
| Hamburg              |           331 | 6/26/13/9/2    | 16/53/24/12/2    | 3/1/0/11/20     | 4/2/0/14/42     | [Tidal Elbe](regional-geography-audit.md#shard-12)                |
| Frankfurt            |          1027 | 85/68/52/5/0   | 84/68/53/5/0     | 6/5/0/22/66     | 7/6/0/21/67     | [Main and Rhine](regional-geography-audit.md#shard-12)            |
| Cologne              |           631 | 55/36/54/3/0   | 104/55/73/4/0    | 7/1/0/17/44     | 12/3/0/23/70    | [Rhine and Erft](regional-geography-audit.md#shard-12)            |
| Vienna               |           331 | 48/13/24/1/5   | 140/69/39/7/7    | 2/0/0/6/27      | 6/0/0/11/80     | [Danube and Wien](regional-geography-audit.md#shard-12)           |
| Zurich               |           331 | 29/27/10/5/8   | 110/85/24/5/19   | 3/0/0/8/23      | 6/3/0/22/73     | [Limmat and lake](regional-geography-audit.md#shard-13)           |
| Geneva               |           331 | 14/24/18/0/4   | 56/122/50/0/8    | 2/0/0/7/14      | 7/1/0/17/67     | [Rhône and Arve](regional-geography-audit.md#shard-13)            |
| Amsterdam            |           271 | 0/10/28/9/3    | 40/49/45/13/12   | 5/0/0/3/8       | 12/2/0/10/44    | [Freshwater lakes](regional-geography-audit.md#shard-13)          |
| Rotterdam            |           919 | 36/46/39/18/6  | 40/49/42/18/6    | 7/1/0/10/43     | 7/1/0/12/45     | [Nieuwe Maas](regional-geography-audit.md#shard-13)               |
| Brussels             |           331 | 26/22/2/8/1    | 62/63/30/15/7    | 1/0/0/2/18      | 10/1/0/11/57    | [Buried Senne](regional-geography-audit.md#shard-13)              |
| Copenhagen           |           331 | 0/0/0/0/0      | 0/6/0/0/0        | 0/0/0/1/0       | 0/0/0/3/1       | [Øresund](regional-geography-audit.md#shard-13)                   |
| Oslo                 |           331 | 12/25/7/7/18   | 29/84/23/7/50    | 1/0/0/2/24      | 2/0/0/7/61      | [Fjord](regional-geography-audit.md#shard-13)                     |
| Bergen               |           331 | 0/0/0/0/0      | 9/7/0/0/3        | 0/0/0/0/0       | 0/0/0/4/8       | [Osterøy passages](regional-geography-audit.md#shard-13)          |
| Tromso               |           331 | 1/9/4/0/2      | 12/41/4/0/10     | 1/0/0/4/4       | 2/0/0/12/14     | [Narrow sound](regional-geography-audit.md#shard-13)              |
| Stockholm            |           331 | 4/0/0/0/1      | 13/0/6/1/10      | 0/0/0/0/4       | 0/0/0/2/11      | [Mälaren](regional-geography-audit.md#shard-13)                   |
| Gothenburg           |           331 | 0/1/7/2/1      | 0/8/9/2/2        | 0/0/0/1/2       | 0/0/0/5/4       | [Göta mouth](regional-geography-audit.md#shard-14)                |
| Helsinki             |           331 | 12/0/0/0/0     | 33/1/2/0/13      | 0/0/0/5/6       | 0/0/0/9/14      | [Vantaanjoki](regional-geography-audit.md#shard-14)               |
| Reykjavik            |           217 | 0/8/1/8/1      | 9/61/13/23/9     | 3/0/0/5/2       | 6/0/0/29/29     | [Fjord and outlet](regional-geography-audit.md#shard-14)          |
| Warsaw               |           217 | 12/23/15/6/3   | 86/61/27/15/8    | 2/0/0/3/17      | 2/0/0/8/64      | [Vistula and Narew](regional-geography-audit.md#shard-14)         |
| Krakow               |           919 | 108/50/13/0/9  | 116/57/14/0/10   | 2/1/1/18/48     | 4/2/1/16/53     | [Vistula and Raba](regional-geography-audit.md#shard-14)          |
| Prague               |           331 | 41/34/8/0/5    | 187/55/8/0/8     | 1/0/0/5/29      | 2/1/0/26/82     | [Vltava](regional-geography-audit.md#shard-14)                    |
| Budapest             |          1027 | 72/56/34/34/13 | 72/56/34/35/13   | 4/1/1/14/54     | 5/1/1/13/54     | [Danube](regional-geography-audit.md#shard-14)                    |
| Bucharest            |           331 | 53/21/1/10/2   | 114/50/5/37/18   | 2/1/0/8/30      | 8/2/0/13/60     | [Dâmbovița](regional-geography-audit.md#shard-14)                 |
| Sofia                |           331 | 58/0/0/0/2     | 140/24/0/27/2    | 0/0/0/9/11      | 3/1/0/15/46     | [Iskar reservoir](regional-geography-audit.md#shard-14)           |
| Belgrade             |           331 | 16/15/12/45/0  | 57/60/59/64/6    | 5/1/1/8/24      | 9/3/1/13/74     | [Sava and Danube](regional-geography-audit.md#shard-14)           |
| Zagreb               |           331 | 9/66/4/0/1     | 69/132/32/0/2    | 2/3/0/4/32      | 4/4/0/14/82     | [Sava](regional-geography-audit.md#shard-15)                      |
| Athens               |           331 | 0/0/0/0/0      | 1/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Compressed Kifisos](regional-geography-audit.md#shard-15)        |
| Kyiv                 |           217 | 6/4/10/1/5     | 59/28/51/3/11    | 1/1/0/1/14      | 4/2/0/10/54     | [Dnipro reservoirs](regional-geography-audit.md#shard-15)         |
| Minsk                |           217 | 20/5/0/0/4     | 96/65/0/0/5      | 1/1/0/3/12      | 3/2/0/14/55     | [Svislach](regional-geography-audit.md#shard-15)                  |
| Riga                 |           331 | 14/13/7/8/10   | 86/38/14/10/14   | 2/1/0/3/14      | 2/1/0/10/36     | [Daugava mouth](regional-geography-audit.md#shard-15)             |
| Vilnius              |           331 | 33/35/9/0/2    | 96/69/39/0/7     | 8/3/0/9/23      | 12/3/0/20/62    | [Neris and Vilnia](regional-geography-audit.md#shard-15)          |
| Tallinn              |           217 | 7/0/0/0/0      | 44/11/0/0/1      | 0/0/0/4/1       | 1/1/1/9/19      | [Pirita and Jägala](regional-geography-audit.md#shard-15)         |
| Moscow               |           271 | 15/29/6/0/5    | 34/64/48/8/15    | 3/1/0/4/15      | 3/1/0/14/51     | [Moskva](regional-geography-audit.md#shard-15)                    |
| StPetersburg         |           331 | 19/0/1/9/5     | 37/34/30/9/14    | 0/1/0/2/17      | 1/1/0/7/45      | [Neva outflow](regional-geography-audit.md#shard-15)              |
| Murmansk             |           217 | 6/12/0/13/1    | 9/25/2/30/26     | 1/0/0/2/10      | 2/0/0/8/18      | [Kola inlet](regional-geography-audit.md#shard-15)                |
| Istanbul             |           331 | 4/1/0/0/0      | 69/9/0/0/0       | 0/0/0/3/2       | 2/0/0/3/26      | [Bosphorus](regional-geography-audit.md#shard-16)                 |
| Ankara               |           217 | 10/14/0/0/2    | 76/58/0/2/12     | 0/0/0/5/13      | 3/1/0/8/50      | [Ankara Çayı](regional-geography-audit.md#shard-16)               |
| Dubai                |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Tidal creek](regional-geography-audit.md#shard-16)               |
| AbuDhabi             |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coast and lakes](regional-geography-audit.md#shard-16)           |
| Doha                 |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Inland sea](regional-geography-audit.md#shard-16)                |
| Riyadh               |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Managed wadi](regional-geography-audit.md#shard-16)              |
| Jeddah               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coastal lagoons](regional-geography-audit.md#shard-16)           |
| KuwaitCity           |           217 | 0/0/0/12/0     | 3/3/30/32/0      | 0/0/0/0/8       | 2/1/0/9/23      | [Tidal channels](regional-geography-audit.md#shard-16)            |
| Manama               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Island coast](regional-geography-audit.md#shard-16)              |
| Muscat               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Wadis](regional-geography-audit.md#shard-16)                     |
| Baghdad              |           217 | 0/1/39/0/0     | 1/26/91/0/0      | 0/2/0/2/18      | 4/3/0/4/43      | [Tigris and Diyala](regional-geography-audit.md#shard-17)         |
| Tehran               |           331 | 17/0/0/0/0     | 17/0/0/0/0       | 0/0/0/4/5       | 0/0/0/4/5       | [Eastern Jajrud](regional-geography-audit.md#shard-17)            |
| Amman                |           217 | 18/0/0/0/1     | 35/0/0/0/3       | 2/1/0/4/6       | 2/1/0/8/9       | [Jordan and Zarqa](regional-geography-audit.md#shard-17)          |
| Beirut               |           217 | 20/0/0/0/0     | 34/0/0/0/2       | 1/0/0/8/2       | 1/0/0/9/7       | [Damour](regional-geography-audit.md#shard-17)                    |
| Damascus             |           217 | 28/0/0/0/0     | 49/0/0/0/2       | 0/0/0/9/13      | 2/1/0/17/16     | [Barada](regional-geography-audit.md#shard-17)                    |
| TelAviv              |           331 | 19/0/0/0/1     | 40/0/0/0/3       | 0/0/0/5/5       | 2/0/0/12/10     | [Yarkon and Ayalon](regional-geography-audit.md#shard-17)         |
| Jerusalem            |           271 | 21/0/0/0/1     | 30/0/0/0/3       | 0/0/0/4/9       | 0/0/0/5/10      | [Saline Dead Sea](regional-geography-audit.md#shard-17)           |
| Baku                 |           217 | 0/0/0/0/0      | 1/17/7/0/2       | 0/0/0/0/0       | 2/1/0/0/8       | [Caspian coast](regional-geography-audit.md#shard-17)             |
| Tbilisi              |           217 | 40/22/11/0/2   | 114/93/17/0/9    | 3/1/0/5/19      | 5/2/0/23/57     | [Mtkvari and Aragvi](regional-geography-audit.md#shard-17)        |
| Yerevan              |           217 | 16/18/0/0/2    | 98/56/14/0/9     | 3/1/0/3/15      | 8/3/0/17/51     | [Hrazdan and Aras](regional-geography-audit.md#shard-17)          |
| Tashkent             |           217 | 0/15/3/0/3     | 2/28/15/26/7     | 1/0/0/2/3       | 3/0/0/5/20      | [Charvak outlet](regional-geography-audit.md#shard-18)            |
| Almaty               |           217 | 9/4/0/0/1      | 15/28/11/0/4     | 0/0/0/5/4       | 0/0/0/10/13     | [Mountain streams](regional-geography-audit.md#shard-18)          |
| Astana               |           217 | 15/2/0/0/2     | 34/2/0/0/2       | 0/0/0/1/2       | 0/0/0/2/6       | [Ishim](regional-geography-audit.md#shard-18)                     |
| Kabul                |           217 | 23/2/0/0/1     | 37/9/14/0/3      | 0/0/1/4/7       | 0/0/1/7/17      | [Logar junction](regional-geography-audit.md#shard-18)            |
| Cairo                |           331 | 14/5/22/14/0   | 42/13/49/23/2    | 1/0/0/6/17      | 3/1/0/8/34      | [Nile branches](regional-geography-audit.md#shard-18)             |
| Alexandria           |           217 | 9/0/7/0/0      | 13/5/43/0/0      | 1/0/0/0/3       | 2/1/0/2/19      | [Rosetta mouth](regional-geography-audit.md#shard-18)             |
| Casablanca           |           217 | 0/6/0/0/0      | 1/40/0/0/2       | 1/1/0/1/3       | 1/1/0/3/21      | [Oum Er-Rbia](regional-geography-audit.md#shard-18)               |
| Marrakesh            |           217 | 8/0/0/0/0      | 15/24/0/0/2      | 0/0/0/3/0       | 0/0/0/4/14      | [Seasonal Tensift](regional-geography-audit.md#shard-18)          |
| Algiers              |           217 | 0/3/0/0/0      | 0/9/0/0/0        | 0/0/0/1/1       | 0/0/0/2/5       | [Bay](regional-geography-audit.md#shard-18)                       |
| Tunis                |           217 | 9/0/0/0/0      | 9/0/0/0/0        | 0/0/0/2/2       | 0/0/0/2/2       | [Medjerda](regional-geography-audit.md#shard-18)                  |
| Tripoli              |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-19)                    |
| Lagos                |           331 | 8/9/0/0/4      | 20/30/0/0/5      | 1/1/0/3/7       | 1/1/0/4/22      | [Brackish lagoon](regional-geography-audit.md#shard-19)           |
| Abuja                |           217 | 8/29/0/0/0     | 11/106/14/56/6   | 1/0/0/5/19      | 5/0/0/17/68     | [Gurara](regional-geography-audit.md#shard-19)                    |
| Kano                 |           217 | 18/8/0/0/3     | 35/46/0/0/8      | 0/0/0/3/7       | 2/0/0/14/22     | [Tiga reservoir](regional-geography-audit.md#shard-19)            |
| Accra                |           271 | 9/0/0/3/4      | 10/12/3/8/5      | 0/0/0/3/5       | 1/0/0/5/11      | [Odaw and Weija](regional-geography-audit.md#shard-19)            |
| Abidjan              |           217 | 0/8/0/0/1      | 1/33/19/0/3      | 0/0/0/0/2       | 0/1/0/3/21      | [Brackish lagoon](regional-geography-audit.md#shard-19)           |
| Dakar                |           331 | 0/0/0/0/0      | 2/0/0/0/0        | 0/0/0/0/0       | 0/0/0/1/0       | [Atlantic opening](regional-geography-audit.md#shard-19)          |
| Bamako               |           217 | 7/0/0/22/0     | 36/35/13/48/5    | 0/0/0/0/10      | 2/2/0/6/48      | [Niger](regional-geography-audit.md#shard-19)                     |
| Ouagadougou          |           217 | 25/0/0/0/3     | 50/19/0/0/5      | 0/0/0/2/7       | 0/1/0/2/24      | [Massili](regional-geography-audit.md#shard-19)                   |
| Niamey               |           217 | 0/0/18/0/0     | 0/0/45/1/0       | 0/0/0/0/3       | 0/0/0/0/13      | [Niger](regional-geography-audit.md#shard-19)                     |
| Khartoum             |           217 | 2/0/19/5/3     | 2/0/36/20/11     | 0/0/1/1/9       | 1/0/1/0/27      | [White and Blue Nile](regional-geography-audit.md#shard-20)       |
| AddisAbaba           |           217 | 26/3/2/0/2     | 52/38/2/0/2      | 1/1/0/7/9       | 2/1/0/9/25      | [Akaki streams](regional-geography-audit.md#shard-20)             |
| Nairobi              |           217 | 11/7/0/0/0     | 26/27/3/3/6      | 1/0/0/1/5       | 1/0/0/5/26      | [Urban stream](regional-geography-audit.md#shard-20)              |
| Mombasa              |           217 | 6/0/0/0/0      | 8/23/2/0/0       | 0/0/0/1/3       | 1/1/0/2/13      | [Kilindini channel](regional-geography-audit.md#shard-20)         |
| Kampala              |           217 | 7/0/0/8/1      | 7/4/0/12/16      | 0/0/0/3/4       | 0/0/0/4/13      | [Lake Victoria outlet](regional-geography-audit.md#shard-20)      |
| Kigali               |           217 | 10/14/0/0/4    | 28/85/0/0/11     | 1/1/0/3/9       | 2/1/0/7/31      | [Nyabarongo](regional-geography-audit.md#shard-20)                |
| DarEsSalaam          |           217 | 11/0/0/0/0     | 17/14/5/17/0     | 0/0/0/2/1       | 2/1/0/10/12     | [Msimbazi](regional-geography-audit.md#shard-20)                  |
| Kinshasa             |           217 | 8/14/0/22/0    | 21/52/16/50/0    | 4/1/0/5/17      | 4/1/0/10/48     | [Congo and Malebo](regional-geography-audit.md#shard-20)          |
| Luanda               |           217 | 12/7/6/0/2     | 19/7/16/0/4      | 3/3/0/5/9       | 5/3/0/5/15      | [Bengo and Dande](regional-geography-audit.md#shard-20)           |
| Lusaka               |           331 | 13/22/0/2/2    | 13/38/0/21/3     | 1/2/0/6/8       | 1/2/0/8/18      | [Chalimbana and Kafue](regional-geography-audit.md#shard-20)      |
| Harare               |           217 | 14/8/0/0/3     | 41/16/0/0/3      | 0/0/0/2/11      | 0/0/0/9/16      | [Manyame reservoirs](regional-geography-audit.md#shard-21)        |
| Maputo               |           217 | 14/20/0/0/2    | 18/104/0/0/13    | 2/2/0/8/15      | 6/8/0/14/41     | [Matola estuary](regional-geography-audit.md#shard-21)            |
| Gaborone             |           217 | 19/0/0/0/3     | 52/0/0/0/3       | 0/0/0/1/4       | 0/0/0/3/15      | [Notwane dam](regional-geography-audit.md#shard-21)               |
| Windhoek             |           217 | 2/0/0/0/0      | 17/0/0/0/0       | 0/0/0/1/0       | 0/0/0/1/3       | [Ephemeral rivers](regional-geography-audit.md#shard-21)          |
| Johannesburg         |           331 | 6/11/0/0/1     | 14/38/4/0/3      | 0/0/0/4/5       | 1/2/0/6/24      | [Jukskei and Vaal](regional-geography-audit.md#shard-21)          |
| CapeTown             |           217 | 0/0/0/0/0      | 11/22/0/0/1      | 0/0/0/0/0       | 1/0/0/5/12      | [Diep below scale](regional-geography-audit.md#shard-21)          |
| Durban               |           217 | 7/11/0/0/3     | 7/72/0/0/3       | 0/0/0/5/9       | 2/4/0/12/38     | [uMngeni](regional-geography-audit.md#shard-21)                   |
| Antananarivo         |           217 | 12/20/0/0/1    | 27/141/26/0/1    | 1/1/0/2/10      | 7/2/0/29/46     | [Ikopa](regional-geography-audit.md#shard-21)                     |
| PortLouis            |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-21)                    |
| Delhi                |           331 | 5/1/21/5/0     | 19/32/27/26/0    | 0/0/0/0/14      | 3/2/0/3/38      | [Yamuna](regional-geography-audit.md#shard-21)                    |
| Mumbai               |           397 | 6/54/18/9/6    | 12/135/22/14/14  | 4/0/0/23/24     | 9/2/0/41/53     | [Mithi and Thane](regional-geography-audit.md#shard-22)           |
| Bengaluru            |           331 | 41/14/10/0/0   | 74/52/29/0/12    | 2/1/0/5/18      | 2/2/0/10/48     | [Arkavathy](regional-geography-audit.md#shard-22)                 |
| Chennai              |           331 | 25/0/1/0/0     | 43/6/7/0/0       | 0/0/0/5/5       | 1/0/0/8/12      | [Cooum](regional-geography-audit.md#shard-22)                     |
| Kolkata              |           331 | 12/29/27/67/6  | 39/81/122/128/12 | 16/3/0/18/39    | 34/7/0/54/97    | [Hooghly](regional-geography-audit.md#shard-22)                   |
| Hyderabad            |           217 | 3/20/1/0/0     | 3/48/8/7/22      | 1/0/0/5/10      | 3/1/0/14/26     | [Musi](regional-geography-audit.md#shard-22)                      |
| Ahmedabad            |           217 | 0/11/0/0/0     | 1/14/43/1/2      | 0/0/0/3/0       | 1/0/0/5/17      | [Sabarmati](regional-geography-audit.md#shard-22)                 |
| Pune                 |           217 | 1/65/8/2/4     | 6/193/35/24/22   | 6/0/0/14/19     | 17/2/1/45/74    | [Mula and Mutha](regional-geography-audit.md#shard-22)            |
| Jaipur               |           217 | 0/0/0/0/0      | 23/19/13/3/2     | 0/0/0/0/0       | 4/0/0/3/17      | [Seasonal lake](regional-geography-audit.md#shard-22)             |
| Lucknow              |           217 | 6/21/0/15/0    | 14/79/80/79/0    | 2/1/0/4/17      | 14/8/0/13/89    | [Sai and Gomti](regional-geography-audit.md#shard-22)             |
| Karachi              |           271 | 18/0/0/0/0     | 21/0/36/16/0     | 0/0/0/5/4       | 3/2/0/14/19     | [Seasonal Lyari](regional-geography-audit.md#shard-22)            |
| Lahore               |           217 | 4/11/19/0/0    | 7/62/78/28/7     | 0/0/0/4/11      | 4/2/0/13/40     | [Ravi and drain](regional-geography-audit.md#shard-23)            |
| Islamabad            |           217 | 9/26/8/4/6     | 17/123/60/21/16  | 1/0/0/8/16      | 7/1/0/23/62     | [Soan](regional-geography-audit.md#shard-23)                      |
| Dhaka                |           217 | 19/37/24/27/1  | 57/152/116/84/10 | 10/1/0/18/20    | 37/8/0/54/97    | [Meghna](regional-geography-audit.md#shard-23)                    |
| Chittagong           |           217 | 7/23/12/5/5    | 19/96/31/40/5    | 4/0/1/5/17      | 11/2/2/28/52    | [Karnaphuli](regional-geography-audit.md#shard-23)                |
| Colombo              |           217 | 0/13/0/0/0     | 14/17/5/0/5      | 0/0/0/5/1       | 0/0/0/9/10      | [Kalu](regional-geography-audit.md#shard-23)                      |
| Kathmandu            |           217 | 9/28/0/0/0     | 22/138/6/26/0    | 0/0/0/10/7      | 12/2/1/30/48    | [Bagmati](regional-geography-audit.md#shard-23)                   |
| Male                 |          1027 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-23)                    |
| Tokyo                |           331 | 6/53/14/0/2    | 9/114/15/2/2     | 5/0/1/8/15      | 9/1/1/24/34     | [Arakawa and Tama](regional-geography-audit.md#shard-23)          |
| Osaka                |           331 | 3/46/4/5/1     | 9/114/15/8/1     | 4/0/0/18/16     | 10/1/0/37/43    | [Yodo](regional-geography-audit.md#shard-23)                      |
| Sapporo              |           217 | 11/16/9/3/1    | 17/72/9/3/1      | 5/0/0/7/15      | 9/0/0/17/31     | [Toyohira](regional-geography-audit.md#shard-23)                  |
| Fukuoka              |           331 | 9/16/0/0/0     | 9/40/0/0/0       | 2/2/0/10/7      | 2/2/0/19/12     | [Hakata tributaries](regional-geography-audit.md#shard-24)        |
| Nagoya               |           331 | 11/42/10/1/1   | 13/146/18/9/1    | 7/2/1/10/30     | 21/8/1/40/71    | [Kiso](regional-geography-audit.md#shard-24)                      |
| Seoul                |           331 | 7/43/26/25/11  | 11/94/51/27/24   | 5/0/1/17/34     | 11/2/1/39/60    | [Han and feeders](regional-geography-audit.md#shard-24)           |
| Busan                |           331 | 5/13/12/8/1    | 5/48/16/8/8      | 6/3/0/9/16      | 8/4/0/19/30     | [Nakdong](regional-geography-audit.md#shard-24)                   |
| Beijing              |           331 | 34/15/0/0/1    | 54/40/6/0/7      | 2/0/0/4/9       | 2/1/0/8/23      | [Wenyu](regional-geography-audit.md#shard-24)                     |
| Shanghai             |           331 | 12/3/0/22/0    | 13/18/8/47/0     | 0/0/0/7/12      | 0/0/0/13/30     | [Huangpu](regional-geography-audit.md#shard-24)                   |
| Guangzhou            |           331 | 3/51/39/66/1   | 11/123/71/93/6   | 12/1/0/25/46    | 17/4/0/44/92    | [Pearl arms](regional-geography-audit.md#shard-24)                |
| Shenzhen             |           331 | 6/17/21/27/0   | 6/68/43/86/4     | 7/1/0/15/17     | 15/1/1/29/66    | [Urban reaches](regional-geography-audit.md#shard-24)             |
| Chengdu              |           331 | 0/85/26/5/0    | 6/199/94/12/3    | 8/1/0/13/37     | 15/2/2/42/98    | [Min diversion](regional-geography-audit.md#shard-24)             |
| Chongqing            |           217 | 0/32/14/14/13  | 4/148/76/40/20   | 6/2/0/11/23     | 18/9/0/39/97    | [Yangtze and Jialing](regional-geography-audit.md#shard-24)       |
| Wuhan                |           331 | 1/50/41/20/13  | 7/115/77/40/28   | 4/1/0/13/34     | 8/5/0/38/74     | [Yangtze and lakes](regional-geography-audit.md#shard-25)         |
| Xian                 |           271 | 3/30/15/0/0    | 20/56/34/0/18    | 2/0/0/4/12      | 5/0/0/11/31     | [Wei](regional-geography-audit.md#shard-25)                       |
| Harbin               |           217 | 6/8/17/13/0    | 10/41/39/55/0    | 2/0/0/1/15      | 6/0/0/8/47      | [Songhua](regional-geography-audit.md#shard-25)                   |
| Urumqi               |           217 | 13/0/0/0/0     | 16/5/7/0/1       | 0/0/0/1/6       | 1/0/0/6/12      | [Valley stream](regional-geography-audit.md#shard-25)             |
| Lhasa                |           217 | 2/11/22/0/0    | 10/30/34/6/1     | 2/0/0/4/4       | 4/0/0/11/11     | [Kyi Chu](regional-geography-audit.md#shard-25)                   |
| HongKong             |           217 | 5/0/1/1/0      | 9/62/45/56/2     | 1/0/0/6/1       | 12/2/0/19/44    | [Victoria Harbour](regional-geography-audit.md#shard-25)          |
| Taipei               |           331 | 9/13/12/0/0    | 9/41/15/0/0      | 3/0/0/9/9       | 4/0/0/18/19     | [Tamsui](regional-geography-audit.md#shard-25)                    |
| Ulaanbaatar          |           217 | 12/0/0/0/0     | 26/7/0/0/0       | 0/0/0/2/2       | 0/0/0/2/9       | [Tuul](regional-geography-audit.md#shard-25)                      |
| Vladivostok          |           217 | 0/9/2/0/0      | 1/53/10/0/0      | 0/0/0/5/3       | 3/2/0/12/14     | [Golden Horn](regional-geography-audit.md#shard-25)               |
| Novosibirsk          |           217 | 1/16/0/16/2    | 3/42/4/36/4      | 2/0/0/2/13      | 4/0/0/8/24      | [Ob reservoir](regional-geography-audit.md#shard-25)              |
| Yakutsk              |           217 | 2/0/0/16/0     | 9/14/0/47/0      | 0/0/0/0/0       | 3/0/0/1/18      | [Lena](regional-geography-audit.md#shard-26)                      |
| Bangkok              |           331 | 4/42/22/0/0    | 6/94/32/0/0      | 5/1/0/3/17      | 7/2/0/9/35      | [Chao Phraya](regional-geography-audit.md#shard-26)               |
| ChiangMai            |           217 | 4/18/5/0/0     | 10/98/34/9/7     | 2/0/0/3/7       | 5/2/0/15/46     | [Ping](regional-geography-audit.md#shard-26)                      |
| HoChiMinhCity        |           331 | 1/32/22/51/3   | 2/74/33/107/5    | 10/2/0/7/25     | 16/3/0/18/59    | [Tidal Saigon](regional-geography-audit.md#shard-26)              |
| Hanoi                |           331 | 17/51/56/40/5  | 19/150/94/55/6   | 15/3/0/17/48    | 21/6/0/37/99    | [Red River](regional-geography-audit.md#shard-26)                 |
| PhnomPenh            |           217 | 2/10/4/35/3    | 9/59/16/81/7     | 4/1/0/4/13      | 6/2/0/19/45     | [Mekong](regional-geography-audit.md#shard-26)                    |
| Vientiane            |           217 | 0/1/16/25/2    | 2/53/21/75/4     | 0/2/0/5/13      | 5/5/0/15/47     | [Mekong](regional-geography-audit.md#shard-26)                    |
| Yangon               |           217 | 2/26/26/27/0   | 19/102/109/108/0 | 8/1/0/10/25     | 27/6/0/45/95    | [Tidal port](regional-geography-audit.md#shard-26)                |
| KualaLumpur          |           331 | 9/5/5/4/0      | 14/42/41/7/0     | 1/1/0/5/8       | 6/3/0/14/42     | [Klang and Gombak](regional-geography-audit.md#shard-26)          |
| Singapore            |           271 | 6/0/0/0/0      | 7/15/21/33/0     | 0/0/0/2/2       | 1/0/0/17/29     | [Marine strait](regional-geography-audit.md#shard-26)             |
| Jakarta              |           331 | 9/14/0/0/0     | 9/36/0/0/0       | 0/0/0/6/0       | 1/1/0/15/5      | [Gated Ciliwung](regional-geography-audit.md#shard-27)            |
| Surabaya             |           331 | 6/27/0/0/1     | 6/61/3/0/2       | 0/1/0/1/13      | 0/1/0/8/27      | [Kalimas](regional-geography-audit.md#shard-27)                   |
| Denpasar             |           271 | 3/0/0/0/0      | 3/0/0/0/0        | 0/0/0/1/1       | 0/0/0/1/1       | [Tukad Badung](regional-geography-audit.md#shard-27)              |
| Medan                |           217 | 8/27/0/0/0     | 13/94/5/0/0      | 3/0/0/7/10      | 5/1/0/22/26     | [Deli](regional-geography-audit.md#shard-27)                      |
| Manila               |           331 | 10/24/2/0/1    | 12/75/9/3/2      | 3/0/0/11/11     | 11/1/0/28/32    | [Pasig](regional-geography-audit.md#shard-27)                     |
| Cebu                 |           217 | 2/0/0/0/0      | 2/35/0/0/0       | 0/0/0/4/0       | 2/1/0/12/10     | [Butuanon](regional-geography-audit.md#shard-27)                  |
| Davao                |           217 | 3/34/0/0/0     | 8/93/12/0/7      | 0/0/0/6/10      | 2/0/0/29/36     | [Talomo and Davao](regional-geography-audit.md#shard-27)          |
| BandarSeriBegawan    |           271 | 7/29/3/0/0     | 9/86/28/1/0      | 1/0/1/9/9       | 2/2/1/26/43     | [Tidal Brunei](regional-geography-audit.md#shard-27)              |
| Sydney               |           331 | 1/13/11/2/3    | 6/34/21/3/5      | 3/0/0/5/8       | 4/1/0/13/22     | [Parramatta passage](regional-geography-audit.md#shard-27)        |
| Melbourne            |           331 | 18/0/0/0/0     | 18/0/0/0/0       | 0/0/0/2/8       | 0/0/0/2/8       | [Yarra](regional-geography-audit.md#shard-27)                     |
| Brisbane             |           331 | 16/5/10/0/2    | 16/10/13/0/2     | 1/0/0/12/11     | 1/0/0/16/14     | [Brisbane and Wivenhoe](regional-geography-audit.md#shard-28)     |
| Perth                |           331 | 29/0/1/1/0     | 38/0/1/1/0       | 0/0/0/4/11      | 0/0/0/4/13      | [Swan estuary](regional-geography-audit.md#shard-28)              |
| Adelaide             |           217 | 8/0/7/3/1      | 8/0/35/3/2       | 0/0/0/3/6       | 2/2/0/4/19      | [Torrens](regional-geography-audit.md#shard-28)                   |
| Hobart               |           217 | 0/19/0/0/0     | 21/22/7/1/4      | 0/0/0/2/9       | 0/0/0/7/19      | [Derwent passage](regional-geography-audit.md#shard-28)           |
| Darwin               |           217 | 0/5/12/0/1     | 0/31/15/6/1      | 3/0/0/2/11      | 3/1/0/11/19     | [Middle Arm](regional-geography-audit.md#shard-28)                |
| Canberra             |           217 | 5/12/0/0/4     | 23/63/3/2/7      | 2/2/0/5/5       | 2/2/0/14/40     | [Lake and Murrumbidgee](regional-geography-audit.md#shard-28)     |
| AliceSprings         |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Dry Todd](regional-geography-audit.md#shard-28)                  |
| Auckland             |           217 | 1/0/11/5/0     | 30/10/21/10/5    | 0/1/0/4/5       | 2/1/0/11/15     | [Harbors](regional-geography-audit.md#shard-28)                   |
| Wellington           |           331 | 5/19/3/0/2     | 35/49/11/0/2     | 1/1/0/6/5       | 1/1/0/13/24     | [Inner harbor](regional-geography-audit.md#shard-28)              |
| Christchurch         |           217 | 6/0/16/0/0     | 65/26/31/0/4     | 0/0/0/0/8       | 0/0/0/21/34     | [Waimakariri](regional-geography-audit.md#shard-28)               |
| Queenstown           |           217 | 29/4/4/0/6     | 73/52/39/6/13    | 0/0/0/7/12      | 1/0/0/25/40     | [Wakatipu outlet](regional-geography-audit.md#shard-29)           |
| Suva                 |           271 | 2/21/2/2/0     | 3/30/2/2/0       | 3/0/0/9/6       | 3/0/0/10/8      | [Rewa](regional-geography-audit.md#shard-29)                      |
| PortMoresby          |           217 | 7/20/0/0/1     | 9/69/0/0/1       | 2/0/0/3/9       | 3/1/0/11/29     | [Laloki reservoir](regional-geography-audit.md#shard-29)          |
| Noumea               |           217 | 2/0/0/0/0      | 2/0/0/0/0        | 0/0/0/1/0       | 0/0/0/1/0       | [Dumbéa](regional-geography-audit.md#shard-29)                    |
| Papeete              |          1027 | 1/0/0/0/0      | 3/0/0/0/0        | 0/0/0/2/0       | 0/0/0/3/0       | [Papenoo](regional-geography-audit.md#shard-29)                   |
| Honiara              |           169 | 4/0/0/0/0      | 4/0/0/0/0        | 0/0/0/1/0       | 0/0/0/1/0       | [Lungga](regional-geography-audit.md#shard-29)                    |
