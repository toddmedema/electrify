# Landmark tile ideas beyond San Francisco

One visual concept per other location in the weather catalog. The first ten modeled locations are Amsterdam, Brasilia, Doha, Durban, Echo Summit, Hamburg, Toronto, Vientiane, Xi’an and Zagreb. Each scene fits one hex near downtown. The other entries are proposals. Check exact placement and terrain before modeling, especially for sites outside the city center. Industrial landmarks can depict historic equipment without implying a working plant or adding generating capacity.

## Adding a batch

Choose a site on the actual game board before drawing the model. Inspect the city center, the proposed hex and its six neighbors in `regionalMapViews`. Record the weather ID, axial offset from the city, setting and mesh builder in [landmarkSites](../src/components/base/territory-3d/Landmarks.ts). Supply the displayed city name when it differs from the ID. The offset stays fixed as the player expands. A facility or connection takes priority. If the board lacks the required terrain, the game leaves the site alone.

| Setting              | What the map provides                                              | What to model                                                                                                                |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `block`              | Streets and buildings on a city tile beside more city              | The building and its immediate plaza. The renderer fits the foundation into the central parcel and fills the remaining lots. |
| `coast`              | A city block touching ocean, including the existing beach or cliff | A waterfront building and promenade                                                                                          |
| `river` or `lake`    | A channel or lake with a shared opening to another water tile      | A dry foundation, building and quay. The renderer fits them to the bank. Leave the water to the map.                         |
| `upland` or `plains` | A level pad within the existing relief or fields                   | Structures, vegetation and local detail inside the pad                                                                       |

A contained reflecting pool or raised reservoir can belong to a model. A channel that reaches a hex edge needs a matching opening on the next tile. A crossing that spans two shores needs a dedicated placement rule like [Golden Gate](../src/components/base/MapLandmarks.ts).

Run `npm run test:once -- SceneBuilder.test CityRiverBank.test CityStreets.test`. Every registered site gets a seeded scene test. Check a wider screenshot with adjacent tiles visible at normal and close zoom. Look for interrupted streets, roofs covering nearby buildings, water ending at a seam, and visible terrain changes when an occupied site returns to ordinary use. Review these images in small batches before shipping more locations. Check the production bundle as the catalog grows.

## North America

