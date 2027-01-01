# River scale by location

Three reviewers covered shards 01–10, 11–20 and 21–29 respectively. Each checked current Data Center openings (2025, 5M customer accounts, seed 931), the 18-ring physical map, GRWL and the linked local evidence from the [earlier audit](regional-geography-audit.md). The last column identifies a review focus, including features below map resolution. Follow the shard link and matching location ID for local sources and historical gaps. These are data and map checks, not a field survey or a screenshot of every location.

Each profile counts internal river faces once in the order **minimum / small / medium / broad / lake join**. Minimum includes missing measurements. Broad includes single gaps flanked entirely by broad crossings. Lake joins retain the basin opening. See [source classes and limitations](regional-maps.md#river-widths). All-zero rows retain the existing geography without adding rivers. Opening counts reflect the placed fleet and land allocation. The expanded column samples the underlying atlas before those adjustments.

The follow-up review covered all locations again in three alphabetical groups (95, 95 and 96). The course columns count **added links / omitted shortcuts / separate double bends / single sources / rounded tight bends**. Links and shortcuts count each internal crossing once. A zero course profile means the existing course needed no change under these rules. All counts describe the presentation layer, with width counts taken after route corrections.

A 10 km tile may contain several bends, a confluence or distinct channels. Full-resolution GRWL traces support restoring a crossing between existing river cells. A short three-cell cycle is drawn as one continuous route instead of a tiny triangular island. This can simplify actual braids. Three opening loops remain in San Francisco and San Antonio where every side touches a protected channel or hydro site. No dry tile becomes water, so unresolved gaps remain where a tributary crosses a reserved or dry cell. For example the small isolated reach south of Pittsburgh crosses a hydro parcel. Its projected continuation leaves the mapped river corridor. The renderer leaves those plots alone. See the [course rules](regional-maps.md#river-widths).

| Location             | Opening tiles | Opening        | Ring 18          | Opening courses | Ring 18 courses | Evidence and review focus                                         |
| -------------------- | ------------: | -------------- | ---------------- | --------------- | --------------- | ----------------------------------------------------------------- |
| PIT                  |          1027 | 104/72/48/17/8 | 104/72/50/17/8   | 6/1/2/26/78     | 8/1/2/23/79     | [Ohio and its two feeders](regional-geography-audit.md#shard-01)  |
| SF                   |          1027 | 58/25/1/5/6    | 57/26/1/5/6      | 0/0/0/7/11      | 1/2/0/5/14      | [Bay and delta](regional-geography-audit.md#shard-01)             |
| LA                   |           331 | 10/0/0/0/0     | 14/0/0/0/0       | 0/0/0/6/0       | 0/0/0/8/0       | [Concrete urban channels](regional-geography-audit.md#shard-01)   |
| CAMountains          |          1027 | 175/30/2/0/19  | 175/30/2/0/21    | 3/2/0/22/77     | 3/2/0/20/79     | [Tahoe outlet](regional-geography-audit.md#shard-01)              |
| HNL                  |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Pearl Harbor passage](regional-geography-audit.md#shard-01)      |
| SJU                  |           217 | 0/4/0/0/0      | 0/4/0/0/0        | 0/0/0/2/0       | 0/0/0/2/0       | [Loíza mouth](regional-geography-audit.md#shard-01)               |
| NewYork              |           397 | 15/15/11/8/2   | 43/54/23/17/3    | 0/0/0/4/19      | 1/0/0/17/43     | [Hudson and harbor](regional-geography-audit.md#shard-01)         |
| Chicago              |           817 | 46/55/30/0/5   | 60/78/34/0/9     | 4/1/0/12/33     | 5/1/0/12/48     | [Lake Michigan and canal](regional-geography-audit.md#shard-01)   |
| Houston              |           331 | 12/31/0/0/0    | 46/85/1/0/6      | 0/0/0/1/25      | 1/0/0/6/51      | [Ship channel and bay](regional-geography-audit.md#shard-01)      |
| Phoenix              |           331 | 25/22/4/0/1    | 47/35/4/0/4      | 2/0/0/3/17      | 3/0/0/5/29      | [Regulated Salt and Verde](regional-geography-audit.md#shard-01)  |
| Philadelphia         |           631 | 30/25/13/26/0  | 39/33/22/35/0    | 3/1/0/10/42     | 3/1/0/12/58     | [Delaware estuary](regional-geography-audit.md#shard-02)          |
| SanAntonio           |           919 | 181/16/3/0/15  | 195/17/3/0/16    | 1/2/1/13/61     | 1/4/1/14/68     | [Small urban channels](regional-geography-audit.md#shard-02)      |
| SanDiego             |           331 | 20/0/0/0/0     | 29/0/0/0/0       | 0/0/0/1/6       | 0/0/0/5/6       | [Seasonal outlets](regional-geography-audit.md#shard-02)          |
| Dallas               |           547 | 37/39/5/0/21   | 64/63/30/1/35    | 1/1/0/11/29     | 2/1/1/17/55     | [Reservoir interfaces](regional-geography-audit.md#shard-02)      |
| Austin               |           331 | 29/16/4/0/9    | 140/49/9/0/17    | 0/1/0/4/18      | 0/2/0/17/64     | [Colorado reservoirs](regional-geography-audit.md#shard-02)       |
| Manassas             |           331 | 33/18/25/0/0   | 109/42/38/11/0   | 2/2/0/13/22     | 3/3/0/28/61     | [Bull Run stream](regional-geography-audit.md#shard-02)           |
| Jacksonville         |           217 | 17/7/1/12/0    | 91/44/1/20/5     | 0/1/0/7/8       | 0/1/0/17/42     | [St Johns estuary](regional-geography-audit.md#shard-02)          |
| Columbus             |          1027 | 114/52/18/29/6 | 114/52/18/29/6   | 2/2/0/27/63     | 2/2/0/26/64     | [Urban tributaries](regional-geography-audit.md#shard-02)         |
| Indianapolis         |           919 | 103/103/0/7/3  | 112/116/0/11/3   | 3/2/0/11/70     | 3/2/0/15/77     | [White River feeders](regional-geography-audit.md#shard-02)       |
| Charlotte            |          1027 | 114/65/18/0/21 | 114/65/18/0/22   | 1/0/0/24/56     | 1/0/0/23/57     | [Reservoirs](regional-geography-audit.md#shard-02)                |
| Seattle              |           919 | 72/57/0/5/6    | 76/58/3/13/8     | 3/1/0/21/43     | 4/1/0/22/44     | [Puget Sound](regional-geography-audit.md#shard-03)               |
| Denver               |           331 | 19/10/0/0/2    | 78/28/0/0/5      | 1/0/0/0/10      | 1/0/0/5/33      | [Mountain feeders](regional-geography-audit.md#shard-03)          |
| BurlingtonVT         |           217 | 35/7/3/0/8     | 106/87/32/14/46  | 0/0/0/7/21      | 3/1/0/29/95     | [Lake Champlain](regional-geography-audit.md#shard-03)            |
| RutlandVT            |           217 | 31/16/10/0/3   | 110/61/30/12/22  | 2/0/0/6/17      | 4/0/0/24/66     | [Otter Creek](regional-geography-audit.md#shard-03)               |
| WhiteRiverJunctionVT |           217 | 26/19/6/0/5    | 103/90/33/6/23   | 1/0/0/5/17      | 4/2/0/29/76     | [White River junction](regional-geography-audit.md#shard-03)      |
| Boston               |          1027 | 30/21/33/4/7   | 30/21/33/4/7     | 1/1/0/11/33     | 1/1/0/11/33     | [Charles estuary](regional-geography-audit.md#shard-03)           |
| Detroit              |           331 | 4/9/3/5/4      | 45/34/13/5/6     | 0/0/0/8/3       | 0/0/0/17/22     | [Detroit River](regional-geography-audit.md#shard-03)             |
| Nashville            |           919 | 61/51/21/4/30  | 69/57/23/11/34   | 2/5/1/17/54     | 3/6/1/18/65     | [Cumberland bends](regional-geography-audit.md#shard-03)          |
| Portland             |           919 | 107/21/12/32/6 | 118/24/13/34/6   | 2/1/0/20/49     | 6/3/0/20/56     | [Columbia and Willamette](regional-geography-audit.md#shard-03)   |
| LasVegas             |           331 | 6/0/2/2/11     | 20/11/9/2/18     | 1/0/0/1/5       | 1/0/0/2/22      | [Reservoir and washes](regional-geography-audit.md#shard-03)      |
| Memphis              |           331 | 51/7/0/22/4    | 189/57/28/48/10  | 1/0/0/9/20      | 4/5/0/30/110    | [Mississippi continuity](regional-geography-audit.md#shard-04)    |
| Baltimore            |           331 | 16/2/10/11/0   | 58/52/26/27/0    | 0/0/0/4/16      | 6/2/0/17/51     | [Harbor passages](regional-geography-audit.md#shard-04)           |
| Milwaukee            |           331 | 25/18/0/0/11   | 44/55/28/0/26    | 0/1/0/11/20     | 3/2/0/18/55     | [Lake Michigan](regional-geography-audit.md#shard-04)             |
| Albuquerque          |           331 | 26/19/0/0/0    | 56/37/0/0/3      | 0/0/0/4/10      | 0/0/0/6/25      | [Rio Grande](regional-geography-audit.md#shard-04)                |
| Tucson               |           331 | 0/0/0/0/0      | 68/9/6/0/2       | 0/0/0/2/3       | 2/0/0/7/32      | [Intermittent washes](regional-geography-audit.md#shard-04)       |
| Fresno               |          1027 | 180/3/0/0/15   | 180/3/0/0/15     | 0/0/0/12/58     | 0/0/0/12/58     | [Sierra reservoirs](regional-geography-audit.md#shard-04)         |
| Sacramento           |          1027 | 157/47/0/8/17  | 158/46/0/8/19    | 0/2/0/26/74     | 1/3/0/23/77     | [Delta and tributaries](regional-geography-audit.md#shard-04)     |
| KansasCity           |           331 | 34/0/34/0/0    | 126/40/53/3/10   | 0/0/0/4/17      | 4/1/0/11/62     | [Missouri–Kansas junction](regional-geography-audit.md#shard-04)  |
| Atlanta              |          1027 | 100/93/9/6/32  | 100/94/9/7/32    | 2/1/0/25/82     | 4/1/0/23/82     | [Chattahoochee reservoirs](regional-geography-audit.md#shard-04)  |
| Miami                |           331 | 0/0/0/0/0      | 4/5/0/0/3        | 0/0/0/0/0       | 0/0/0/1/4       | [Coastal waters](regional-geography-audit.md#shard-04)            |
| Minneapolis          |           721 | 67/41/31/10/9  | 91/49/35/13/10   | 0/0/0/10/41     | 2/1/0/13/52     | [Upper Mississippi lakes](regional-geography-audit.md#shard-05)   |
| NewOrleans           |           331 | 23/11/0/23/15  | 56/38/15/41/27   | 1/3/0/2/20      | 4/3/0/11/56     | [Mississippi delta](regional-geography-audit.md#shard-05)         |
| SaltLakeCity         |           331 | 10/0/0/0/2     | 69/0/0/0/8       | 0/0/0/2/1       | 0/0/0/4/24      | [Great Salt Lake](regional-geography-audit.md#shard-05)           |
| Anchorage            |           331 | 8/9/8/10/4     | 23/71/20/14/8    | 3/1/0/8/12      | 6/3/0/27/43     | [Inlet and creeks](regional-geography-audit.md#shard-05)          |
| Fairbanks            |           217 | 40/0/12/5/0    | 125/49/55/33/0   | 0/0/0/1/13      | 11/2/0/12/81    | [Tanana and Chena](regional-geography-audit.md#shard-05)          |
| StLouis              |           331 | 14/16/3/40/2   | 93/35/12/68/5    | 6/3/0/10/17     | 7/3/0/19/57     | [Mississippi confluence](regional-geography-audit.md#shard-05)    |
| Cleveland            |           331 | 25/0/0/0/1     | 81/49/9/18/7     | 0/0/0/4/11      | 5/2/0/16/59     | [Lake Erie](regional-geography-audit.md#shard-05)                 |
| Buffalo              |           631 | 67/23/4/1/7    | 104/32/14/3/12   | 0/0/0/14/39     | 3/0/0/19/60     | [Niagara and Erie](regional-geography-audit.md#shard-05)          |
| Toronto              |           331 | 23/13/0/2/7    | 89/26/8/2/23     | 0/0/0/11/12     | 0/1/0/23/39     | [Lake Ontario](regional-geography-audit.md#shard-05)              |
| Montreal             |           331 | 21/14/17/18/25 | 103/54/36/32/45  | 4/0/0/11/26     | 10/1/0/29/65    | [St Lawrence](regional-geography-audit.md#shard-05)               |
| Vancouver            |           331 | 7/10/11/6/2    | 43/51/27/6/10    | 0/0/0/5/7       | 3/0/0/19/27     | [Fraser delta](regional-geography-audit.md#shard-06)              |
| Calgary              |           217 | 26/7/10/0/3    | 133/58/59/0/9    | 0/0/0/8/15      | 1/2/0/20/73     | [Bow and tributaries](regional-geography-audit.md#shard-06)       |
| Winnipeg             |           217 | 1/18/5/0/2     | 65/41/5/5/22     | 1/0/0/1/3       | 1/0/0/8/33      | [Red and Assiniboine](regional-geography-audit.md#shard-06)       |
| Halifax              |           217 | 6/0/0/0/2      | 34/0/0/3/4       | 0/0/0/1/0       | 0/0/0/10/2      | [Harbor mouth](regional-geography-audit.md#shard-06)              |
| Yellowknife          |           217 | 11/0/0/0/18    | 59/11/0/7/55     | 0/0/0/1/9       | 3/2/0/7/44      | [Lake shoreline](regional-geography-audit.md#shard-06)            |
| Iqaluit              |           217 | 3/34/0/0/4     | 7/99/8/5/14      | 0/0/0/7/13      | 1/1/0/24/38     | [Marine inlet](regional-geography-audit.md#shard-06)              |
| MexicoCity           |           331 | 19/0/0/0/2     | 102/20/0/0/4     | 0/0/0/3/3       | 1/1/0/12/28     | [Basin lakes](regional-geography-audit.md#shard-06)               |
| Guadalajara          |           217 | 18/13/0/0/3    | 122/41/0/0/6     | 1/0/0/0/6       | 1/0/0/9/44      | [Lake and outlet](regional-geography-audit.md#shard-06)           |
| Monterrey            |           271 | 30/0/0/0/0     | 126/7/0/0/7      | 0/0/0/2/10      | 1/0/0/10/51     | [Seasonal urban reach](regional-geography-audit.md#shard-06)      |
| Tijuana              |           331 | 23/0/0/0/0     | 29/0/0/0/0       | 0/0/0/1/7       | 0/0/0/3/8       | [Border channel](regional-geography-audit.md#shard-06)            |
| Cancun               |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coastal lagoons](regional-geography-audit.md#shard-07)           |
| Havana               |           217 | 3/0/0/0/0      | 3/0/0/0/0        | 0/0/0/2/1       | 0/0/0/2/1       | [Urban channels](regional-geography-audit.md#shard-07)            |
| SantoDomingo         |           217 | 15/1/0/0/0     | 24/8/0/0/0       | 0/0/0/8/5       | 0/0/0/9/7       | [Ozama](regional-geography-audit.md#shard-07)                     |
| PortAuPrince         |           217 | 6/0/0/0/0      | 9/5/0/0/0        | 0/0/0/1/3       | 0/1/0/2/7       | [Bay and drainage](regional-geography-audit.md#shard-07)          |
| Kingston             |           217 | 8/0/0/0/0      | 8/0/0/0/0        | 0/1/0/0/2       | 0/1/0/0/2       | [Harbor and gullies](regional-geography-audit.md#shard-07)        |
| Nassau               |           469 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-07)                    |
| Bridgetown           |          1027 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-07)                    |
| GuatemalaCity        |           217 | 22/9/0/0/3     | 102/67/0/0/4     | 0/0/0/9/12      | 3/1/0/26/62     | [Highland streams](regional-geography-audit.md#shard-07)          |
| SanSalvador          |           217 | 17/0/7/0/6     | 74/10/9/0/8      | 0/0/0/2/5       | 1/0/0/10/29     | [Urban feeders](regional-geography-audit.md#shard-07)             |
| Tegucigalpa          |           217 | 25/12/0/0/0    | 107/64/1/2/7     | 0/0/0/8/7       | 2/0/0/22/42     | [Mountain channels](regional-geography-audit.md#shard-07)         |
| Managua              |           217 | 7/0/0/0/3      | 56/21/0/0/3      | 0/0/0/1/1       | 0/0/0/7/29      | [Lake basin](regional-geography-audit.md#shard-08)                |
| SanJoseCR            |           217 | 20/10/0/0/0    | 42/42/13/3/1     | 0/0/0/7/9       | 5/2/0/14/33     | [Urban streams](regional-geography-audit.md#shard-08)             |
| PanamaCity           |           217 | 7/0/0/0/3      | 15/1/0/0/4       | 0/0/0/5/4       | 0/0/0/7/5       | [Canal lakes](regional-geography-audit.md#shard-08)               |
| Bogota               |           217 | 21/11/2/0/0    | 57/95/45/7/0     | 0/0/0/7/12      | 3/2/0/37/60     | [Highland river](regional-geography-audit.md#shard-08)            |
| Medellin             |           217 | 19/14/0/0/0    | 43/125/39/15/0   | 0/0/0/4/13      | 10/2/0/41/57    | [Valley channel](regional-geography-audit.md#shard-08)            |
| Caracas              |           217 | 9/0/0/0/1      | 27/1/0/0/3       | 0/0/0/3/0       | 0/0/0/4/7       | [Urban channels](regional-geography-audit.md#shard-08)            |
| Quito                |           217 | 10/8/0/0/0     | 51/125/28/15/0   | 0/0/0/6/3       | 9/2/0/44/66     | [Highland drainage](regional-geography-audit.md#shard-08)         |
| Guayaquil            |           217 | 4/29/12/6/0    | 9/89/12/6/1      | 4/1/0/11/19     | 9/4/0/23/39     | [Tidal Guayas](regional-geography-audit.md#shard-08)              |
| Lima                 |           217 | 4/5/0/0/0      | 4/14/0/0/0       | 0/0/0/2/4       | 0/0/0/3/5       | [Rímac](regional-geography-audit.md#shard-08)                     |
| LaPaz                |           217 | 10/9/0/0/0     | 28/89/42/0/4     | 0/0/0/6/5       | 5/1/0/27/44     | [Mountain drainage](regional-geography-audit.md#shard-08)         |
| Santiago             |           271 | 3/38/3/0/0     | 25/95/15/0/5     | 2/0/0/9/11      | 5/0/0/22/33     | [Mapocho and Maipo](regional-geography-audit.md#shard-09)         |
| BuenosAires          |           331 | 11/1/4/17/0    | 27/42/13/32/0    | 1/0/0/7/9       | 8/2/0/16/30     | [Río de la Plata](regional-geography-audit.md#shard-09)           |
| Cordoba              |           217 | 24/0/0/0/3     | 50/0/0/0/3       | 0/0/0/5/1       | 0/0/0/7/14      | [Urban reach](regional-geography-audit.md#shard-09)               |
| Mendoza              |           217 | 0/14/0/0/2     | 54/33/0/0/4      | 0/0/0/3/6       | 1/0/0/12/21     | [Irrigation and reservoirs](regional-geography-audit.md#shard-09) |
| Ushuaia              |           217 | 0/0/0/0/0      | 1/10/0/0/0       | 0/0/0/0/0       | 1/1/0/1/4       | [Coastal opening](regional-geography-audit.md#shard-09)           |
| Montevideo           |           271 | 1/4/7/0/0      | 3/5/7/0/0        | 0/0/0/4/3       | 0/0/0/8/3       | [Estuary](regional-geography-audit.md#shard-09)                   |
| Asuncion             |           217 | 13/4/0/18/0    | 38/50/0/39/0     | 0/0/0/8/10      | 4/1/0/18/37     | [Paraguay River](regional-geography-audit.md#shard-09)            |
| SaoPaulo             |           331 | 14/16/0/1/4    | 24/68/8/2/9      | 1/0/0/4/12      | 4/2/0/13/33     | [Reservoirs](regional-geography-audit.md#shard-09)                |
| RioDeJaneiro         |           331 | 1/11/0/0/0     | 16/23/15/0/2     | 0/0/0/2/1       | 0/1/0/4/19      | [Bay opening](regional-geography-audit.md#shard-09)               |
| Brasilia             |           217 | 3/2/0/0/1      | 29/55/0/0/2      | 0/0/0/1/4       | 0/0/0/11/33     | [Lake opening](regional-geography-audit.md#shard-09)              |
| Salvador             |           217 | 0/0/1/0/1      | 1/23/1/0/3       | 0/0/0/1/1       | 0/0/0/5/11      | [Bay opening](regional-geography-audit.md#shard-10)               |
| Fortaleza            |           217 | 4/0/0/0/0      | 5/10/0/0/0       | 0/0/0/2/1       | 0/0/0/5/4       | [Coastal channels](regional-geography-audit.md#shard-10)          |
| Manaus               |           217 | 9/12/10/27/4   | 23/44/58/82/28   | 7/0/0/12/13     | 18/4/1/34/61    | [Negro and Solimões](regional-geography-audit.md#shard-10)        |
| PortoAlegre          |           331 | 4/16/11/5/0    | 10/43/34/5/0     | 2/1/0/4/15      | 2/3/1/13/33     | [Guaíba](regional-geography-audit.md#shard-10)                    |
| Recife               |           271 | 14/0/0/0/0     | 28/7/0/0/0       | 0/0/0/2/6       | 0/0/0/5/14      | [Urban channels](regional-geography-audit.md#shard-10)            |
| Belem                |           217 | 4/14/24/18/3   | 19/79/78/53/4    | 6/2/0/13/24     | 10/5/0/54/77    | [Guajará Bay](regional-geography-audit.md#shard-10)               |
| Georgetown           |           217 | 4/9/0/13/0     | 14/52/12/44/0    | 0/0/0/3/9       | 2/2/1/18/29     | [Demerara mouth](regional-geography-audit.md#shard-10)            |
| Paramaribo           |           217 | 1/26/1/14/0    | 4/67/13/38/2     | 1/1/0/4/11      | 2/1/0/14/28     | [Suriname estuary](regional-geography-audit.md#shard-10)          |
| London               |           271 | 10/19/0/6/0    | 33/29/6/6/0      | 1/0/0/2/17      | 2/0/0/9/30      | [Thames tidal transition](regional-geography-audit.md#shard-10)   |
| Manchester           |           331 | 28/14/0/5/0    | 76/25/2/10/0     | 0/0/0/11/10     | 0/0/0/18/33     | [Irwell and ship canal](regional-geography-audit.md#shard-10)     |
| Edinburgh            |           331 | 17/21/0/6/0    | 33/45/0/12/6     | 1/0/0/8/10      | 1/1/0/18/26     | [Forth and Leith](regional-geography-audit.md#shard-11)           |
| Dublin               |           331 | 23/1/0/0/2     | 53/7/19/1/15     | 0/0/0/8/4       | 2/1/0/17/25     | [Liffey](regional-geography-audit.md#shard-11)                    |
| Paris                |           217 | 15/28/16/0/0   | 88/78/52/0/0     | 2/3/2/2/23      | 2/6/3/23/61     | [Seine and Marne](regional-geography-audit.md#shard-11)           |
| Marseille            |           721 | 21/32/2/8/3    | 24/38/6/8/4      | 1/0/0/10/14     | 1/0/0/15/17     | [Huveaune and Berre](regional-geography-audit.md#shard-11)        |
| Lyon                 |          1027 | 68/94/51/0/3   | 69/94/50/0/3     | 3/0/0/23/63     | 4/1/0/22/64     | [Rhône and Saône](regional-geography-audit.md#shard-11)           |
| Madrid               |           331 | 35/12/0/0/5    | 150/33/1/0/12    | 0/0/0/6/6       | 0/0/0/15/42     | [Manzanares](regional-geography-audit.md#shard-11)                |
| Barcelona            |           331 | 19/0/0/0/0     | 49/14/11/0/3     | 0/0/0/3/8       | 2/1/0/13/28     | [Besòs and Llobregat](regional-geography-audit.md#shard-11)       |
| Seville              |           331 | 16/9/9/6/0     | 34/21/21/6/3     | 1/0/0/5/5       | 1/0/0/7/21      | [Guadalquivir and Guadaíra](regional-geography-audit.md#shard-11) |
| Lisbon               |           331 | 11/2/10/8/0    | 35/13/23/8/5     | 0/0/0/5/14      | 0/0/0/10/31     | [Tagus estuary](regional-geography-audit.md#shard-11)             |
| Porto                |           331 | 18/10/11/0/2   | 48/21/40/0/4     | 1/1/0/8/8       | 3/1/0/16/26     | [Douro and Leça](regional-geography-audit.md#shard-11)            |
| Rome                 |           217 | 26/13/0/0/0    | 62/19/0/0/0      | 0/0/0/5/13      | 1/1/0/9/25      | [Tiber and Aniene](regional-geography-audit.md#shard-12)          |
| Milan                |          1027 | 93/108/29/1/15 | 93/108/29/1/15   | 5/2/0/24/56     | 5/2/0/24/56     | [Lambro and Po](regional-geography-audit.md#shard-12)             |
| Naples               |           217 | 12/9/0/0/0     | 47/9/0/0/0       | 0/0/0/2/4       | 0/0/0/6/12      | [Bay and Sarno](regional-geography-audit.md#shard-12)             |
| Palermo              |           217 | 2/0/0/0/0      | 14/0/0/0/0       | 0/0/0/2/0       | 0/0/0/3/8       | [Oreto](regional-geography-audit.md#shard-12)                     |
| Berlin               |           271 | 28/8/18/0/6    | 96/74/49/9/12    | 0/0/0/6/16      | 4/3/0/21/68     | [Spree and lakes](regional-geography-audit.md#shard-12)           |
| Munich               |          1027 | 119/77/31/0/6  | 119/77/31/0/6    | 3/0/0/18/65     | 3/0/0/18/65     | [Isar and Würm](regional-geography-audit.md#shard-12)             |
| Hamburg              |           331 | 8/22/13/9/2    | 19/48/24/12/2    | 1/1/0/13/21     | 2/2/0/16/43     | [Tidal Elbe](regional-geography-audit.md#shard-12)                |
| Frankfurt            |          1027 | 88/66/49/4/0   | 87/66/50/5/0     | 3/5/0/27/65     | 5/6/0/24/66     | [Main and Rhine](regional-geography-audit.md#shard-12)            |
| Cologne              |           631 | 62/31/49/3/0   | 114/49/63/4/0    | 3/0/0/21/42     | 5/2/0/30/68     | [Rhine and Erft](regional-geography-audit.md#shard-12)            |
| Vienna               |           331 | 47/13/23/1/5   | 147/66/32/6/7    | 0/0/0/9/27      | 2/0/0/16/81     | [Danube and Wien](regional-geography-audit.md#shard-12)           |
| Zurich               |           331 | 32/24/10/3/8   | 122/75/22/4/18   | 1/0/0/12/22     | 4/3/0/25/72     | [Limmat and lake](regional-geography-audit.md#shard-13)           |
| Geneva               |           331 | 13/23/18/0/4   | 73/104/47/0/8    | 0/0/0/10/12     | 3/1/0/24/64     | [Rhône and Arve](regional-geography-audit.md#shard-13)            |
| Amsterdam            |           271 | 4/7/27/9/3     | 45/44/43/13/12   | 5/0/0/3/8       | 10/2/0/12/43    | [Freshwater lakes](regional-geography-audit.md#shard-13)          |
| Rotterdam            |           919 | 46/40/33/17/6  | 50/43/36/17/6    | 4/1/0/13/43     | 4/1/0/15/45     | [Nieuwe Maas](regional-geography-audit.md#shard-13)               |
| Brussels             |           331 | 27/21/2/8/1    | 65/60/26/15/6    | 1/0/0/2/18      | 5/1/0/15/56     | [Buried Senne](regional-geography-audit.md#shard-13)              |
| Copenhagen           |           331 | 0/0/0/0/0      | 1/5/0/0/0        | 0/0/0/1/0       | 0/0/0/3/1       | [Øresund](regional-geography-audit.md#shard-13)                   |
| Oslo                 |           331 | 15/22/7/7/18   | 37/77/22/7/50    | 1/0/0/2/24      | 2/0/0/7/61      | [Fjord](regional-geography-audit.md#shard-13)                     |
| Bergen               |           331 | 0/0/0/0/0      | 13/3/0/0/3       | 0/0/0/0/0       | 0/0/0/4/8       | [Osterøy passages](regional-geography-audit.md#shard-13)          |
| Tromso               |           331 | 5/7/1/0/2      | 17/37/1/0/10     | 0/0/0/5/4       | 0/0/0/15/14     | [Narrow sound](regional-geography-audit.md#shard-13)              |
| Stockholm            |           331 | 4/0/0/0/1      | 13/0/6/1/10      | 0/0/0/0/4       | 0/0/0/2/11      | [Mälaren](regional-geography-audit.md#shard-13)                   |
| Gothenburg           |           331 | 0/1/7/2/1      | 2/6/9/2/2        | 0/0/0/1/2       | 0/0/0/5/4       | [Göta mouth](regional-geography-audit.md#shard-14)                |
| Helsinki             |           331 | 12/0/0/0/0     | 33/1/2/0/13      | 0/0/0/5/6       | 0/0/0/9/14      | [Vantaanjoki](regional-geography-audit.md#shard-14)               |
| Reykjavik            |           217 | 1/6/1/7/1      | 15/56/11/22/9    | 1/0/0/8/2       | 4/0/0/32/29     | [Fjord and outlet](regional-geography-audit.md#shard-14)          |
| Warsaw               |           217 | 18/18/14/6/3   | 98/51/26/14/8    | 2/0/0/3/17      | 2/0/0/8/64      | [Vistula and Narew](regional-geography-audit.md#shard-14)         |
| Krakow               |           919 | 113/48/10/0/9  | 120/55/11/0/10   | 2/1/1/18/48     | 3/2/1/17/54     | [Vistula and Raba](regional-geography-audit.md#shard-14)          |
| Prague               |           331 | 44/31/8/0/5    | 194/47/8/0/8     | 1/0/0/5/29      | 1/1/0/27/83     | [Vltava](regional-geography-audit.md#shard-14)                    |
| Budapest             |          1027 | 81/53/30/32/13 | 81/53/30/33/13   | 4/1/1/14/54     | 5/1/1/13/54     | [Danube](regional-geography-audit.md#shard-14)                    |
| Bucharest            |           331 | 56/18/0/10/2   | 118/45/4/36/18   | 0/0/0/10/28     | 4/1/0/17/58     | [Dâmbovița](regional-geography-audit.md#shard-14)                 |
| Sofia                |           331 | 58/0/0/0/2     | 145/20/0/25/2    | 0/0/0/9/11      | 1/0/0/17/45     | [Iskar reservoir](regional-geography-audit.md#shard-14)           |
| Belgrade             |           331 | 19/12/11/43/0  | 71/47/57/61/6    | 2/1/0/11/26     | 5/3/0/17/76     | [Sava and Danube](regional-geography-audit.md#shard-14)           |
| Zagreb               |           331 | 14/61/4/0/1    | 92/115/26/0/2    | 2/3/0/4/32      | 4/4/0/14/82     | [Sava](regional-geography-audit.md#shard-15)                      |
| Athens               |           331 | 0/0/0/0/0      | 1/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Compressed Kifisos](regional-geography-audit.md#shard-15)        |
| Kyiv                 |           217 | 6/4/10/1/5     | 63/24/50/2/11    | 0/0/0/2/12      | 1/1/0/13/52     | [Dnipro reservoirs](regional-geography-audit.md#shard-15)         |
| Minsk                |           217 | 22/3/0/0/4     | 105/55/0/0/5     | 0/0/0/4/11      | 1/1/0/16/54     | [Svislach](regional-geography-audit.md#shard-15)                  |
| Riga                 |           331 | 17/9/7/8/10    | 98/27/12/10/14   | 1/1/0/4/14      | 1/1/0/11/36     | [Daugava mouth](regional-geography-audit.md#shard-15)             |
| Vilnius              |           331 | 34/31/9/0/2    | 99/61/38/0/7     | 4/2/0/14/21     | 5/2/0/26/58     | [Neris and Vilnia](regional-geography-audit.md#shard-15)          |
| Tallinn              |           217 | 7/0/0/0/0      | 45/10/0/0/1      | 0/0/0/4/1       | 1/1/0/9/18      | [Pirita and Jägala](regional-geography-audit.md#shard-15)         |
| Moscow               |           271 | 17/26/6/0/5    | 45/55/45/8/15    | 2/1/0/5/14      | 2/1/0/15/50     | [Moskva](regional-geography-audit.md#shard-15)                    |
| StPetersburg         |           331 | 21/0/1/7/5     | 42/34/27/7/14    | 0/1/0/2/17      | 1/1/0/7/45      | [Neva outflow](regional-geography-audit.md#shard-15)              |
| Murmansk             |           217 | 6/11/0/13/1    | 9/24/2/30/26     | 0/0/0/4/9       | 1/0/0/10/17     | [Kola inlet](regional-geography-audit.md#shard-15)                |
| Istanbul             |           331 | 4/1/0/0/0      | 69/9/0/0/0       | 0/0/0/3/2       | 2/0/0/3/26      | [Bosphorus](regional-geography-audit.md#shard-16)                 |
| Ankara               |           217 | 16/8/0/0/2     | 89/45/0/2/12     | 0/0/0/5/13      | 2/0/0/9/49      | [Ankara Çayı](regional-geography-audit.md#shard-16)               |
| Dubai                |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Tidal creek](regional-geography-audit.md#shard-16)               |
| AbuDhabi             |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coast and lakes](regional-geography-audit.md#shard-16)           |
| Doha                 |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Inland sea](regional-geography-audit.md#shard-16)                |
| Riyadh               |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Managed wadi](regional-geography-audit.md#shard-16)              |
| Jeddah               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Coastal lagoons](regional-geography-audit.md#shard-16)           |
| KuwaitCity           |           217 | 0/0/0/12/0     | 7/3/29/28/0      | 0/0/0/0/8       | 1/1/0/10/23     | [Tidal channels](regional-geography-audit.md#shard-16)            |
| Manama               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Island coast](regional-geography-audit.md#shard-16)              |
| Muscat               |           271 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Wadis](regional-geography-audit.md#shard-16)                     |
| Baghdad              |           217 | 2/1/37/0/0     | 7/25/85/0/0      | 0/2/0/2/18      | 3/3/0/6/43      | [Tigris and Diyala](regional-geography-audit.md#shard-17)         |
| Tehran               |           331 | 17/0/0/0/0     | 17/0/0/0/0       | 0/0/0/4/5       | 0/0/0/4/5       | [Eastern Jajrud](regional-geography-audit.md#shard-17)            |
| Amman                |           217 | 17/0/0/0/1     | 34/0/0/0/3       | 0/0/0/6/4       | 0/0/0/10/7      | [Jordan and Zarqa](regional-geography-audit.md#shard-17)          |
| Beirut               |           217 | 19/0/0/0/0     | 33/0/0/0/2       | 0/0/0/9/1       | 0/0/0/10/6      | [Damour](regional-geography-audit.md#shard-17)                    |
| Damascus             |           217 | 28/0/0/0/0     | 48/0/0/0/2       | 0/0/0/9/13      | 0/0/0/19/14     | [Barada](regional-geography-audit.md#shard-17)                    |
| TelAviv              |           331 | 19/0/0/0/1     | 38/0/0/0/3       | 0/0/0/5/5       | 0/0/0/14/10     | [Yarkon and Ayalon](regional-geography-audit.md#shard-17)         |
| Jerusalem            |           271 | 21/0/0/0/1     | 30/0/0/0/3       | 0/0/0/4/9       | 0/0/0/5/10      | [Saline Dead Sea](regional-geography-audit.md#shard-17)           |
| Baku                 |           217 | 0/0/0/0/0      | 5/14/5/0/2       | 0/0/0/0/0       | 1/1/0/1/8       | [Caspian coast](regional-geography-audit.md#shard-17)             |
| Tbilisi              |           217 | 45/18/9/0/2    | 125/84/14/0/9    | 2/1/0/6/19      | 4/2/0/24/57     | [Mtkvari and Aragvi](regional-geography-audit.md#shard-17)        |
| Yerevan              |           217 | 20/14/0/0/2    | 107/47/12/0/9    | 2/0/0/4/13      | 5/2/0/21/48     | [Hrazdan and Aras](regional-geography-audit.md#shard-17)          |
| Tashkent             |           217 | 1/14/3/0/3     | 14/24/11/22/7    | 1/0/0/2/3       | 3/0/0/5/20      | [Charvak outlet](regional-geography-audit.md#shard-18)            |
| Almaty               |           217 | 9/4/0/0/1      | 18/26/10/0/4     | 0/0/0/5/4       | 0/0/0/10/13     | [Mountain streams](regional-geography-audit.md#shard-18)          |
| Astana               |           217 | 15/2/0/0/2     | 34/2/0/0/2       | 0/0/0/1/2       | 0/0/0/2/6       | [Ishim](regional-geography-audit.md#shard-18)                     |
| Kabul                |           217 | 22/2/0/0/1     | 37/9/13/0/3      | 0/1/0/5/6       | 0/1/0/8/16      | [Logar junction](regional-geography-audit.md#shard-18)            |
| Cairo                |           331 | 17/5/19/14/0   | 53/13/40/21/2    | 1/0/0/6/17      | 3/1/0/8/34      | [Nile branches](regional-geography-audit.md#shard-18)             |
| Alexandria           |           217 | 10/0/5/0/0     | 18/5/37/0/0      | 0/0/0/1/3       | 1/1/0/3/19      | [Rosetta mouth](regional-geography-audit.md#shard-18)             |
| Casablanca           |           217 | 0/6/0/0/0      | 7/34/0/0/2       | 1/1/0/1/3       | 1/1/0/3/21      | [Oum Er-Rbia](regional-geography-audit.md#shard-18)               |
| Marrakesh            |           217 | 8/0/0/0/0      | 16/23/0/0/2      | 0/0/0/3/0       | 0/0/0/4/14      | [Seasonal Tensift](regional-geography-audit.md#shard-18)          |
| Algiers              |           217 | 0/3/0/0/0      | 1/8/0/0/0        | 0/0/0/1/1       | 0/0/0/2/5       | [Bay](regional-geography-audit.md#shard-18)                       |
| Tunis                |           217 | 9/0/0/0/0      | 9/0/0/0/0        | 0/0/0/2/2       | 0/0/0/2/2       | [Medjerda](regional-geography-audit.md#shard-18)                  |
| Tripoli              |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-19)                    |
| Lagos                |           331 | 11/6/0/0/4     | 28/22/0/0/5      | 1/1/0/3/7       | 1/1/0/4/22      | [Brackish lagoon](regional-geography-audit.md#shard-19)           |
| Abuja                |           217 | 12/25/0/0/0    | 25/92/12/56/6    | 1/0/0/5/19      | 3/0/0/19/68     | [Gurara](regional-geography-audit.md#shard-19)                    |
| Kano                 |           217 | 19/7/0/0/3     | 41/40/0/0/8      | 0/0/0/3/7       | 2/0/0/14/22     | [Tiga reservoir](regional-geography-audit.md#shard-19)            |
| Accra                |           271 | 10/0/0/2/4     | 11/11/3/7/5      | 0/0/0/3/5       | 0/0/0/6/10      | [Odaw and Weija](regional-geography-audit.md#shard-19)            |
| Abidjan              |           217 | 1/7/0/0/1      | 8/29/16/0/3      | 0/0/0/0/2       | 0/1/0/3/21      | [Brackish lagoon](regional-geography-audit.md#shard-19)           |
| Dakar                |           331 | 0/0/0/0/0      | 2/0/0/0/0        | 0/0/0/0/0       | 0/0/0/1/0       | [Atlantic opening](regional-geography-audit.md#shard-19)          |
| Bamako               |           217 | 7/0/0/22/0     | 41/34/13/44/5    | 0/0/0/0/10      | 2/2/0/6/48      | [Niger](regional-geography-audit.md#shard-19)                     |
| Ouagadougou          |           217 | 25/0/0/0/3     | 51/18/0/0/5      | 0/0/0/2/7       | 0/1/0/2/24      | [Massili](regional-geography-audit.md#shard-19)                   |
| Niamey               |           217 | 6/0/12/0/0     | 11/0/34/1/0      | 0/0/0/0/3       | 0/0/0/0/13      | [Niger](regional-geography-audit.md#shard-19)                     |
| Khartoum             |           217 | 2/0/19/5/3     | 3/0/35/20/11     | 0/0/1/1/9       | 1/0/1/0/27      | [White and Blue Nile](regional-geography-audit.md#shard-20)       |
| AddisAbaba           |           217 | 26/3/2/0/2     | 56/34/2/0/2      | 0/0/0/8/8       | 1/0/0/10/24     | [Akaki streams](regional-geography-audit.md#shard-20)             |
| Nairobi              |           217 | 10/7/0/0/0     | 32/20/3/3/6      | 0/0/0/3/5       | 0/0/0/7/26      | [Urban stream](regional-geography-audit.md#shard-20)              |
| Mombasa              |           217 | 6/0/0/0/0      | 9/22/2/0/0       | 0/0/0/1/3       | 1/1/0/2/13      | [Kilindini channel](regional-geography-audit.md#shard-20)         |
| Kampala              |           217 | 9/0/0/6/1      | 9/4/0/10/16      | 0/0/0/3/4       | 0/0/0/4/13      | [Lake Victoria outlet](regional-geography-audit.md#shard-20)      |
| Kigali               |           217 | 10/14/0/0/4    | 45/68/0/0/11     | 1/1/0/3/9       | 2/1/0/7/31      | [Nyabarongo](regional-geography-audit.md#shard-20)                |
| DarEsSalaam          |           217 | 11/0/0/0/0     | 22/10/5/15/0     | 0/0/0/2/1       | 1/1/0/11/12     | [Msimbazi](regional-geography-audit.md#shard-20)                  |
| Kinshasa             |           217 | 11/14/0/18/0   | 40/48/12/38/0    | 2/0/0/7/16      | 2/0/0/12/47     | [Congo and Malebo](regional-geography-audit.md#shard-20)          |
| Luanda               |           217 | 14/5/6/0/2     | 21/5/16/0/4      | 2/2/0/6/7       | 4/2/0/6/13      | [Bengo and Dande](regional-geography-audit.md#shard-20)           |
| Lusaka               |           331 | 14/21/0/2/2    | 15/36/0/21/3     | 1/2/0/6/8       | 1/2/0/8/18      | [Chalimbana and Kafue](regional-geography-audit.md#shard-20)      |
| Harare               |           217 | 16/6/0/0/3     | 43/14/0/0/3      | 0/0/0/2/11      | 0/0/0/9/16      | [Manyame reservoirs](regional-geography-audit.md#shard-21)        |
| Maputo               |           217 | 14/20/0/0/2    | 25/97/0/0/13     | 2/2/0/8/15      | 6/8/0/14/41     | [Matola estuary](regional-geography-audit.md#shard-21)            |
| Gaborone             |           217 | 19/0/0/0/3     | 52/0/0/0/3       | 0/0/0/1/4       | 0/0/0/3/15      | [Notwane dam](regional-geography-audit.md#shard-21)               |
| Windhoek             |           217 | 2/0/0/0/0      | 17/0/0/0/0       | 0/0/0/1/0       | 0/0/0/1/3       | [Ephemeral rivers](regional-geography-audit.md#shard-21)          |
| Johannesburg         |           331 | 6/11/0/0/1     | 14/38/4/0/3      | 0/0/0/4/5       | 0/1/0/7/22      | [Jukskei and Vaal](regional-geography-audit.md#shard-21)          |
| CapeTown             |           217 | 0/0/0/0/0      | 11/22/0/0/1      | 0/0/0/0/0       | 1/0/0/5/12      | [Diep below scale](regional-geography-audit.md#shard-21)          |
| Durban               |           217 | 9/9/0/0/3      | 19/59/0/0/3      | 0/0/0/5/9       | 1/4/0/13/37     | [uMngeni](regional-geography-audit.md#shard-21)                   |
| Antananarivo         |           217 | 12/20/0/0/1    | 43/129/21/0/1    | 0/0/0/3/8       | 5/1/0/31/45     | [Ikopa](regional-geography-audit.md#shard-21)                     |
| PortLouis            |           217 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-21)                    |
| Delhi                |           331 | 10/1/18/3/0    | 29/31/23/21/0    | 0/0/0/0/14      | 3/2/0/3/38      | [Yamuna](regional-geography-audit.md#shard-21)                    |
| Mumbai               |           397 | 11/47/18/8/6   | 18/126/22/13/12  | 1/0/0/27/24     | 3/2/0/49/52     | [Mithi and Thane](regional-geography-audit.md#shard-22)           |
| Bengaluru            |           331 | 42/13/10/0/0   | 78/49/28/0/12    | 2/1/0/5/18      | 2/2/0/10/48     | [Arkavathy](regional-geography-audit.md#shard-22)                 |
| Chennai              |           331 | 25/0/1/0/0     | 44/5/6/0/0       | 0/0/0/5/5       | 0/0/0/10/12     | [Cooum](regional-geography-audit.md#shard-22)                     |
| Kolkata              |           331 | 13/28/24/63/6  | 47/75/113/121/12 | 9/3/0/27/40     | 20/7/0/72/96    | [Hooghly](regional-geography-audit.md#shard-22)                   |
| Hyderabad            |           217 | 5/18/0/0/0     | 5/45/7/7/22      | 0/0/0/7/9       | 1/1/0/17/25     | [Musi](regional-geography-audit.md#shard-22)                      |
| Ahmedabad            |           217 | 0/11/0/0/0     | 9/14/35/0/2      | 0/0/0/3/0       | 0/0/0/7/17      | [Sabarmati](regional-geography-audit.md#shard-22)                 |
| Pune                 |           217 | 3/63/7/2/3     | 24/178/28/24/21  | 4/0/0/16/20     | 12/2/1/52/75    | [Mula and Mutha](regional-geography-audit.md#shard-22)            |
| Jaipur               |           217 | 0/0/0/0/0      | 24/17/12/3/2     | 0/0/0/0/0       | 2/0/0/5/18      | [Seasonal lake](regional-geography-audit.md#shard-22)             |
| Lucknow              |           217 | 8/19/0/15/0    | 30/73/75/73/0    | 2/1/0/4/17      | 13/8/0/14/89    | [Sai and Gomti](regional-geography-audit.md#shard-22)             |
| Karachi              |           271 | 18/0/0/0/0     | 27/0/30/16/0     | 0/0/0/5/4       | 3/2/0/14/19     | [Seasonal Lyari](regional-geography-audit.md#shard-22)            |
| Lahore               |           217 | 11/10/13/0/0   | 26/58/62/28/7    | 0/0/0/4/11      | 3/2/0/15/40     | [Ravi and drain](regional-geography-audit.md#shard-23)            |
| Islamabad            |           217 | 11/24/7/4/6    | 33/113/53/20/16  | 0/0/0/9/17      | 5/1/0/25/63     | [Soan](regional-geography-audit.md#shard-23)                      |
| Dhaka                |           217 | 24/32/23/23/1  | 67/144/106/79/10 | 5/1/0/23/19     | 24/8/0/71/98    | [Meghna](regional-geography-audit.md#shard-23)                    |
| Chittagong           |           217 | 6/23/12/5/5    | 28/89/29/38/5    | 3/0/1/6/16      | 9/2/2/30/50     | [Karnaphuli](regional-geography-audit.md#shard-23)                |
| Colombo              |           217 | 2/11/0/0/0     | 18/14/4/0/5      | 0/0/0/5/1       | 0/0/0/9/10      | [Kalu](regional-geography-audit.md#shard-23)                      |
| Kathmandu            |           217 | 10/27/0/0/0    | 29/131/6/25/0    | 0/0/0/10/7      | 11/2/1/32/48    | [Bagmati](regional-geography-audit.md#shard-23)                   |
| Male                 |          1027 | 0/0/0/0/0      | 0/0/0/0/0        | 0/0/0/0/0       | 0/0/0/0/0       | [Marine](regional-geography-audit.md#shard-23)                    |
| Tokyo                |           331 | 8/51/12/0/2    | 19/103/13/2/2    | 3/0/1/11/14     | 6/1/1/28/34     | [Arakawa and Tama](regional-geography-audit.md#shard-23)          |
| Osaka                |           331 | 4/45/4/4/0     | 15/107/14/7/0    | 2/0/0/20/17     | 6/1/0/41/44     | [Yodo](regional-geography-audit.md#shard-23)                      |
| Sapporo              |           217 | 12/14/9/3/1    | 19/67/9/3/1      | 4/0/0/9/13      | 6/0/0/22/29     | [Toyohira](regional-geography-audit.md#shard-23)                  |
| Fukuoka              |           331 | 8/16/0/0/0     | 10/38/0/0/0      | 1/2/0/12/7      | 1/2/0/21/12     | [Hakata tributaries](regional-geography-audit.md#shard-24)        |
| Nagoya               |           331 | 13/38/10/1/1   | 26/132/18/8/1    | 5/2/1/13/30     | 19/8/1/43/71    | [Kiso](regional-geography-audit.md#shard-24)                      |
| Seoul                |           331 | 8/42/25/24/11  | 13/91/50/25/24   | 3/0/1/21/33     | 7/2/1/46/58     | [Han and feeders](regional-geography-audit.md#shard-24)           |
| Busan                |           331 | 4/13/12/8/1    | 8/44/16/8/8      | 5/3/0/10/15     | 7/4/0/20/29     | [Nakdong](regional-geography-audit.md#shard-24)                   |
| Beijing              |           331 | 33/15/0/0/1    | 56/38/5/0/7      | 1/0/0/6/9       | 1/1/0/10/23     | [Wenyu](regional-geography-audit.md#shard-24)                     |
| Shanghai             |           331 | 12/3/0/22/0    | 18/16/7/45/0     | 0/0/0/7/12      | 0/0/0/13/30     | [Huangpu](regional-geography-audit.md#shard-24)                   |
| Guangzhou            |           331 | 6/48/36/65/1   | 22/114/68/89/6   | 8/1/0/30/47     | 12/4/0/51/93    | [Pearl arms](regional-geography-audit.md#shard-24)                |
| Shenzhen             |           331 | 8/15/19/27/0   | 19/59/38/85/3    | 5/1/0/18/16     | 12/1/1/33/65    | [Urban reaches](regional-geography-audit.md#shard-24)             |
| Chengdu              |           331 | 6/78/25/5/0    | 23/184/89/12/3   | 6/1/0/15/38     | 12/2/2/45/100   | [Min diversion](regional-geography-audit.md#shard-24)             |
| Chongqing            |           217 | 2/32/12/14/13  | 20/138/69/36/20  | 6/2/0/11/23     | 13/9/0/45/100   | [Yangtze and Jialing](regional-geography-audit.md#shard-24)       |
| Wuhan                |           331 | 7/49/36/20/13  | 18/112/71/37/28  | 4/1/0/13/34     | 7/5/0/39/75     | [Yangtze and lakes](regional-geography-audit.md#shard-25)         |
| Xian                 |           271 | 8/26/13/0/0    | 30/51/26/0/18    | 1/0/0/5/12      | 2/0/0/14/31     | [Wei](regional-geography-audit.md#shard-25)                       |
| Harbin               |           217 | 5/8/17/13/0    | 19/38/37/48/0    | 1/0/0/2/15      | 3/0/0/11/47     | [Songhua](regional-geography-audit.md#shard-25)                   |
| Urumqi               |           217 | 13/0/0/0/0     | 16/4/7/0/1       | 0/0/0/1/6       | 0/0/0/8/11      | [Valley stream](regional-geography-audit.md#shard-25)             |
| Lhasa                |           217 | 3/11/21/0/0    | 13/30/33/4/0     | 2/0/0/4/4       | 3/0/0/12/11     | [Kyi Chu](regional-geography-audit.md#shard-25)                   |
| HongKong             |           217 | 5/0/0/1/0      | 24/55/40/47/2    | 0/0/0/7/1       | 6/2/0/26/44     | [Victoria Harbour](regional-geography-audit.md#shard-25)          |
| Taipei               |           331 | 7/13/11/0/0    | 8/40/14/0/0      | 0/0/0/13/9      | 1/0/0/22/19     | [Tamsui](regional-geography-audit.md#shard-25)                    |
| Ulaanbaatar          |           217 | 12/0/0/0/0     | 26/7/0/0/0       | 0/0/0/2/2       | 0/0/0/2/9       | [Tuul](regional-geography-audit.md#shard-25)                      |
| Vladivostok          |           217 | 0/9/2/0/0      | 2/51/10/0/0      | 0/0/0/5/3       | 2/2/0/14/13     | [Golden Horn](regional-geography-audit.md#shard-25)               |
| Novosibirsk          |           217 | 2/16/0/15/2    | 7/41/4/33/4      | 2/0/0/2/13      | 4/0/0/8/24      | [Ob reservoir](regional-geography-audit.md#shard-25)              |
| Yakutsk              |           217 | 4/0/0/14/0     | 10/14/0/44/0     | 0/0/0/0/0       | 1/0/0/3/18      | [Lena](regional-geography-audit.md#shard-26)                      |
| Bangkok              |           331 | 7/38/20/0/0    | 11/88/30/0/0     | 2/1/0/7/18      | 4/2/0/13/36     | [Chao Phraya](regional-geography-audit.md#shard-26)               |
| ChiangMai            |           217 | 7/15/5/0/0     | 27/86/30/8/7     | 2/0/0/3/7       | 5/2/0/15/46     | [Ping](regional-geography-audit.md#shard-26)                      |
| HoChiMinhCity        |           331 | 7/29/19/48/3   | 14/65/30/102/5   | 7/2/0/11/25     | 11/3/0/25/59    | [Tidal Saigon](regional-geography-audit.md#shard-26)              |
| Hanoi                |           331 | 25/42/53/37/5  | 35/135/88/53/6   | 8/3/0/25/52     | 14/6/0/46/103   | [Red River](regional-geography-audit.md#shard-26)                 |
| PhnomPenh            |           217 | 5/8/3/35/3     | 18/56/13/77/7    | 4/1/0/4/13      | 5/2/0/21/44     | [Mekong](regional-geography-audit.md#shard-26)                    |
| Vientiane            |           217 | 1/1/15/25/2    | 17/43/19/70/4    | 0/2/0/5/13      | 3/5/0/17/46     | [Mekong](regional-geography-audit.md#shard-26)                    |
| Yangon               |           217 | 5/23/26/25/0   | 36/95/102/99/0   | 6/1/0/13/26     | 21/6/0/54/95    | [Tidal port](regional-geography-audit.md#shard-26)                |
| KualaLumpur          |           331 | 9/5/5/4/0      | 18/38/39/7/0     | 1/1/0/5/8       | 4/3/0/17/41     | [Klang and Gombak](regional-geography-audit.md#shard-26)          |
| Singapore            |           271 | 6/0/0/0/0      | 10/15/21/29/0    | 0/0/0/2/2       | 0/0/0/18/28     | [Marine strait](regional-geography-audit.md#shard-26)             |
| Jakarta              |           331 | 11/12/0/0/0    | 12/33/0/0/0      | 0/0/0/6/0       | 1/1/0/15/5      | [Gated Ciliwung](regional-geography-audit.md#shard-27)            |
| Surabaya             |           331 | 7/26/0/0/1     | 13/54/3/0/2      | 0/1/0/1/13      | 0/1/0/8/27      | [Kalimas](regional-geography-audit.md#shard-27)                   |
| Denpasar             |           271 | 3/0/0/0/0      | 3/0/0/0/0        | 0/0/0/1/1       | 0/0/0/1/1       | [Tukad Badung](regional-geography-audit.md#shard-27)              |
| Medan                |           217 | 9/25/0/0/0     | 20/85/5/0/0      | 2/0/0/8/10      | 3/1/0/25/25     | [Deli](regional-geography-audit.md#shard-27)                      |
| Manila               |           331 | 8/24/2/0/1     | 9/73/9/3/2       | 1/0/0/14/12     | 6/1/0/34/32     | [Pasig](regional-geography-audit.md#shard-27)                     |
| Cebu                 |           217 | 2/0/0/0/0      | 3/32/0/0/0       | 0/0/0/4/0       | 0/1/0/14/8      | [Butuanon](regional-geography-audit.md#shard-27)                  |
| Davao                |           217 | 3/34/0/0/0     | 12/89/11/0/7     | 0/0/0/6/10      | 1/0/0/30/36     | [Talomo and Davao](regional-geography-audit.md#shard-27)          |
| BandarSeriBegawan    |           271 | 9/27/3/0/0     | 16/80/27/1/0     | 1/0/1/9/9       | 2/2/1/26/43     | [Tidal Brunei](regional-geography-audit.md#shard-27)              |
| Sydney               |           331 | 1/12/11/2/3    | 6/33/21/3/5      | 2/0/0/6/7       | 3/1/0/14/21     | [Parramatta passage](regional-geography-audit.md#shard-27)        |
| Melbourne            |           331 | 18/0/0/0/0     | 18/0/0/0/0       | 0/0/0/2/8       | 0/0/0/2/8       | [Yarra](regional-geography-audit.md#shard-27)                     |
| Brisbane             |           331 | 20/3/7/0/2     | 20/8/10/0/2      | 0/0/0/14/11     | 0/0/0/18/14     | [Brisbane and Wivenhoe](regional-geography-audit.md#shard-28)     |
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
| Suva                 |           271 | 1/21/2/2/0     | 2/30/2/2/0       | 2/0/0/10/7      | 2/0/0/11/9      | [Rewa](regional-geography-audit.md#shard-29)                      |
| PortMoresby          |           217 | 8/17/0/0/1     | 16/60/0/0/1      | 0/0/0/5/9       | 1/1/0/13/29     | [Laloki reservoir](regional-geography-audit.md#shard-29)          |
| Noumea               |           217 | 2/0/0/0/0      | 2/0/0/0/0        | 0/0/0/1/0       | 0/0/0/1/0       | [Dumbéa](regional-geography-audit.md#shard-29)                    |
| Papeete              |          1027 | 1/0/0/0/0      | 3/0/0/0/0        | 0/0/0/2/0       | 0/0/0/3/0       | [Papenoo](regional-geography-audit.md#shard-29)                   |
| Honiara              |           169 | 4/0/0/0/0      | 4/0/0/0/0        | 0/0/0/1/0       | 0/0/0/1/0       | [Lungga](regional-geography-audit.md#shard-29)                    |
