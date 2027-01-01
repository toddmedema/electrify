# River scale by location

Three reviewers covered shards 01–10, 11–20 and 21–29 respectively. Each checked current Data Center openings (2025, 5M customer accounts, seed 931), the 18-ring physical map, GRWL and the linked local evidence from the [earlier audit](regional-geography-audit.md). The last column identifies a review focus, including features below map resolution. Follow the shard link and matching location ID for local sources and historical gaps. These are data and map checks, not a field survey or a screenshot of every location.

Each profile counts internal river faces once in the order **minimum / small / medium / broad / lake join**. Minimum includes missing measurements. Broad includes single gaps flanked entirely by broad crossings. Lake joins retain the basin opening. See [source classes and limitations](regional-maps.md#river-widths). All-zero rows retain the existing geography without adding rivers. Opening counts reflect the placed fleet and land allocation. The expanded column samples the underlying atlas before those adjustments.

The follow-up review covered all locations again in three alphabetical groups (95, 95 and 96). The course columns count **added links / omitted shortcuts / separate double bends / single sources / rounded tight bends**. Links and shortcuts count each internal crossing once. A zero course profile means the existing course needed no change under these rules. All counts describe the presentation layer, with width counts taken after route corrections.

A 10 km tile may contain several bends, a confluence or distinct channels. Shortcuts through three-cell loops are omitted where possible. This can simplify actual braids. Three opening loops remain in San Francisco and San Antonio where every side touches a protected channel or hydro site.

For the junction review, 58 independent QA batches covered the catalog in sorted ID order, five locations per batch and one in the final batch. Reviewers compared the opening and expanded channel graphs against GRWL and the supplemental reaches. They repeated the review after the first corrections. Follow-up checks compare each changed location with the previous pass. These diagrams show projected connections, not the finished 3D terrain. The [course rules](regional-maps.md#river-widths) explain which interruptions can be bridged.

The review corrected both latitude-40° seams south of Pittsburgh and the Youghiogheny junction near McKeesport. Madrid's 42 m Manzanares needs the minimum stroke and a real connection to the Jarama. Other examples include the Arve in Geneva, the Aniene in Rome and the Limmat near Zurich. Short lines can also be separate rivers. In Santo Domingo the Haina passes through a cell already containing the Isabela. A shared cell alone does not establish a confluence.

Residual uncertainty includes absent tributaries, channels leaving a cropped board and cases where projected topology conflicts with reserved parcels. For example, the St. Louis opening reserves Alton on the Mississippi and Porto's candidate crosses hills. The renderer leaves those sites intact. The counts are conditional on this seed and map extent. An added link is one reciprocal pair, including both ends of a route through an intermediate plot as separate links.

| Location             | Opening tiles | Opening        | Ring 18          | Opening courses | Ring 18 courses | Evidence and review focus                                         |
| -------------------- | ------------: | -------------- | ---------------- | --------------- | --------------- | ----------------------------------------------------------------- |
| PIT                  |          1027 | 108/73/50/17/8 | 107/73/52/17/8   | 13/1/2/18/79    | 14/1/2/17/80    | [Ohio and its two feeders](regional-geography-audit.md#shard-01)  |
| SF                   |          1027 | 58/25/1/5/6    | 57/26/1/5/6      | 0/0/0/7/11      | 1/2/0/5/14      | [Bay and delta](regional-geography-audit.md#shard-01)             |
| LA                   |           331 | 11/0/0/0/0     | 15/0/0/0/0       | 1/0/0/4/1       | 1/0/0/6/1       | [Concrete urban channels](regional-geography-audit.md#shard-01)   |
| CAMountains          |          1027 | 176/30/2/0/19  | 176/30/2/0/21    | 4/2/0/21/77     | 4/2/0/19/79     | [Tahoe outlet](regional-geography-audit.md#shard-01)              |
| HNL                  |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Pearl Harbor passage](regional-geography-audit.md#shard-01)      |
| SJU                  |           217 | 0/4/0/0/0      | 0/4/0/0/0        | 0/0/0/2/0       | 0/0/0/2/0       | [Loíza mouth](regional-geography-audit.md#shard-01)               |
| NewYork              |           397 | 15/15/11/8/2   | 44/54/23/17/3    | 0/0/0/4/19      | 2/0/0/15/43     | [Hudson and harbor](regional-geography-audit.md#shard-01)         |
| Chicago              |           817 | 46/55/32/0/5   | 60/78/35/0/9     | 6/1/0/9/34      | 6/1/0/11/48     | [Lake Michigan and canal](regional-geography-audit.md#shard-01)   |
| Houston              |           331 | 12/32/0/0/0    | 46/85/1/0/6      | 1/0/0/0/25      | 1/0/0/6/51      | [Ship channel and bay](regional-geography-audit.md#shard-01)      |
| Phoenix              |           331 | 25/22/4/0/1    | 47/35/4/0/4      | 2/0/0/3/17      | 3/0/0/5/29      | [Regulated Salt and Verde](regional-geography-audit.md#shard-01)  |
| Philadelphia         |           631 | 30/25/13/26/0  | 39/33/22/35/0    | 3/1/0/10/42     | 3/1/0/12/58     | [Delaware estuary](regional-geography-audit.md#shard-02)          |
| SanAntonio           |           919 | 181/16/3/0/15  | 195/17/3/0/16    | 1/2/1/13/61     | 1/4/1/14/68     | [Small urban channels](regional-geography-audit.md#shard-02)      |
| SanDiego             |           331 | 20/0/0/0/0     | 29/0/0/0/0       | 0/0/0/1/6       | 0/0/0/5/6       | [Seasonal outlets](regional-geography-audit.md#shard-02)          |
| Dallas               |           547 | 38/39/5/0/21   | 65/63/30/1/35    | 2/1/0/10/29     | 3/1/1/16/55     | [Reservoir interfaces](regional-geography-audit.md#shard-02)      |
| Austin               |           331 | 29/16/4/0/9    | 141/49/9/0/17    | 0/1/0/4/18      | 1/2/0/16/65     | [Colorado reservoirs](regional-geography-audit.md#shard-02)       |
| Manassas             |           331 | 34/19/25/0/0   | 110/42/38/11/0   | 4/2/0/11/22     | 4/3/0/27/61     | [Bull Run stream](regional-geography-audit.md#shard-02)           |
| Jacksonville         |           217 | 17/8/1/12/0    | 91/45/1/20/5     | 1/1/0/6/8       | 1/1/0/16/42     | [St Johns estuary](regional-geography-audit.md#shard-02)          |
| Columbus             |          1027 | 117/52/18/30/6 | 117/52/18/30/6   | 6/2/0/21/64     | 6/2/0/20/65     | [Urban tributaries](regional-geography-audit.md#shard-02)         |
| Indianapolis         |           919 | 104/103/0/7/3  | 113/116/0/11/3   | 4/2/0/10/70     | 4/2/0/14/77     | [White River feeders](regional-geography-audit.md#shard-02)       |
| Charlotte            |          1027 | 114/66/18/0/21 | 114/66/18/0/22   | 2/0/0/22/56     | 2/0/0/21/57     | [Reservoirs](regional-geography-audit.md#shard-02)                |
| Seattle              |           919 | 72/57/0/5/6    | 76/58/3/13/8     | 3/1/0/21/43     | 4/1/0/22/44     | [Puget Sound](regional-geography-audit.md#shard-03)               |
| Denver               |           331 | 19/10/0/0/2    | 78/28/0/0/5      | 1/0/0/0/10      | 1/0/0/5/33      | [Mountain feeders](regional-geography-audit.md#shard-03)          |
| BurlingtonVT         |           217 | 35/7/3/0/8     | 107/87/32/15/46  | 0/0/0/7/21      | 5/1/0/27/95     | [Lake Champlain](regional-geography-audit.md#shard-03)            |
| RutlandVT            |           217 | 31/16/10/0/3   | 110/61/30/12/22  | 2/0/0/6/17      | 4/0/0/24/66     | [Otter Creek](regional-geography-audit.md#shard-03)               |
| WhiteRiverJunctionVT |           217 | 26/19/6/0/5    | 104/90/33/6/23   | 1/0/0/5/17      | 5/2/0/28/76     | [White River junction](regional-geography-audit.md#shard-03)      |
| Boston               |          1027 | 30/21/33/4/7   | 30/21/33/4/7     | 1/1/0/11/33     | 1/1/0/11/33     | [Charles estuary](regional-geography-audit.md#shard-03)           |
| Detroit              |           331 | 4/9/3/5/4      | 45/34/13/5/6     | 0/0/0/8/3       | 0/0/0/17/22     | [Detroit River](regional-geography-audit.md#shard-03)             |
| Nashville            |           919 | 61/51/21/4/30  | 69/57/23/11/34   | 2/5/1/17/54     | 3/6/1/18/65     | [Cumberland bends](regional-geography-audit.md#shard-03)          |
| Portland             |           919 | 108/21/12/33/6 | 120/24/13/34/6   | 4/1/0/18/48     | 8/3/0/18/55     | [Columbia and Willamette](regional-geography-audit.md#shard-03)   |
| LasVegas             |           331 | 6/0/2/2/11     | 20/11/9/2/18     | 1/0/0/1/5       | 1/0/0/2/22      | [Reservoir and washes](regional-geography-audit.md#shard-03)      |
| Memphis              |           331 | 53/7/0/21/4    | 193/57/28/46/10  | 2/0/0/8/20      | 6/5/0/28/110    | [Mississippi continuity](regional-geography-audit.md#shard-04)    |
| Baltimore            |           331 | 17/2/10/11/0   | 59/52/26/28/0    | 1/0/0/3/16      | 8/2/0/15/51     | [Harbor passages](regional-geography-audit.md#shard-04)           |
| Milwaukee            |           331 | 25/18/0/0/11   | 44/55/28/0/26    | 0/1/0/11/20     | 3/2/0/18/55     | [Lake Michigan](regional-geography-audit.md#shard-04)             |
| Albuquerque          |           331 | 26/19/0/0/0    | 56/37/0/0/3      | 0/0/0/4/10      | 0/0/0/6/25      | [Rio Grande](regional-geography-audit.md#shard-04)                |
| Tucson               |           331 | 0/0/0/0/0      | 68/9/6/0/2       | 0/0/0/2/3       | 2/0/0/7/32      | [Intermittent washes](regional-geography-audit.md#shard-04)       |
| Fresno               |          1027 | 180/3/0/0/15   | 180/3/0/0/15     | 0/0/0/12/58     | 0/0/0/12/58     | [Sierra reservoirs](regional-geography-audit.md#shard-04)         |
| Sacramento           |          1027 | 158/49/0/8/17  | 159/48/0/8/19    | 3/2/0/23/74     | 4/3/0/20/77     | [Delta and tributaries](regional-geography-audit.md#shard-04)     |
| KansasCity           |           331 | 35/0/34/0/0    | 127/40/53/3/10   | 1/0/0/3/16      | 5/1/0/10/61     | [Missouri–Kansas junction](regional-geography-audit.md#shard-04)  |
| Atlanta              |          1027 | 100/93/10/6/32 | 100/94/10/7/32   | 3/1/0/23/82     | 5/1/0/21/82     | [Chattahoochee reservoirs](regional-geography-audit.md#shard-04)  |
| Miami                |           331 | 0/0/0/0/0      | 4/5/0/0/3        | 0/0/0/0/0       | 0/0/0/1/4       | [Coastal waters](regional-geography-audit.md#shard-04)            |
| Minneapolis          |           721 | 67/41/31/10/9  | 91/49/35/13/10   | 0/0/0/10/41     | 2/1/0/13/52     | [Upper Mississippi lakes](regional-geography-audit.md#shard-05)   |
| NewOrleans           |           331 | 23/11/0/23/15  | 57/39/16/41/27   | 1/3/0/2/20      | 7/3/0/7/56      | [Mississippi delta](regional-geography-audit.md#shard-05)         |
| SaltLakeCity         |           331 | 10/0/0/0/2     | 69/0/0/0/8       | 0/0/0/2/1       | 0/0/0/4/24      | [Great Salt Lake](regional-geography-audit.md#shard-05)           |
| Anchorage            |           331 | 8/9/8/10/4     | 23/73/20/14/8    | 3/1/0/8/12      | 8/3/0/23/44     | [Inlet and creeks](regional-geography-audit.md#shard-05)          |
| Fairbanks            |           217 | 40/0/12/5/0    | 126/50/54/33/0   | 0/0/0/1/13      | 13/3/0/10/82    | [Tanana and Chena](regional-geography-audit.md#shard-05)          |
| StLouis              |           331 | 13/16/3/42/2   | 92/35/12/72/5    | 7/3/0/9/16      | 10/3/0/16/57    | [Mississippi confluence](regional-geography-audit.md#shard-05)    |
| Cleveland            |           331 | 25/0/0/0/1     | 81/49/9/18/7     | 0/0/0/4/11      | 5/2/0/16/59     | [Lake Erie](regional-geography-audit.md#shard-05)                 |
| Buffalo              |           631 | 68/23/5/1/7    | 105/32/14/3/12   | 2/0/0/12/39     | 4/0/0/18/60     | [Niagara and Erie](regional-geography-audit.md#shard-05)          |
| Toronto              |           331 | 23/13/1/2/7    | 90/26/9/2/23     | 2/1/0/8/13      | 3/2/0/19/41     | [Lake Ontario](regional-geography-audit.md#shard-05)              |
| Montreal             |           331 | 21/14/17/18/25 | 103/56/36/32/45  | 4/0/0/11/26     | 12/1/0/26/68    | [St Lawrence](regional-geography-audit.md#shard-05)               |
| Vancouver            |           331 | 7/10/11/6/2    | 43/51/27/6/10    | 0/0/0/5/7       | 3/0/0/19/27     | [Fraser delta](regional-geography-audit.md#shard-06)              |
| Calgary              |           217 | 26/8/10/0/3    | 133/59/59/0/9    | 1/0/0/6/16      | 2/2/0/18/74     | [Bow and tributaries](regional-geography-audit.md#shard-06)       |
| Winnipeg             |           217 | 1/18/5/0/2     | 65/41/5/5/22     | 1/0/0/1/3       | 1/0/0/8/33      | [Red and Assiniboine](regional-geography-audit.md#shard-06)       |
| Halifax              |           217 | 6/0/0/0/2      | 34/0/0/3/4       | 0/0/0/1/0       | 0/0/0/10/2      | [Harbor mouth](regional-geography-audit.md#shard-06)              |
| Yellowknife          |           217 | 11/0/0/0/18    | 59/11/0/7/55     | 0/0/0/1/9       | 3/2/0/7/44      | [Lake shoreline](regional-geography-audit.md#shard-06)            |
| Iqaluit              |           217 | 4/34/0/0/4     | 8/99/8/5/14      | 1/0/0/6/14      | 2/1/0/23/39     | [Marine inlet](regional-geography-audit.md#shard-06)              |
| MexicoCity           |           331 | 19/0/0/0/2     | 102/20/0/0/4     | 0/0/0/3/3       | 1/1/0/12/28     | [Basin lakes](regional-geography-audit.md#shard-06)               |
| Guadalajara          |           217 | 18/13/0/0/3    | 122/41/0/0/6     | 1/0/0/0/6       | 1/0/0/9/44      | [Lake and outlet](regional-geography-audit.md#shard-06)           |
| Monterrey            |           271 | 30/0/0/0/0     | 126/7/0/0/7      | 0/0/0/2/10      | 1/0/0/10/51     | [Seasonal urban reach](regional-geography-audit.md#shard-06)      |
| Tijuana              |           331 | 23/0/0/0/0     | 29/0/0/0/0       | 0/0/0/1/7       | 0/0/0/3/8       | [Border channel](regional-geography-audit.md#shard-06)            |
| Cancun               |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coastal lagoons](regional-geography-audit.md#shard-07)           |
| Havana               |           217 | 3/0/0/0/0      | 3/0/0/0/0        | 0/0/0/2/1       | 0/0/0/2/1       | [Urban channels](regional-geography-audit.md#shard-07)            |
| SantoDomingo         |           217 | 15/1/0/0/0     | 24/8/0/0/0       | 0/0/0/8/5       | 0/0/0/9/7       | [Ozama](regional-geography-audit.md#shard-07)                     |
| PortAuPrince         |           217 | 6/0/0/0/0      | 9/5/0/0/0        | 0/0/0/1/3       | 0/1/0/2/7       | [Bay and drainage](regional-geography-audit.md#shard-07)          |
| Kingston             |           217 | 8/0/0/0/0      | 8/0/0/0/0        | 0/1/1/0/4       | 0/1/1/0/4       | [Harbor and gullies](regional-geography-audit.md#shard-07)        |
| Nassau               |           469 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-07)                    |
| Bridgetown           |          1027 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-07)                    |
| GuatemalaCity        |           217 | 22/9/0/0/3     | 102/68/0/0/4     | 0/0/0/9/12      | 4/1/0/25/63     | [Highland streams](regional-geography-audit.md#shard-07)          |
| SanSalvador          |           217 | 18/0/7/0/6     | 75/10/9/0/8      | 1/0/0/1/5       | 3/1/0/8/31      | [Urban feeders](regional-geography-audit.md#shard-07)             |
| Tegucigalpa          |           217 | 26/12/0/0/0    | 108/64/1/2/7     | 1/0/0/7/7       | 4/1/0/20/43     | [Mountain channels](regional-geography-audit.md#shard-07)         |
| Managua              |           217 | 7/0/0/0/3      | 56/21/0/0/3      | 0/0/0/1/1       | 0/0/0/7/29      | [Lake basin](regional-geography-audit.md#shard-08)                |
| SanJoseCR            |           217 | 20/10/0/0/0    | 43/42/13/3/1     | 0/0/0/7/9       | 6/2/0/13/33     | [Urban streams](regional-geography-audit.md#shard-08)             |
| PanamaCity           |           217 | 7/0/0/0/3      | 15/1/0/0/4       | 0/0/0/5/4       | 0/0/0/7/5       | [Canal lakes](regional-geography-audit.md#shard-08)               |
| Bogota               |           217 | 21/11/2/0/0    | 59/99/46/7/0     | 0/0/0/7/12      | 10/2/0/27/60    | [Highland river](regional-geography-audit.md#shard-08)            |
| Medellin             |           217 | 20/14/0/0/0    | 44/125/40/15/0   | 1/0/0/3/12      | 12/2/0/38/57    | [Valley channel](regional-geography-audit.md#shard-08)            |
| Caracas              |           217 | 9/0/0/0/1      | 27/1/0/0/3       | 0/0/0/3/0       | 0/0/0/4/7       | [Urban channels](regional-geography-audit.md#shard-08)            |
| Quito                |           217 | 11/8/0/0/0     | 52/126/28/15/0   | 1/0/0/4/4       | 11/2/0/41/67    | [Highland drainage](regional-geography-audit.md#shard-08)         |
| Guayaquil            |           217 | 4/30/12/6/0    | 9/90/12/6/1      | 5/1/0/10/19     | 10/4/0/22/39    | [Tidal Guayas](regional-geography-audit.md#shard-08)              |
| Lima                 |           217 | 4/5/0/0/0      | 4/14/0/0/0       | 0/0/0/2/4       | 0/0/0/3/5       | [Rímac](regional-geography-audit.md#shard-08)                     |
| LaPaz                |           217 | 11/9/0/0/0     | 30/90/43/0/4     | 1/0/0/4/6       | 9/1/0/23/46     | [Mountain drainage](regional-geography-audit.md#shard-08)         |
| Santiago             |           271 | 4/38/3/0/0     | 26/95/15/0/5     | 3/0/0/7/11      | 6/0/0/20/33     | [Mapocho and Maipo](regional-geography-audit.md#shard-09)         |
| BuenosAires          |           331 | 11/1/4/17/0    | 27/42/13/32/0    | 1/0/0/7/9       | 8/2/0/16/30     | [Río de la Plata](regional-geography-audit.md#shard-09)           |
| Cordoba              |           217 | 25/0/0/0/3     | 51/0/0/0/3       | 1/0/0/4/1       | 1/0/0/6/14      | [Urban reach](regional-geography-audit.md#shard-09)               |
| Mendoza              |           217 | 0/14/0/0/2     | 55/33/0/0/4      | 0/0/0/3/6       | 2/0/0/10/21     | [Irrigation and reservoirs](regional-geography-audit.md#shard-09) |
| Ushuaia              |           217 | 0/0/0/0/0      | 1/10/0/0/0       | 0/0/0/0/0       | 1/1/0/1/4       | [Coastal opening](regional-geography-audit.md#shard-09)           |
| Montevideo           |           271 | 1/4/7/0/0      | 3/5/7/0/0        | 0/0/0/4/3       | 0/0/0/8/3       | [Estuary](regional-geography-audit.md#shard-09)                   |
| Asuncion             |           217 | 13/4/0/18/0    | 38/50/0/40/0     | 0/0/0/8/10      | 5/1/0/17/37     | [Paraguay River](regional-geography-audit.md#shard-09)            |
| SaoPaulo             |           331 | 14/16/0/1/4    | 24/68/9/2/9      | 1/0/0/4/12      | 5/2/0/11/34     | [Reservoirs](regional-geography-audit.md#shard-09)                |
| RioDeJaneiro         |           331 | 1/11/0/0/0     | 16/23/15/0/2     | 0/0/0/2/1       | 0/1/0/4/19      | [Bay opening](regional-geography-audit.md#shard-09)               |
| Brasilia             |           217 | 3/2/0/0/1      | 29/56/0/0/2      | 0/0/0/1/4       | 1/0/0/9/34      | [Lake opening](regional-geography-audit.md#shard-09)              |
| Salvador             |           217 | 0/0/1/0/1      | 1/23/1/0/3       | 0/0/0/1/1       | 0/0/0/5/11      | [Bay opening](regional-geography-audit.md#shard-10)               |
| Fortaleza            |           217 | 4/0/0/0/0      | 5/10/0/0/0       | 0/0/0/2/1       | 0/0/0/5/4       | [Coastal channels](regional-geography-audit.md#shard-10)          |
| Manaus               |           217 | 12/13/10/26/4  | 26/45/60/81/28   | 10/0/1/8/14     | 23/4/2/28/62    | [Negro and Solimões](regional-geography-audit.md#shard-10)        |
| PortoAlegre          |           331 | 4/16/11/5/0    | 10/44/34/5/0     | 2/1/0/4/15      | 3/3/1/11/34     | [Guaíba](regional-geography-audit.md#shard-10)                    |
| Recife               |           271 | 14/0/0/0/0     | 28/7/0/0/0       | 0/0/0/2/6       | 0/0/0/5/14      | [Urban channels](regional-geography-audit.md#shard-10)            |
| Belem                |           217 | 5/14/24/18/3   | 20/79/78/53/4    | 7/2/0/12/24     | 11/5/0/53/77    | [Guajará Bay](regional-geography-audit.md#shard-10)               |
| Georgetown           |           217 | 4/9/0/13/0     | 15/52/13/44/0    | 0/0/0/3/9       | 4/2/1/14/29     | [Demerara mouth](regional-geography-audit.md#shard-10)            |
| Paramaribo           |           217 | 1/26/1/14/0    | 4/67/13/38/2     | 1/1/0/4/11      | 2/1/0/14/28     | [Suriname estuary](regional-geography-audit.md#shard-10)          |
| London               |           271 | 10/19/0/6/0    | 33/29/6/6/0      | 1/0/0/2/17      | 2/0/0/9/30      | [Thames tidal transition](regional-geography-audit.md#shard-10)   |
| Manchester           |           331 | 28/14/0/5/0    | 76/25/2/10/0     | 0/0/0/11/10     | 0/0/0/18/33     | [Irwell and ship canal](regional-geography-audit.md#shard-10)     |
| Edinburgh            |           331 | 17/21/0/6/0    | 33/45/0/12/6     | 1/0/0/8/10      | 1/1/0/18/26     | [Forth and Leith](regional-geography-audit.md#shard-11)           |
| Dublin               |           331 | 23/1/0/0/2     | 53/7/19/1/15     | 1/1/0/7/6       | 3/2/0/16/27     | [Liffey](regional-geography-audit.md#shard-11)                    |
| Paris                |           217 | 15/28/16/0/0   | 90/77/52/0/0     | 2/3/2/2/23      | 4/7/3/20/64     | [Seine and Marne](regional-geography-audit.md#shard-11)           |
| Marseille            |           721 | 21/32/2/9/3    | 24/38/6/9/4      | 2/0/0/9/14      | 2/0/0/14/17     | [Huveaune and Berre](regional-geography-audit.md#shard-11)        |
| Lyon                 |          1027 | 69/95/51/0/3   | 70/96/50/0/3     | 6/1/0/18/65     | 8/2/0/16/66     | [Rhône and Saône](regional-geography-audit.md#shard-11)           |
| Madrid               |           331 | 37/12/0/0/5    | 152/33/1/0/12    | 2/0/0/4/7       | 2/0/0/13/43     | [Manzanares](regional-geography-audit.md#shard-11)                |
| Barcelona            |           331 | 19/0/0/0/0     | 49/14/11/0/3     | 0/0/0/3/8       | 2/1/0/13/28     | [Besòs and Llobregat](regional-geography-audit.md#shard-11)       |
| Seville              |           331 | 17/9/9/6/0     | 35/21/21/6/3     | 2/0/0/4/6       | 2/0/0/6/22      | [Guadalquivir and Guadaíra](regional-geography-audit.md#shard-11) |
| Lisbon               |           331 | 11/2/11/8/0    | 35/13/24/8/5     | 1/0/0/3/14      | 1/0/0/8/31      | [Tagus estuary](regional-geography-audit.md#shard-11)             |
| Porto                |           331 | 19/10/11/0/2   | 49/21/40/0/4     | 2/1/0/7/9       | 4/1/0/15/27     | [Douro and Leça](regional-geography-audit.md#shard-11)            |
| Rome                 |           217 | 27/13/0/0/0    | 63/19/0/0/0      | 1/0/0/4/13      | 2/1/0/8/25      | [Tiber and Aniene](regional-geography-audit.md#shard-12)          |
| Milan                |          1027 | 93/108/29/1/15 | 93/108/29/1/15   | 5/2/0/24/56     | 5/2/0/24/56     | [Lambro and Po](regional-geography-audit.md#shard-12)             |
| Naples               |           217 | 12/9/0/0/0     | 47/9/0/0/0       | 0/0/0/2/4       | 0/0/0/6/12      | [Bay and Sarno](regional-geography-audit.md#shard-12)             |
| Palermo              |           217 | 2/0/0/0/0      | 14/0/0/0/0       | 0/0/0/2/0       | 0/0/0/3/8       | [Oreto](regional-geography-audit.md#shard-12)                     |
| Berlin               |           271 | 31/8/18/0/6    | 101/74/50/9/12   | 3/0/0/2/17      | 10/3/0/16/69    | [Spree and lakes](regional-geography-audit.md#shard-12)           |
| Munich               |          1027 | 121/77/31/0/6  | 121/77/31/0/6    | 5/0/0/16/65     | 5/0/0/16/65     | [Isar and Würm](regional-geography-audit.md#shard-12)             |
| Hamburg              |           331 | 10/22/13/9/2   | 21/48/24/12/2    | 3/1/0/11/20     | 4/2/0/14/42     | [Tidal Elbe](regional-geography-audit.md#shard-12)                |
| Frankfurt            |          1027 | 90/66/49/5/0   | 89/66/50/5/0     | 6/5/0/22/66     | 7/6/0/21/67     | [Main and Rhine](regional-geography-audit.md#shard-12)            |
| Cologne              |           631 | 65/31/49/3/0   | 119/50/63/4/0    | 7/1/0/17/44     | 12/3/0/23/70    | [Rhine and Erft](regional-geography-audit.md#shard-12)            |
| Vienna               |           331 | 48/13/24/1/5   | 149/66/34/6/7    | 2/0/0/6/27      | 6/0/0/11/80     | [Danube and Wien](regional-geography-audit.md#shard-12)           |
| Zurich               |           331 | 33/24/10/4/8   | 123/75/22/4/18   | 3/0/0/8/23      | 5/3/0/23/72     | [Limmat and lake](regional-geography-audit.md#shard-13)           |
| Geneva               |           331 | 15/23/18/0/4   | 75/105/48/0/8    | 2/0/0/7/14      | 7/1/0/17/67     | [Rhône and Arve](regional-geography-audit.md#shard-13)            |
| Amsterdam            |           271 | 4/7/27/9/3     | 47/44/43/13/12   | 5/0/0/3/8       | 12/2/0/10/44    | [Freshwater lakes](regional-geography-audit.md#shard-13)          |
| Rotterdam            |           919 | 46/42/33/18/6  | 50/45/36/18/6    | 7/1/0/10/43     | 7/1/0/12/45     | [Nieuwe Maas](regional-geography-audit.md#shard-13)               |
| Brussels             |           331 | 27/21/2/8/1    | 67/60/28/15/6    | 1/0/0/2/18      | 9/1/0/12/57     | [Buried Senne](regional-geography-audit.md#shard-13)              |
| Copenhagen           |           331 | 0/0/0/0/0      | 1/5/0/0/0        | 0/0/0/1/0       | 0/0/0/3/1       | [Øresund](regional-geography-audit.md#shard-13)                   |
| Oslo                 |           331 | 15/22/7/7/18   | 37/77/22/7/50    | 1/0/0/2/24      | 2/0/0/7/61      | [Fjord](regional-geography-audit.md#shard-13)                     |
| Bergen               |           331 | 0/0/0/0/0      | 13/3/0/0/3       | 0/0/0/0/0       | 0/0/0/4/8       | [Osterøy passages](regional-geography-audit.md#shard-13)          |
| Tromso               |           331 | 5/7/1/0/2      | 17/38/1/0/10     | 0/0/0/5/4       | 1/0/0/13/14     | [Narrow sound](regional-geography-audit.md#shard-13)              |
| Stockholm            |           331 | 4/0/0/0/1      | 13/0/6/1/10      | 0/0/0/0/4       | 0/0/0/2/11      | [Mälaren](regional-geography-audit.md#shard-13)                   |
| Gothenburg           |           331 | 0/1/7/2/1      | 2/6/9/2/2        | 0/0/0/1/2       | 0/0/0/5/4       | [Göta mouth](regional-geography-audit.md#shard-14)                |
| Helsinki             |           331 | 12/0/0/0/0     | 33/1/2/0/13      | 0/0/0/5/6       | 0/0/0/9/14      | [Vantaanjoki](regional-geography-audit.md#shard-14)               |
| Reykjavik            |           217 | 1/7/1/8/1      | 15/57/11/23/9    | 3/0/0/5/2       | 6/0/0/29/29     | [Fjord and outlet](regional-geography-audit.md#shard-14)          |
| Warsaw               |           217 | 18/18/14/6/3   | 98/51/26/14/8    | 2/0/0/3/17      | 2/0/0/8/64      | [Vistula and Narew](regional-geography-audit.md#shard-14)         |
| Krakow               |           919 | 113/48/10/0/9  | 121/55/11/0/10   | 2/1/1/18/48     | 4/2/1/16/53     | [Vistula and Raba](regional-geography-audit.md#shard-14)          |
| Prague               |           331 | 44/31/8/0/5    | 195/47/8/0/8     | 1/0/0/5/29      | 2/1/0/26/82     | [Vltava](regional-geography-audit.md#shard-14)                    |
| Budapest             |          1027 | 81/53/30/32/13 | 81/53/30/33/13   | 4/1/1/14/54     | 5/1/1/13/54     | [Danube](regional-geography-audit.md#shard-14)                    |
| Bucharest            |           331 | 56/18/1/10/2   | 119/45/5/37/18   | 2/1/0/8/30      | 8/2/0/13/60     | [Dâmbovița](regional-geography-audit.md#shard-14)                 |
| Sofia                |           331 | 58/0/0/0/2     | 146/20/0/25/2    | 0/0/0/9/11      | 3/1/0/15/46     | [Iskar reservoir](regional-geography-audit.md#shard-14)           |
| Belgrade             |           331 | 22/12/11/43/0  | 74/48/57/61/6    | 5/1/1/8/24      | 9/3/1/13/74     | [Sava and Danube](regional-geography-audit.md#shard-14)           |
| Zagreb               |           331 | 14/61/4/0/1    | 92/115/26/0/2    | 2/3/0/4/32      | 4/4/0/14/82     | [Sava](regional-geography-audit.md#shard-15)                      |
| Athens               |           331 | 0/0/0/0/0      | 1/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Compressed Kifisos](regional-geography-audit.md#shard-15)        |
| Kyiv                 |           217 | 6/4/10/1/5     | 65/24/50/2/11    | 1/1/0/1/14      | 4/2/0/10/54     | [Dnipro reservoirs](regional-geography-audit.md#shard-15)         |
| Minsk                |           217 | 22/3/0/0/4     | 106/55/0/0/5     | 1/1/0/3/12      | 3/2/0/14/55     | [Svislach](regional-geography-audit.md#shard-15)                  |
| Riga                 |           331 | 18/9/7/8/10    | 99/27/12/10/14   | 2/1/0/3/14      | 2/1/0/10/36     | [Daugava mouth](regional-geography-audit.md#shard-15)             |
| Vilnius              |           331 | 37/31/9/0/2    | 105/61/38/0/7    | 8/3/0/9/23      | 12/3/0/20/62    | [Neris and Vilnia](regional-geography-audit.md#shard-15)          |
| Tallinn              |           217 | 7/0/0/0/0      | 45/10/0/0/1      | 0/0/0/4/1       | 1/1/1/9/19      | [Pirita and Jägala](regional-geography-audit.md#shard-15)         |
| Moscow               |           271 | 18/26/6/0/5    | 46/55/45/8/15    | 3/1/0/4/15      | 3/1/0/14/51     | [Moskva](regional-geography-audit.md#shard-15)                    |
| StPetersburg         |           331 | 21/0/1/7/5     | 42/34/27/7/14    | 0/1/0/2/17      | 1/1/0/7/45      | [Neva outflow](regional-geography-audit.md#shard-15)              |
| Murmansk             |           217 | 6/12/0/13/1    | 9/25/2/30/26     | 1/0/0/2/10      | 2/0/0/8/18      | [Kola inlet](regional-geography-audit.md#shard-15)                |
| Istanbul             |           331 | 4/1/0/0/0      | 69/9/0/0/0       | 0/0/0/3/2       | 2/0/0/3/26      | [Bosphorus](regional-geography-audit.md#shard-16)                 |
| Ankara               |           217 | 16/8/0/0/2     | 89/45/0/2/12     | 0/0/0/5/13      | 3/1/0/8/50      | [Ankara Çayı](regional-geography-audit.md#shard-16)               |
| Dubai                |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Tidal creek](regional-geography-audit.md#shard-16)               |
| AbuDhabi             |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coast and lakes](regional-geography-audit.md#shard-16)           |
| Doha                 |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Inland sea](regional-geography-audit.md#shard-16)                |
| Riyadh               |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Managed wadi](regional-geography-audit.md#shard-16)              |
| Jeddah               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coastal lagoons](regional-geography-audit.md#shard-16)           |
| KuwaitCity           |           217 | 0/0/0/12/0     | 7/3/30/28/0      | 0/0/0/0/8       | 2/1/0/9/23      | [Tidal channels](regional-geography-audit.md#shard-16)            |
| Manama               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Island coast](regional-geography-audit.md#shard-16)              |
| Muscat               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Wadis](regional-geography-audit.md#shard-16)                     |
| Baghdad              |           217 | 2/1/37/0/0     | 7/26/85/0/0      | 0/2/0/2/18      | 4/3/0/4/43      | [Tigris and Diyala](regional-geography-audit.md#shard-17)         |
| Tehran               |           331 | 17/0/0/0/0     | 17/0/0/0/0       | 0/0/0/4/5       | 0/0/0/4/5       | [Eastern Jajrud](regional-geography-audit.md#shard-17)            |
| Amman                |           217 | 18/0/0/0/1     | 35/0/0/0/3       | 2/1/0/4/6       | 2/1/0/8/9       | [Jordan and Zarqa](regional-geography-audit.md#shard-17)          |
| Beirut               |           217 | 19/0/0/0/0     | 33/0/0/0/2       | 0/0/0/9/1       | 0/0/0/10/6      | [Damour](regional-geography-audit.md#shard-17)                    |
| Damascus             |           217 | 28/0/0/0/0     | 49/0/0/0/2       | 0/0/0/9/13      | 2/1/0/17/16     | [Barada](regional-geography-audit.md#shard-17)                    |
| TelAviv              |           331 | 19/0/0/0/1     | 40/0/0/0/3       | 0/0/0/5/5       | 2/0/0/12/10     | [Yarkon and Ayalon](regional-geography-audit.md#shard-17)         |
| Jerusalem            |           271 | 21/0/0/0/1     | 30/0/0/0/3       | 0/0/0/4/9       | 0/0/0/5/10      | [Saline Dead Sea](regional-geography-audit.md#shard-17)           |
| Baku                 |           217 | 0/0/0/0/0      | 5/15/5/0/2       | 0/0/0/0/0       | 2/1/0/0/8       | [Caspian coast](regional-geography-audit.md#shard-17)             |
| Tbilisi              |           217 | 46/18/9/0/2    | 126/84/14/0/9    | 3/1/0/5/19      | 5/2/0/23/57     | [Mtkvari and Aragvi](regional-geography-audit.md#shard-17)        |
| Yerevan              |           217 | 20/14/0/0/2    | 109/47/12/0/9    | 3/1/0/3/15      | 8/3/0/17/51     | [Hrazdan and Aras](regional-geography-audit.md#shard-17)          |
| Tashkent             |           217 | 1/14/3/0/3     | 14/24/11/22/7    | 1/0/0/2/3       | 3/0/0/5/20      | [Charvak outlet](regional-geography-audit.md#shard-18)            |
| Almaty               |           217 | 9/4/0/0/1      | 18/26/10/0/4     | 0/0/0/5/4       | 0/0/0/10/13     | [Mountain streams](regional-geography-audit.md#shard-18)          |
| Astana               |           217 | 15/2/0/0/2     | 34/2/0/0/2       | 0/0/0/1/2       | 0/0/0/2/6       | [Ishim](regional-geography-audit.md#shard-18)                     |
| Kabul                |           217 | 23/2/0/0/1     | 38/9/13/0/3      | 0/0/1/4/7       | 0/0/1/7/17      | [Logar junction](regional-geography-audit.md#shard-18)            |
| Cairo                |           331 | 17/5/19/14/0   | 53/13/40/21/2    | 1/0/0/6/17      | 3/1/0/8/34      | [Nile branches](regional-geography-audit.md#shard-18)             |
| Alexandria           |           217 | 10/0/5/0/0     | 18/5/37/0/0      | 0/0/0/1/3       | 1/1/0/3/19      | [Rosetta mouth](regional-geography-audit.md#shard-18)             |
| Casablanca           |           217 | 0/6/0/0/0      | 7/34/0/0/2       | 1/1/0/1/3       | 1/1/0/3/21      | [Oum Er-Rbia](regional-geography-audit.md#shard-18)               |
| Marrakesh            |           217 | 8/0/0/0/0      | 16/23/0/0/2      | 0/0/0/3/0       | 0/0/0/4/14      | [Seasonal Tensift](regional-geography-audit.md#shard-18)          |
| Algiers              |           217 | 0/3/0/0/0      | 1/8/0/0/0        | 0/0/0/1/1       | 0/0/0/2/5       | [Bay](regional-geography-audit.md#shard-18)                       |
| Tunis                |           217 | 9/0/0/0/0      | 9/0/0/0/0        | 0/0/0/2/2       | 0/0/0/2/2       | [Medjerda](regional-geography-audit.md#shard-18)                  |
| Tripoli              |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-19)                    |
| Lagos                |           331 | 11/6/0/0/4     | 28/22/0/0/5      | 1/1/0/3/7       | 1/1/0/4/22      | [Brackish lagoon](regional-geography-audit.md#shard-19)           |
| Abuja                |           217 | 12/25/0/0/0    | 26/94/12/55/6    | 1/0/0/5/19      | 5/0/0/17/68     | [Gurara](regional-geography-audit.md#shard-19)                    |
| Kano                 |           217 | 19/7/0/0/3     | 41/40/0/0/8      | 0/0/0/3/7       | 2/0/0/14/22     | [Tiga reservoir](regional-geography-audit.md#shard-19)            |
| Accra                |           271 | 10/0/0/2/4     | 12/11/3/7/5      | 0/0/0/3/5       | 1/0/0/5/11      | [Odaw and Weija](regional-geography-audit.md#shard-19)            |
| Abidjan              |           217 | 1/7/0/0/1      | 8/29/16/0/3      | 0/0/0/0/2       | 0/1/0/3/21      | [Brackish lagoon](regional-geography-audit.md#shard-19)           |
| Dakar                |           331 | 0/0/0/0/0      | 2/0/0/0/0        | 0/0/0/0/0       | 0/0/0/1/0       | [Atlantic opening](regional-geography-audit.md#shard-19)          |
| Bamako               |           217 | 7/0/0/22/0     | 41/34/13/44/5    | 0/0/0/0/10      | 2/2/0/6/48      | [Niger](regional-geography-audit.md#shard-19)                     |
| Ouagadougou          |           217 | 25/0/0/0/3     | 51/18/0/0/5      | 0/0/0/2/7       | 0/1/0/2/24      | [Massili](regional-geography-audit.md#shard-19)                   |
| Niamey               |           217 | 6/0/12/0/0     | 11/0/34/1/0      | 0/0/0/0/3       | 0/0/0/0/13      | [Niger](regional-geography-audit.md#shard-19)                     |
| Khartoum             |           217 | 2/0/19/5/3     | 3/0/35/20/11     | 0/0/1/1/9       | 1/0/1/0/27      | [White and Blue Nile](regional-geography-audit.md#shard-20)       |
| AddisAbaba           |           217 | 26/3/2/0/2     | 56/34/2/0/2      | 1/1/0/7/9       | 2/1/0/9/25      | [Akaki streams](regional-geography-audit.md#shard-20)             |
| Nairobi              |           217 | 11/7/0/0/0     | 33/20/3/3/6      | 1/0/0/1/5       | 1/0/0/5/26      | [Urban stream](regional-geography-audit.md#shard-20)              |
| Mombasa              |           217 | 6/0/0/0/0      | 9/22/2/0/0       | 0/0/0/1/3       | 1/1/0/2/13      | [Kilindini channel](regional-geography-audit.md#shard-20)         |
| Kampala              |           217 | 9/0/0/6/1      | 9/4/0/10/16      | 0/0/0/3/4       | 0/0/0/4/13      | [Lake Victoria outlet](regional-geography-audit.md#shard-20)      |
| Kigali               |           217 | 10/14/0/0/4    | 45/68/0/0/11     | 1/1/0/3/9       | 2/1/0/7/31      | [Nyabarongo](regional-geography-audit.md#shard-20)                |
| DarEsSalaam          |           217 | 11/0/0/0/0     | 23/10/5/15/0     | 0/0/0/2/1       | 2/1/0/10/12     | [Msimbazi](regional-geography-audit.md#shard-20)                  |
| Kinshasa             |           217 | 12/14/0/18/0   | 41/48/12/38/0    | 4/1/0/5/17      | 4/1/0/10/48     | [Congo and Malebo](regional-geography-audit.md#shard-20)          |
| Luanda               |           217 | 14/5/6/0/2     | 21/5/16/0/4      | 3/3/0/5/9       | 5/3/0/5/15      | [Bengo and Dande](regional-geography-audit.md#shard-20)           |
| Lusaka               |           331 | 14/21/0/2/2    | 15/36/0/21/3     | 1/2/0/6/8       | 1/2/0/8/18      | [Chalimbana and Kafue](regional-geography-audit.md#shard-20)      |
| Harare               |           217 | 16/6/0/0/3     | 43/14/0/0/3      | 0/0/0/2/11      | 0/0/0/9/16      | [Manyame reservoirs](regional-geography-audit.md#shard-21)        |
| Maputo               |           217 | 14/20/0/0/2    | 25/97/0/0/13     | 2/2/0/8/15      | 6/8/0/14/41     | [Matola estuary](regional-geography-audit.md#shard-21)            |
| Gaborone             |           217 | 19/0/0/0/3     | 52/0/0/0/3       | 0/0/0/1/4       | 0/0/0/3/15      | [Notwane dam](regional-geography-audit.md#shard-21)               |
| Windhoek             |           217 | 2/0/0/0/0      | 17/0/0/0/0       | 0/0/0/1/0       | 0/0/0/1/3       | [Ephemeral rivers](regional-geography-audit.md#shard-21)          |
| Johannesburg         |           331 | 6/11/0/0/1     | 14/38/4/0/3      | 0/0/0/4/5       | 1/2/0/6/24      | [Jukskei and Vaal](regional-geography-audit.md#shard-21)          |
| CapeTown             |           217 | 0/0/0/0/0      | 11/22/0/0/1      | 0/0/0/0/0       | 1/0/0/5/12      | [Diep below scale](regional-geography-audit.md#shard-21)          |
| Durban               |           217 | 9/9/0/0/3      | 19/59/0/0/3      | 0/0/0/5/9       | 1/4/0/13/37     | [uMngeni](regional-geography-audit.md#shard-21)                   |
| Antananarivo         |           217 | 12/20/0/0/1    | 44/129/21/0/1    | 1/1/0/2/10      | 7/2/0/29/46     | [Ikopa](regional-geography-audit.md#shard-21)                     |
| PortLouis            |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-21)                    |
| Delhi                |           331 | 10/1/18/3/0    | 29/31/23/21/0    | 0/0/0/0/14      | 3/2/0/3/38      | [Yamuna](regional-geography-audit.md#shard-21)                    |
| Mumbai               |           397 | 12/48/18/9/6   | 20/127/22/14/12  | 4/0/0/23/24     | 7/2/0/43/52     | [Mithi and Thane](regional-geography-audit.md#shard-22)           |
| Bengaluru            |           331 | 42/13/10/0/0   | 78/49/28/0/12    | 2/1/0/5/18      | 2/2/0/10/48     | [Arkavathy](regional-geography-audit.md#shard-22)                 |
| Chennai              |           331 | 25/0/1/0/0     | 44/5/7/0/0       | 0/0/0/5/5       | 1/0/0/8/12      | [Cooum](regional-geography-audit.md#shard-22)                     |
| Kolkata              |           331 | 15/28/27/65/6  | 50/76/118/126/12 | 16/3/0/18/39    | 34/7/0/54/97    | [Hooghly](regional-geography-audit.md#shard-22)                   |
| Hyderabad            |           217 | 5/18/1/0/0     | 5/46/8/7/22      | 1/0/0/5/10      | 3/1/0/14/26     | [Musi](regional-geography-audit.md#shard-22)                      |
| Ahmedabad            |           217 | 0/11/0/0/0     | 9/14/35/1/2      | 0/0/0/3/0       | 1/0/0/5/17      | [Sabarmati](regional-geography-audit.md#shard-22)                 |
| Pune                 |           217 | 3/64/7/2/3     | 26/180/28/24/21  | 5/0/0/15/19     | 16/2/1/46/74    | [Mula and Mutha](regional-geography-audit.md#shard-22)            |
| Jaipur               |           217 | 0/0/0/0/0      | 27/17/12/2/2     | 0/0/0/0/0       | 4/0/0/3/17      | [Seasonal lake](regional-geography-audit.md#shard-22)             |
| Lucknow              |           217 | 8/19/0/15/0    | 30/73/75/74/0    | 2/1/0/4/17      | 14/8/0/13/89    | [Sai and Gomti](regional-geography-audit.md#shard-22)             |
| Karachi              |           271 | 18/0/0/0/0     | 27/0/30/16/0     | 0/0/0/5/4       | 3/2/0/14/19     | [Seasonal Lyari](regional-geography-audit.md#shard-22)            |
| Lahore               |           217 | 11/10/13/0/0   | 26/58/63/28/7    | 0/0/0/4/11      | 4/2/0/13/40     | [Ravi and drain](regional-geography-audit.md#shard-23)            |
| Islamabad            |           217 | 12/24/7/4/6    | 34/114/53/20/16  | 1/0/0/8/16      | 7/1/0/23/62     | [Soan](regional-geography-audit.md#shard-23)                      |
| Dhaka                |           217 | 25/33/23/24/1  | 70/145/111/81/10 | 8/1/0/20/19     | 35/8/0/56/96    | [Meghna](regional-geography-audit.md#shard-23)                    |
| Chittagong           |           217 | 6/23/12/5/5    | 28/89/29/38/5    | 3/0/1/6/16      | 9/2/2/30/50     | [Karnaphuli](regional-geography-audit.md#shard-23)                |
| Colombo              |           217 | 2/11/0/0/0     | 18/14/4/0/5      | 0/0/0/5/1       | 0/0/0/9/10      | [Kalu](regional-geography-audit.md#shard-23)                      |
| Kathmandu            |           217 | 10/27/0/0/0    | 29/131/6/26/0    | 0/0/0/10/7      | 12/2/1/30/48    | [Bagmati](regional-geography-audit.md#shard-23)                   |
| Male                 |          1027 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-23)                    |
| Tokyo                |           331 | 10/51/12/0/2   | 21/104/13/2/2    | 5/0/1/8/15      | 9/1/1/24/34     | [Arakawa and Tama](regional-geography-audit.md#shard-23)          |
| Osaka                |           331 | 4/45/4/5/0     | 15/108/14/8/0    | 3/0/0/19/16     | 8/1/0/39/42     | [Yodo](regional-geography-audit.md#shard-23)                      |
| Sapporo              |           217 | 13/14/9/3/1    | 21/68/9/3/1      | 5/0/0/7/15      | 9/0/0/17/31     | [Toyohira](regional-geography-audit.md#shard-23)                  |
| Fukuoka              |           331 | 9/16/0/0/0     | 11/38/0/0/0      | 2/2/0/10/7      | 2/2/0/19/12     | [Hakata tributaries](regional-geography-audit.md#shard-24)        |
| Nagoya               |           331 | 14/38/10/1/1   | 27/132/18/8/1    | 6/2/1/11/30     | 20/8/1/41/71    | [Kiso](regional-geography-audit.md#shard-24)                      |
| Seoul                |           331 | 10/42/25/24/11 | 16/91/50/26/24   | 5/0/1/17/34     | 11/2/1/39/60    | [Han and feeders](regional-geography-audit.md#shard-24)           |
| Busan                |           331 | 5/13/12/8/1    | 9/44/16/8/8      | 6/3/0/9/16      | 8/4/0/19/30     | [Nakdong](regional-geography-audit.md#shard-24)                   |
| Beijing              |           331 | 34/15/0/0/1    | 57/38/5/0/7      | 2/0/0/4/9       | 2/1/0/8/23      | [Wenyu](regional-geography-audit.md#shard-24)                     |
| Shanghai             |           331 | 12/3/0/22/0    | 18/16/7/45/0     | 0/0/0/7/12      | 0/0/0/13/30     | [Huangpu](regional-geography-audit.md#shard-24)                   |
| Guangzhou            |           331 | 6/48/38/66/1   | 23/114/70/90/6   | 11/1/0/26/46    | 16/4/0/45/92    | [Pearl arms](regional-geography-audit.md#shard-24)                |
| Shenzhen             |           331 | 8/16/19/27/0   | 19/59/39/85/3    | 6/1/0/16/16     | 13/1/1/31/65    | [Urban reaches](regional-geography-audit.md#shard-24)             |
| Chengdu              |           331 | 6/79/26/5/0    | 23/185/91/12/3   | 8/1/0/13/37     | 15/2/2/42/98    | [Min diversion](regional-geography-audit.md#shard-24)             |
| Chongqing            |           217 | 2/32/12/14/13  | 21/140/71/36/20  | 6/2/0/11/23     | 18/9/0/39/97    | [Yangtze and Jialing](regional-geography-audit.md#shard-24)       |
| Wuhan                |           331 | 7/49/36/20/13  | 19/112/71/37/28  | 4/1/0/13/34     | 8/5/0/38/74     | [Yangtze and lakes](regional-geography-audit.md#shard-25)         |
| Xian                 |           271 | 9/26/13/0/0    | 32/51/27/0/18    | 2/0/0/4/12      | 5/0/0/11/31     | [Wei](regional-geography-audit.md#shard-25)                       |
| Harbin               |           217 | 6/8/17/13/0    | 20/40/37/48/0    | 2/0/0/1/15      | 6/0/0/8/47      | [Songhua](regional-geography-audit.md#shard-25)                   |
| Urumqi               |           217 | 13/0/0/0/0     | 16/5/7/0/1       | 0/0/0/1/6       | 1/0/0/6/12      | [Valley stream](regional-geography-audit.md#shard-25)             |
| Lhasa                |           217 | 3/11/21/0/0    | 13/30/33/4/0     | 2/0/0/4/4       | 3/0/0/12/11     | [Kyi Chu](regional-geography-audit.md#shard-25)                   |
| HongKong             |           217 | 5/0/0/1/0      | 24/55/42/50/2    | 0/0/0/7/1       | 11/2/0/20/44    | [Victoria Harbour](regional-geography-audit.md#shard-25)          |
| Taipei               |           331 | 10/13/11/0/0   | 11/40/14/0/0     | 3/0/0/9/9       | 4/0/0/18/19     | [Tamsui](regional-geography-audit.md#shard-25)                    |
| Ulaanbaatar          |           217 | 12/0/0/0/0     | 26/7/0/0/0       | 0/0/0/2/2       | 0/0/0/2/9       | [Tuul](regional-geography-audit.md#shard-25)                      |
| Vladivostok          |           217 | 0/9/2/0/0      | 2/52/10/0/0      | 0/0/0/5/3       | 3/2/0/12/14     | [Golden Horn](regional-geography-audit.md#shard-25)               |
| Novosibirsk          |           217 | 2/16/0/15/2    | 7/41/4/33/4      | 2/0/0/2/13      | 4/0/0/8/24      | [Ob reservoir](regional-geography-audit.md#shard-25)              |
| Yakutsk              |           217 | 4/0/0/14/0     | 11/14/0/45/0     | 0/0/0/0/0       | 3/0/0/1/18      | [Lena](regional-geography-audit.md#shard-26)                      |
| Bangkok              |           331 | 8/39/20/0/0    | 12/89/30/0/0     | 4/1/0/4/17      | 6/2/0/10/35     | [Chao Phraya](regional-geography-audit.md#shard-26)               |
| ChiangMai            |           217 | 7/15/5/0/0     | 27/86/30/8/7     | 2/0/0/3/7       | 5/2/0/15/46     | [Ping](regional-geography-audit.md#shard-26)                      |
| HoChiMinhCity        |           331 | 7/29/19/51/3   | 15/66/30/105/5   | 10/2/0/7/25     | 16/3/0/18/59    | [Tidal Saigon](regional-geography-audit.md#shard-26)              |
| Hanoi                |           331 | 28/43/55/38/5  | 38/136/91/53/6   | 15/3/0/17/48    | 21/6/0/37/99    | [Red River](regional-geography-audit.md#shard-26)                 |
| PhnomPenh            |           217 | 5/8/3/35/3     | 18/56/14/77/7    | 4/1/0/4/13      | 6/2/0/19/45     | [Mekong](regional-geography-audit.md#shard-26)                    |
| Vientiane            |           217 | 1/1/15/25/2    | 17/44/20/70/4    | 0/2/0/5/13      | 5/5/0/15/47     | [Mekong](regional-geography-audit.md#shard-26)                    |
| Yangon               |           217 | 5/23/26/27/0   | 36/96/103/103/0  | 8/1/0/10/25     | 27/6/0/45/95    | [Tidal port](regional-geography-audit.md#shard-26)                |
| KualaLumpur          |           331 | 9/5/5/4/0      | 18/39/40/7/0     | 1/1/0/5/8       | 6/3/0/14/42     | [Klang and Gombak](regional-geography-audit.md#shard-26)          |
| Singapore            |           271 | 6/0/0/0/0      | 10/15/21/29/0    | 0/0/0/2/2       | 0/0/0/18/28     | [Marine strait](regional-geography-audit.md#shard-26)             |
| Jakarta              |           331 | 11/12/0/0/0    | 12/33/0/0/0      | 0/0/0/6/0       | 1/1/0/15/5      | [Gated Ciliwung](regional-geography-audit.md#shard-27)            |
| Surabaya             |           331 | 7/26/0/0/1     | 13/54/3/0/2      | 0/1/0/1/13      | 0/1/0/8/27      | [Kalimas](regional-geography-audit.md#shard-27)                   |
| Denpasar             |           271 | 3/0/0/0/0      | 3/0/0/0/0        | 0/0/0/1/1       | 0/0/0/1/1       | [Tukad Badung](regional-geography-audit.md#shard-27)              |
| Medan                |           217 | 10/25/0/0/0    | 21/86/5/0/0      | 3/0/0/7/10      | 5/1/0/22/26     | [Deli](regional-geography-audit.md#shard-27)                      |
| Manila               |           331 | 10/24/2/0/1    | 13/74/9/3/2      | 3/0/0/11/11     | 11/1/0/28/32    | [Pasig](regional-geography-audit.md#shard-27)                     |
| Cebu                 |           217 | 2/0/0/0/0      | 3/32/0/0/0       | 0/0/0/4/0       | 0/1/0/14/8      | [Butuanon](regional-geography-audit.md#shard-27)                  |
| Davao                |           217 | 3/34/0/0/0     | 13/89/11/0/7     | 0/0/0/6/10      | 2/0/0/29/36     | [Talomo and Davao](regional-geography-audit.md#shard-27)          |
| BandarSeriBegawan    |           271 | 9/27/3/0/0     | 16/80/27/1/0     | 1/0/1/9/9       | 2/2/1/26/43     | [Tidal Brunei](regional-geography-audit.md#shard-27)              |
| Sydney               |           331 | 2/12/11/2/3    | 7/33/21/3/5      | 3/0/0/5/8       | 4/1/0/13/22     | [Parramatta passage](regional-geography-audit.md#shard-27)        |
| Melbourne            |           331 | 18/0/0/0/0     | 18/0/0/0/0       | 0/0/0/2/8       | 0/0/0/2/8       | [Yarra](regional-geography-audit.md#shard-27)                     |
| Brisbane             |           331 | 20/3/8/0/2     | 20/8/11/0/2      | 1/0/0/12/11     | 1/0/0/16/14     | [Brisbane and Wivenhoe](regional-geography-audit.md#shard-28)     |
| Perth                |           331 | 29/0/1/1/0     | 38/0/1/1/0       | 0/0/0/4/11      | 0/0/0/4/13      | [Swan estuary](regional-geography-audit.md#shard-28)              |
| Adelaide             |           217 | 10/0/5/3/1     | 11/0/32/3/1      | 0/0/0/3/6       | 1/2/0/5/19      | [Torrens](regional-geography-audit.md#shard-28)                   |
| Hobart               |           217 | 3/16/0/0/0     | 26/17/7/1/4      | 0/0/0/2/9       | 0/0/0/7/19      | [Derwent passage](regional-geography-audit.md#shard-28)           |
| Darwin               |           217 | 0/5/12/0/1     | 5/27/15/6/1      | 3/0/0/2/11      | 4/1/0/9/20      | [Middle Arm](regional-geography-audit.md#shard-28)                |
| Canberra             |           217 | 7/10/0/0/4     | 28/58/3/2/7      | 2/2/0/5/5       | 2/2/0/14/40     | [Lake and Murrumbidgee](regional-geography-audit.md#shard-28)     |
| AliceSprings         |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Dry Todd](regional-geography-audit.md#shard-28)                  |
| Auckland             |           217 | 1/0/11/5/0     | 32/9/20/10/5     | 0/1/0/4/5       | 2/1/0/11/15     | [Harbors](regional-geography-audit.md#shard-28)                   |
| Wellington           |           331 | 6/18/3/0/2     | 41/44/10/0/2     | 1/1/0/6/5       | 1/1/0/13/24     | [Inner harbor](regional-geography-audit.md#shard-28)              |
| Christchurch         |           217 | 8/0/14/0/0     | 70/26/26/0/4     | 0/0/0/0/8       | 0/0/0/21/34     | [Waimakariri](regional-geography-audit.md#shard-28)               |
| Queenstown           |           217 | 31/2/4/0/6     | 82/46/36/6/13    | 0/0/0/7/12      | 1/0/0/25/40     | [Wakatipu outlet](regional-geography-audit.md#shard-29)           |
| Suva                 |           271 | 2/21/2/2/0     | 3/30/2/2/0       | 3/0/0/9/6       | 3/0/0/10/8      | [Rewa](regional-geography-audit.md#shard-29)                      |
| PortMoresby          |           217 | 8/19/0/0/1     | 16/62/0/0/1      | 2/0/0/3/9       | 3/1/0/11/29     | [Laloki reservoir](regional-geography-audit.md#shard-29)          |
| Noumea               |           217 | 2/0/0/0/0      | 2/0/0/0/0        | 0/0/0/1/0       | 0/0/0/1/0       | [Dumbéa](regional-geography-audit.md#shard-29)                    |
| Papeete              |          1027 | 1/0/0/0/0      | 3/0/0/0/0        | 0/0/0/2/0       | 0/0/0/3/0       | [Papenoo](regional-geography-audit.md#shard-29)                   |
| Honiara              |           169 | 4/0/0/0/0      | 4/0/0/0/0        | 0/0/0/1/0       | 0/0/0/1/0       | [Lungga](regional-geography-audit.md#shard-29)                    |