| Map                               | Tile concept                                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Albuquerque, NM                   | Balloon field with a glowing striped envelope                                                         |
| Anchorage, AK                     | Inlet wind turbine against a snowy ridge                                                              |
| Atlanta, GA                       | Peach-shaped water tower over a rail yard                                                             |
| Austin, TX                        | Moonlight tower with a crown of white lamps                                                           |
| Baltimore, MD                     | Inner Harbor brick powerhouse with tall stacks                                                        |
| Boston, MA                        | Zakim Bridge with paired white pylons                                                                 |
| Bridgetown, Barbados              | Sugar mill tower above a cane field                                                                   |
| Buffalo, NY                       | Niagara Falls with a powerhouse below the mist                                                        |
| Burlington, VT                    | [McNeil station](https://www.burlingtonelectric.com/mcneil/) with a woodchip train                    |
| Calgary, AB                       | Calgary Tower with its red observation deck                                                           |
| Cancun, Mexico                    | Beach resort with curved solar shade sails                                                            |
| Charlotte, NC                     | Lakefront nuclear station with two containment domes                                                  |
| Chicago, IL                       | Willis Tower with twin white antennas                                                                 |
| Cleveland, OH                     | Lakefront wind turbine beside a science museum                                                        |
| Columbus, OH                      | Scioto riverfront with illuminated arch bridges                                                       |
| Dallas, TX                        | Reunion Tower with an illuminated lattice sphere                                                      |
| Denver, CO                        | Airport terminal with white peaks and a solar field                                                   |
| Detroit, MI                       | Auto factory with a rooftop lightning bolt                                                            |
| Echo Summit, CA                   | Sierra reservoir with a steep downhill penstock                                                       |
| Fairbanks, AK                     | Aurora above an insulated district heating pipeline                                                   |
| Fresno, CA                        | Valley irrigation canal shaded by solar panels                                                        |
| Guadalajara, Mexico               | Cathedral with yellow twin spires                                                                     |
| Guatemala City, Guatemala         | Forest ravine crossed by a transmission span                                                          |
| Halifax, NS                       | Harbor star fort with a signal mast                                                                   |
| Havana, Cuba                      | Morro lighthouse on a harbor rampart                                                                  |
| Honolulu, HI                      | Diamond Head crater with a coastal lighthouse                                                         |
| Houston, TX                       | Ship channel refinery with a flare stack                                                              |
| Indianapolis, IN                  | Speedway oval with solar panels in the infield                                                        |
| Iqaluit, NU                       | Arctic power house with bright insulated fuel tanks                                                   |
| Jacksonville, FL                  | Blue lift bridge with raised center span                                                              |
| Kansas City, MO                   | Union Station with illuminated arched windows                                                         |
| Kingston, Jamaica                 | Blue Mountains coffee farm with a solar dryer                                                         |
| Las Vegas, NV                     | [Hoover Dam](https://www.usbr.gov/lc/hooverdam/faqs/powerfaq.html) with intake towers in a red canyon |
| Los Angeles, CA                   | Griffith Observatory with three copper domes                                                          |
| Managua, Nicaragua                | Volcanic steam wells feeding a geothermal plant                                                       |
| Manassas, VA                      | Data center with rooftop cooling fans and a substation                                                |
| Memphis, TN                       | Silver pyramid on the Mississippi bank                                                                |
| Mexico City, Mexico               | Angel of Independence on a gilded column                                                              |
| Miami, FL                         | Art Deco hotel with pink and teal neon                                                                |
| Milwaukee, WI                     | Art museum with white wing-like sunshades                                                             |
| Minneapolis, MN                   | St. Anthony Falls with a mill race and turbine                                                        |
| Monterrey, Mexico                 | Fundidora blast furnace with exposed red piping                                                       |
| Montreal, QC                      | Biosphere’s open geodesic dome                                                                        |
| Nashville, TN                     | Guitar-shaped solar array by the river                                                                |
| Nassau, Bahamas                   | Striped lighthouse on a coral jetty                                                                   |
| New Orleans, LA                   | Flood pump station with oversized outfall pipes                                                       |
| New York, NY                      | Statue of Liberty with a glowing torch                                                                |
| Panama City, Panama               | Canal lock with a ship between paired gates                                                           |
| Philadelphia, PA                  | Fairmount Water Works with a riverside wheel                                                          |
| Phoenix, AZ                       | Desert nuclear station with grouped cooling towers                                                    |
| Pittsburgh, PA                    | Three Rivers steel mill with a glowing furnace                                                        |
| Port-au-Prince, Haiti             | Hillside homes sharing a solar battery bank                                                           |
| Portland, OR                      | Bonneville Dam with a stepped fish ladder                                                             |
| Rutland, VT                       | Maple sugarhouse with a wood-fired evaporator                                                         |
| Sacramento, CA                    | Golden Tower Bridge with a lift span                                                                  |
| Salt Lake City, UT                | Salt evaporation ponds in pastel bands                                                                |
| San Antonio, TX                   | River Walk with a string of warm lamps                                                                |
| San Diego, CA                     | Curved Coronado Bridge above a naval ship                                                             |
| San Jose, Costa Rica              | Cloud forest hydro intake with a waterfall                                                            |
| San Juan, Puerto Rico             | El Morro fort with a round coastal sentry box                                                         |
| San Salvador, El Salvador         | Volcano flank with geothermal steam vents                                                             |
| Santo Domingo, Dominican Republic | Ozama River floating power plant with paired stacks                                                   |
| Seattle, WA                       | Space Needle with a saucer observation deck                                                           |
| St. Louis, MO                     | Gateway Arch beside the Mississippi                                                                   |
| Tegucigalpa, Honduras             | Mountain switchbacks with solar road lights                                                           |
| Tijuana, Mexico                   | Border crossing with twin rows of solar shade roofs                                                   |
| Toronto, ON                       | CN Tower with a lit observation ring                                                                  |
| Tucson, AZ                        | Solar telescope dome above a cactus ridge                                                             |
| Vancouver, BC                     | Grouse Mountain wind turbine on a snowy ridge                                                         |
| White River Junction, VT          | Connecticut River hydro dam beside a rail junction                                                    |
| Winnipeg, MB                      | Red River floodway with a gated inlet                                                                 |
| Yellowknife, NT                   | Mine headframe with a cluster of diesel generators                                                    |

## South America

| Map                     | Tile concept                                            |
| ----------------------- | ------------------------------------------------------- |
| Asuncion, Paraguay      | River port with a floating fuel terminal                |
| Belem, Brazil           | Amazon river market with blue turrets and solar awnings |
| Bogota, Colombia        | Monserrate cable car above the city                     |
| Brasilia, Brazil        | National Congress towers between two opposing bowls     |
| Buenos Aires, Argentina | Obelisk amid streams of avenue lights                   |
| Caracas, Venezuela      | Ávila cable car on a lush ridge                         |
| Cordoba, Argentina      | Sierras dam with a flared spillway                      |
| Fortaleza, Brazil       | White wind turbines among coastal dunes                 |
| Georgetown, Guyana      | Demerara floating bridge with a retractable span        |
| Guayaquil, Ecuador      | Santa Ana hill with painted houses and a beacon         |
| La Paz, Bolivia         | Colorful electric gondolas across a deep valley         |
| Lima, Peru              | Pacific cliffs with a solar-lit coastal path            |
| Manaus, Brazil          | Meeting of the Waters with dark and sandy currents      |
| Medellin, Colombia      | Metrocable gondolas above red hillside homes            |
| Mendoza, Argentina      | Andean vineyard with a small canal turbine              |
| Montevideo, Uruguay     | Rambla shoreline with a wind-powered beacon             |
| Paramaribo, Suriname    | Suriname River bridge with a steep central arch         |
| Porto Alegre, Brazil    | Gasômetro power house with a single tall chimney        |
| Quito, Ecuador          | TelefériQo cable cars on volcanic slopes                |
| Recife, Brazil          | Reef breakwater with a solar navigation light           |
| Rio de Janeiro, Brazil  | Sugarloaf Mountain with a suspended cable car           |
| Salvador, Brazil        | Lacerda Elevator linking two city levels                |
| Santiago, Chile         | Gran Torre Santiago against snowy peaks                 |
| Sao Paulo, Brazil       | Octávio Frias bridge with an X-shaped pylon             |
| Ushuaia, Argentina      | Red and white lighthouse on a rocky islet               |

## Europe

| Map                        | Tile concept                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| Amsterdam, Netherlands     | Windmill with broad timber sails on a lake shore                                               |
| Athens, Greece             | Parthenon in warm light on a rocky hill                                                        |
| Barcelona, Spain           | Sagrada Família spires with colored tips                                                       |
| Belgrade, Serbia           | Ada Bridge with one needle-like pylon                                                          |
| Bergen, Norway             | Fløibanen funicular climbing between painted houses                                            |
| Berlin, Germany            | TV tower with a silver ball and striped antenna                                                |
| Brussels, Belgium          | Atomium with connected silver spheres                                                          |
| Bucharest, Romania         | Palace of Parliament in stepped white tiers                                                    |
| Budapest, Hungary          | Chain Bridge with glowing stone portals                                                        |
| Cologne, Germany           | Twin cathedral spires above the Rhine                                                          |
| Copenhagen, Denmark        | CopenHill power plant with a green ski slope                                                   |
| Dublin, Ireland            | Poolbeg chimneys with red and white bands                                                      |
| Edinburgh, United Kingdom  | Castle on a dark volcanic crag                                                                 |
| Frankfurt, Germany         | Euro sculpture ringed by golden stars                                                          |
| Geneva, Switzerland        | Jet d’Eau fountain rising from the lake                                                        |
| Gothenburg, Sweden         | Blue electric tram crossing a canal                                                            |
| Hamburg, Germany           | Elbphilharmonie wave roof above a brick warehouse                                              |
| Helsinki, Finland          | District heating plant with a striped thermal tank                                             |
| Krakow, Poland             | Wawel hill with a riverside dragon flame                                                       |
| Kyiv, Ukraine              | Dnipro hydro dam with a row of red gantries                                                    |
| Lisbon, Portugal           | Yellow electric tram climbing a cobbled hill                                                   |
| London, United Kingdom     | Battersea Power Station with four white chimneys                                               |
| Lyon, France               | Fourvière basilica above a funicular track                                                     |
| Madrid, Spain              | Puerta de Alcalá with five illuminated arches                                                  |
| Manchester, United Kingdom | Brick textile mill with a steam engine flywheel                                                |
| Marseille, France          | Notre-Dame de la Garde with a golden summit                                                    |
| Milan, Italy               | Bosco Verticale towers with planted balconies                                                  |
| Minsk, Belarus             | National Library with glowing faceted walls                                                    |
| Moscow, Russia             | St. Basil’s Cathedral with patterned onion domes                                               |
| Munich, Germany            | Olympic Park with translucent tent roofs                                                       |
| Murmansk, Russia           | Icebreaker moored beside snowy harbor cranes                                                   |
| Naples, Italy              | Vesuvius with a broken crater rim                                                              |
| Oslo, Norway               | Opera House sloping into the fjord                                                             |
| Palermo, Italy             | Teatro Massimo with a broad stone staircase                                                    |
| Paris, France              | [Eiffel Tower](https://www.toureiffel.paris/en/the-monument/lights) with gold lattice lighting |
| Porto, Portugal            | Dom Luís I Bridge with an electric train on top                                                |
| Prague, Czechia            | Charles Bridge with rows of stone figures                                                      |
| Reykjavik, Iceland         | Geothermal plant with looping silver pipes and steam                                           |
| Riga, Latvia               | Daugava dam with a long row of spillway gates                                                  |
| Rome, Italy                | Colosseum with tiers of glowing arches                                                         |
| Rotterdam, Netherlands     | Port tank farm and a wind turbine on the dike                                                  |
| Seville, Spain             | Solar tower with a bright white receiver                                                       |
| Sofia, Bulgaria            | Gold and green domes of Alexander Nevsky Cathedral                                             |
| St. Petersburg, Russia     | Palace Bridge opening above the Neva                                                           |
| Stockholm, Sweden          | Waterfront district heating plant with a timber barge                                          |
| Tallinn, Estonia           | Old town towers with red conical roofs                                                         |
| Tromso, Norway             | Arctic Cathedral with triangular white ribs                                                    |
| Vienna, Austria            | Spittelau waste plant with a gold globe chimney                                                |
| Vilnius, Lithuania         | TV tower above a pine forest                                                                   |
| Warsaw, Poland             | Palace of Culture and Science with a clock spire                                               |
| Zagreb, Croatia            | Blue funicular car on a short steep track                                                      |
| Zurich, Switzerland        | Lakefront electric tram beside twin church towers                                              |

## Middle East

| Map                             | Tile concept                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Abu Dhabi, United Arab Emirates | Desert solar tower ringed by mirrored petals                                                                  |
| Amman, Jordan                   | Citadel hill with two upright stone columns                                                                   |
| Ankara, Turkey                  | Atakule tower with a glass observation globe                                                                  |
| Baghdad, Iraq                   | Split turquoise dome of the Martyr’s Monument                                                                 |
| Beirut, Lebanon                 | Raouché sea arch and its smaller rock stack                                                                   |
| Damascus, Syria                 | Old city courtyard with striped stone arches                                                                  |
| Doha, Qatar                     | West Bay tower with a glowing lattice skin                                                                    |
| Dubai, United Arab Emirates     | Burj Khalifa rising from a reflecting pool                                                                    |
| Istanbul, Turkey                | Bosphorus suspension bridge over a ferry                                                                      |
| Jeddah, Saudi Arabia            | Red Sea fountain rising above a pump platform                                                                 |
| Jerusalem, Israel               | Chords Bridge with a harp of white cables                                                                     |
| Kuwait City, Kuwait             | Kuwait Towers with blue mosaic spheres                                                                        |
| Manama, Bahrain                 | [Bahrain World Trade Center](https://www.bahrainwtc.com/the-bwtc/overview/) with turbines between sail towers |
| Muscat, Oman                    | Incense burner monument on a coastal ridge                                                                    |
| Riyadh, Saudi Arabia            | Kingdom Centre with an illuminated sky arch                                                                   |
| Tehran, Iran                    | Milad Tower with a faceted observation pod                                                                    |
| Tel Aviv, Israel                | White apartment roofs with solar water heaters                                                                |

## Caucasus

| Map              | Tile concept                             |
| ---------------- | ---------------------------------------- |
| Baku, Azerbaijan | Caspian oil derrick on a trestle pier    |
| Tbilisi, Georgia | Peace Bridge with a glowing glass canopy |
| Yerevan, Armenia | Cascade stairway with terraced fountains |

## Central Asia

| Map                  | Tile concept                                 |
| -------------------- | -------------------------------------------- |
| Almaty, Kazakhstan   | Kok Tobe TV tower with a cable car           |
| Astana, Kazakhstan   | Baiterek tower cradling a gold sphere        |
| Kabul, Afghanistan   | Ridge-top solar panels above a mountain pass |
| Tashkent, Uzbekistan | TV tower with three angled legs              |

## Africa

| Map                        | Tile concept                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| Abidjan, Ivory Coast       | Lagoon crossing with a fan of white stay cables                                                   |
| Abuja, Nigeria             | Aso Rock with a slender radio mast at its foot                                                    |
| Accra, Ghana               | Black Star Gate with a star-shaped cutout                                                         |
| Addis Ababa, Ethiopia      | Blue and white electric tram on a raised track                                                    |
| Alexandria, Egypt          | Harbor lighthouse inspired by the Pharos                                                          |
| Algiers, Algeria           | Three curved fins of the Martyrs’ Memorial                                                        |
| Antananarivo, Madagascar   | Rova palace above terraced red roofs                                                              |
| Bamako, Mali               | Niger River crossing with a solar-lit roadway                                                     |
| Cairo, Egypt               | Giza pyramids with a strip of green floodplain                                                    |
| Cape Town, South Africa    | Table Mountain cableway on a flat-topped cliff                                                    |
| Casablanca, Morocco        | Hassan II Mosque minaret on a sea wall                                                            |
| Dakar, Senegal             | Atlantic headland with a white lighthouse                                                         |
| Dar es Salaam, Tanzania    | Indian Ocean harbor with a gas pipeline landfall                                                  |
| Durban, South Africa       | Moses Mabhida Stadium with a sweeping arch                                                        |
| Gaborone, Botswana         | Dryland reservoir with a solar pump house                                                         |
| Harare, Zimbabwe           | Jacaranda-lined avenue of solar streetlights                                                      |
| Johannesburg, South Africa | [Orlando cooling towers](https://visit.gauteng.net/visit/soweto-towers-gn) in bright mural colors |
| Kampala, Uganda            | Lake Victoria landing with a solar fish dryer                                                     |
| Kano, Nigeria              | Mud-brick city gate with rooftop solar lanterns                                                   |
| Khartoum, Sudan            | Blue and White Nile confluence with two water colors                                              |
| Kigali, Rwanda             | Convention Centre dome with glowing colored rings                                                 |
| Kinshasa, DR Congo         | Congo rapids around a rocky island                                                                |
| Lagos, Nigeria             | Lagoon power barge beside a floating neighborhood                                                 |
| Luanda, Angola             | Offshore oil platform with a helicopter deck                                                      |
| Lusaka, Zambia             | Kafue Gorge hydro station below a steep escarpment                                                |
| Maputo, Mozambique         | Green-domed station with an electric rail spur                                                    |
| Marrakesh, Morocco         | Koutoubia minaret beside a palm courtyard                                                         |
| Mombasa, Kenya             | Crossed elephant tusk arches above a boulevard                                                    |
| Nairobi, Kenya             | Rift Valley geothermal steam pipes across grassland                                               |
| Niamey, Niger              | Niger riverbank with a solar irrigation wheel                                                     |
| Ouagadougou, Burkina Faso  | Sahel solar farm with a red dirt service road                                                     |
| Port Louis, Mauritius      | Sugarcane mill with a bagasse boiler                                                              |
| Tripoli, Libya             | Mediterranean harbor with a red stone fortress                                                    |
| Tunis, Tunisia             | White hillside homes with blue solar collectors                                                   |
| Windhoek, Namibia          | Desert water reclamation plant with circular tanks                                                |

## South Asia

| Map                    | Tile concept                                          |
| ---------------------- | ----------------------------------------------------- |
| Ahmedabad, India       | Sabarmati riverfront with stepped, lamp-lined banks   |
| Bengaluru, India       | Tech campus with a solar canopy over electric buses   |
| Chennai, India         | Bay of Bengal lighthouse in red and white stripes     |
| Chittagong, Bangladesh | Shipbreaking beach with a half-dismantled tanker      |
| Colombo, Sri Lanka     | Lotus Tower with a luminous pink bud                  |
| Delhi, India           | Lotus Temple with white petal shells                  |
| Dhaka, Bangladesh      | Elevated electric metro above a busy market           |
| Hyderabad, India       | Charminar with four arched gateways                   |
| Islamabad, Pakistan    | Faisal Mosque with a tent roof and four minarets      |
| Jaipur, India          | Hawa Mahal in tiers of pink windows                   |
| Karachi, Pakistan      | Arabian Sea nuclear station with coastal intake pipes |
| Kathmandu, Nepal       | Boudhanath stupa with a gilt stepped spire            |
| Kolkata, India         | Howrah Bridge with a cantilever steel frame           |
| Lahore, Pakistan       | Minar-e-Pakistan on a flower-shaped base              |
| Lucknow, India         | Rumi Darwaza with a scalloped arch                    |
| Male, Maldives         | Island desalination plant with turquoise intake pipes |
| Mumbai, India          | Bandra–Worli Sea Link with diamond-shaped pylons      |
| Pune, India            | Western Ghats reservoir with hillside penstocks       |

## East Asia

| Map                   | Tile concept                                              |
| --------------------- | --------------------------------------------------------- |
| Beijing, China        | Bird’s Nest stadium with a glowing red bowl               |
| Busan, South Korea    | Diamond Bridge with a blue-lit span over the bay          |
| Chengdu, China        | Panda-shaped solar array on the plain                     |
| Chongqing, China      | Monorail passing through a hillside tower block           |
| Fukuoka, Japan        | Green stepped terraces of ACROS Fukuoka                   |
| Guangzhou, China      | Twisting lattice of Canton Tower                          |
| Harbin, China         | Illuminated ice palace on a snowy bank                    |
| Hong Kong, China      | Peak Tram climbing past high-rise towers                  |
| Lhasa, China          | Potala Palace with stacked red and white walls            |
| Nagoya, Japan         | Golden roof ornaments on Nagoya Castle                    |
| Novosibirsk, Russia   | Ob hydro station with a broad reservoir                   |
| Osaka, Japan          | Neon canal district with a giant illuminated crab         |
| Sapporo, Japan        | Odori Park TV tower with a glowing clock                  |
| Seoul, South Korea    | N Seoul Tower with a color-lit mast                       |
| Shanghai, China       | Oriental Pearl Tower with stacked pink spheres            |
| Shenzhen, China       | Electric bus depot with rows of charging arms             |
| Taipei, Taiwan        | Taipei 101 with stacked green tiers                       |
| Tokyo, Japan          | Tokyo Tower with an orange and white lattice              |
| Ulaanbaatar, Mongolia | District heating pipes between a plant and a ger district |
| Urumqi, China         | Wind farm sweeping across a mountain pass                 |
| Vladivostok, Russia   | Russky Bridge with tricolor stay cables                   |
| Wuhan, China          | Yangtze double-deck bridge with trains below traffic      |
| Xi'an, China          | City wall gate with a lit double roof                     |
| Yakutsk, Russia       | Raised heating mains crossing frozen ground               |

## Southeast Asia

| Map                         | Tile concept                                   |
| --------------------------- | ---------------------------------------------- |
| Bandar Seri Begawan, Brunei | Water village with solar roofs on stilts       |
| Bangkok, Thailand           | Chao Phraya electric ferry at a pagoda pier    |
| Cebu, Philippines           | Island crossing with twin cross-topped pylons  |
| Chiang Mai, Thailand        | Gold hilltop chedi among forested slopes       |
| Davao, Philippines          | Durian-shaped solar pavilion by the waterfront |
| Denpasar, Bali              | Balinese split gate framing a solar courtyard  |
| Hanoi, Vietnam              | Red footbridge to a small lake temple          |
| Ho Chi Minh City, Vietnam   | Bitexco tower with its projecting helipad      |
| Jakarta, Indonesia          | Monas crowned with a golden flame              |
| Kuala Lumpur, Malaysia      | Petronas Towers joined by a skybridge          |
| Manila, Philippines         | Jeepney charging stop under a solar canopy     |
| Medan, Indonesia            | Palm mill with a domed biogas digester         |
| Phnom Penh, Cambodia        | Independence Monument with a red lotus crown   |
| Singapore, Singapore        | Supertree Grove with solar crowns              |
| Surabaya, Indonesia         | Shark and crocodile sculpture by a river       |
| Vientiane, Laos             | Pha That Luang with a golden central spire     |
| Yangon, Myanmar             | Shwedagon Pagoda with a gleaming gold spire    |

## Oceania

| Map                            | Tile concept                                          |
| ------------------------------ | ----------------------------------------------------- |
| Adelaide, Australia            | Hillside vineyard with solar panels shading the vines |
| Alice Springs, Australia       | Red dirt solar array beside a satellite dish          |
| Auckland, New Zealand          | Sky Tower on a green volcanic cone                    |
| Brisbane, Australia            | Story Bridge with a violet-lit steel truss            |
| Canberra, Australia            | Parliament House flag mast rising from a grass roof   |
| Christchurch, New Zealand      | Red electric tram by a river bend                     |
| Darwin, Australia              | Harbor gas terminal with a long loading jetty         |
| Hobart, Australia              | Tasman Bridge with high concrete piers                |
| Honiara, Solomon Islands       | Island microgrid with a solar roof and battery hut    |
| Melbourne, Australia           | Green and gold electric tram at a city stop           |
| Noumea, New Caledonia          | Nickel smelter with a glowing furnace hall            |
| Papeete, French Polynesia      | Black sand coast with a solar catamaran dock          |
| Perth, Australia               | Swan River bell tower with a glass spire              |
| Port Moresby, Papua New Guinea | Stilt village with a floating solar dock              |
| Queenstown, New Zealand        | Skyline gondola above the lake                        |
| Suva, Fiji                     | Tropical hillside dam with a forested reservoir       |
| Sydney, Australia              | Opera House sails on a harbor point                   |
| Wellington, New Zealand        | Wind turbines on a green coastal ridge                |
