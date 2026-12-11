# Regional land values

A facility needs a parcel as well as construction. The regional land model prices usable acres
in 2023 US dollars. The game's cost index converts the result into the run's dollars. City
terrain uses industrial or developable land values and open terrain uses the lower cost of a
site outside the built-up area.

Build reviews show the local parcel charge, calculated from the facility's acreage and the
site's land price. The charge is added to the existing technology benchmarks. Some source
benchmarks already include a reference parcel or lease in their aggregate costs, so the
construction model retains that baseline overlap. Capacity expansions pay for the difference
between their current and proposed acreages.

The estimates describe a buildable site on a regional hex. Individual asking prices and
transactions depend on parcel size, improvements, zoning, utility access and environmental
liabilities. A 2023-dollar value of $1 million for Los Angeles is a conservative game input.
Los Angeles County industrial land comparables in the 2024 Los Cerritos appraisal exceed $3
million per acre, including a $3.705 million sale of 1.20 acres in Gardena in 2021. [Los Cerritos
Wetlands Authority appraisal, pages 99–100](https://intoloscerritoswetlands.org/wp-content/uploads/2025/11/TDG-2024-040-Los-Cerritos-Wetlands.pdf#page=100)

## Developing the current price estimates

Where a direct market reference exists, a rounded model value reflects a broadly usable parcel
in the metro area. The table records the evidence used to set those values. Conversions use
4,046.86 m², 0.404686 hectares or 43,560 square feet per acre, annual market exchange rates for
local currency and U.S. CPI-U to compare observation years. The modeled values are rounded
calibrations. [Federal Reserve annual exchange rates](https://www.federalreserve.gov/releases/g5a/),
[BLS annual CPI-U](https://www.bls.gov/regions/mid-atlantic/data/ConsumerPriceIndexAnnualandSemiAnnual_Table.htm)

| Location              | Observation                                                                                                                                         | What it measures                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New York              | 2024 estimate of $9–15M/acre across NYC outside Staten Island, $0.9–1.5M/acre on Staten Island. A 2024 Brooklyn land sale closed at about $3M/acre. | Utility siting appraisal and industrial land sales. [JLL for NYISO](https://www.nyiso.com/documents/20142/44660396/TigerGenCo-New-York-City%20M-Zoned-Land-Value-Analysis.pdf#page=22)                                                                                                                                                                                                                                                                                                                   |
| San Francisco         | $70.1M for a 25.8-acre Fremont industrial redevelopment site in Q1 2026.                                                                            | Bay Area land sale, metro proxy. [Cushman & Wakefield](https://assets.cushmanwakefield.com/-/media/cw/marketbeat-pdfs/2026/q1/us-reports/industrial/east-bay-oakland_americas_marketbeat_industrial_q12026.pdf?rev=f14d5b5aa6824c97ac53f83d179452ec#page=2)                                                                                                                                                                                                                                              |
| Pittsburgh            | $92,595/acre for a 2021 comparable in Findlay Industrial Park.                                                                                      | Government appraisal sale comparable. [Pennsylvania DGS](https://www.pa.gov/content/dam/copapwp-pagov/en/dgs/documents/realestate/documents/sci-pittsburgh-lfs-docs/appendix%20i_mai%20certified%20real%20estate%20appraisal.pdf#page=138)                                                                                                                                                                                                                                                               |
| Honolulu              | Industrial parcels were marketed at $37–38.50/ft² in West Oahu.                                                                                     | Vacant industrial asking prices. [Hawaii DLNR](https://files.hawaii.gov/dlnr/ld/2022/east-kapolei/East%20Kapolei%20MP%20Final%20Revised%20with%20Append.pdf#page=83)                                                                                                                                                                                                                                                                                                                                     |
| San Juan              | Industrial land on eastern Puerto Rico was marketed at $50–150k per cuerda in 2014.                                                                 | Government appraisal's regional asking prices, a proxy for the metro. [Puerto Rico government appraisal](https://docs.pr.gov/files/RooseveltRoads/2023/RFP/Exhibits/2023-002/EXHIBIT%20G-2_Appraisal%20Report.pdf#page=67)                                                                                                                                                                                                                                                                               |
| Manassas              | Recent land sales in Prince William County reached $3.09M/acre in 2023 and $3.82M/acre in 2024.                                                     | Specialized data center zoning commands a premium. The model uses a lower rate for ordinary industrial land. [Prince William County assessment report](https://www.pwcva.gov/assets/2025-06/Prince%20William%20County%202024%20Data%20Center%20Revenue%20Report.pdf#page=15)                                                                                                                                                                                                                             |
| Austin                | The city approved $87M for a 107-acre campus in 2024, including improvements. Vacant industrial listings average about $338k/acre.                  | Improved acquisition as an upper reference and a small sample of vacant asking prices. [City of Austin](https://www.austintexas.gov/communications/news/austin-city-council-approves-87-million-purchase-tokyo-electron-headquarters), [Austin industrial listings](https://www.landsearch.com/industrial/austin-tx)                                                                                                                                                                                     |
| Burlington            | Serviced St. Albans industrial park plots marketed at $95k/acre.                                                                                    | Northwest Vermont vacant industrial asking price, a proxy for the metro. [Park listing](https://www.coldwellbanker.com/vt/fairfax-town/2-benoit-dr/lid-P00800000H1psC4MRdyDlIVIvF3lFJ9uV7sDGaJ0)                                                                                                                                                                                                                                                                                                         |
| London and Manchester | 2023 industrial valuations of £8.5–26M/ha at ten London sites and £1M/ha for Manchester.                                                            | Government appraisal workbook, Industrial sheet. [MHCLG](https://www.gov.uk/government/publications/land-value-estimates-for-policy-appraisal-2023)                                                                                                                                                                                                                                                                                                                                                      |
| Madrid                | €25.5M for 300,000 m² of logistics land at Meco in 2022.                                                                                            | Metro fringe industrial sale. [Ampervia market case study](https://ampervia.com/case-studies/meco-madrid-powered-land/)                                                                                                                                                                                                                                                                                                                                                                                  |
| Paris                 | Periphery logistics land values differ substantially between the inner and outer rings.                                                             | 2020 market references in a planning study. [Institut Paris Region, freight and logistics report](https://www.institutparisregion.fr/fileadmin/NewEtudes/000pack2/Etude_2735/2021-Fret_et_Logistique_Diagnostic_Rapport_final-2.pdf#page=32)                                                                                                                                                                                                                                                             |
| Kyiv                  | The First Kyiv Machine-Building Plant sold for UAH 1.429B in 2021.                                                                                  | A central industrial site with 35 hectares and structures, used as an upper reference. [State Property Fund of Ukraine](https://privatization.gov.ua/en/2021/10/27/large-scale-privatization-took-place-the-auction-for-the-privatization-of-the-bilshovyk-plant-was-successfully-completed-with-the-result-of-uah-1-429-017-000/), [site details](https://privatization.gov.ua/wp-content/uploads/2020/07/First-Kyiv-machine-building-plant-teaser.pdf#page=3)                                          |
| Johannesburg          | Industrial land at R1,212/m² in H1 2026.                                                                                                            | Local market data. [CBRE Excellerate](https://cbreexcellerate.com/wp-content/themes/excellerate-cbre/assets/img/articles/h1-2026-industrial-market-overview-reports/south-africa-industrial-market-overview-h1-2026.pdf#page=9)                                                                                                                                                                                                                                                                          |
| Lusaka                | Serviced Lusaka Roma Park commercial plots at $100–110/m².                                                                                          | Developer asking price for marketed special-economic-zone plots. [Roma Park Properties](https://www.romaparkproperties.com/pages/news-media-posts/the-global-investors-playbook-how-to-scale-a-business-in-lusakas-mfez.html)                                                                                                                                                                                                                                                                            |
| Asia-Pacific markets  | Published prices by submarket vary from about $100/m² in outlying industrial areas to several thousand US dollars/m² in land-scarce cities.         | Data center siting clusters can include an infrastructure and scarcity premium. The game uses lower values for regular industrial parcels and long-term site rights. [Cushman & Wakefield, pages 9–11](https://assets.cushmanwakefield.com/-/media/cw/apac/vietnam/insights/2025/apac-data-centre-construction-cost-guide-2025-vnm_v2.pdf#page=9), [regional industrial comparison, page 10](https://assets.cushmanwakefield.com/-/media/cw/apac/common/insights/the-rise-and-rise-of-asean.pdf#page=10) |

For catalogue locations without a priced market reference, 2023 US GDP per person corresponds
to $260,000 per built-up acre. The formula adds $25,000 to $235,000 scaled by the ratio of local
to U.S. nominal GDP per person raised to 0.45. That exponent is a game calibration that moderates
country income differences. Cities sharing an economy also share the proxy price. The map's
urban limits distinguish that price from open land.

Typical open land starts at $3,000–8,000/acre depending on region. Benchmarks for the range
include average U.S. farmland, EU arable land and a Texas generation-site assumption. [USDA
NASS](https://www.nass.usda.gov/Publications/Todays_Reports/reports/land0825.pdf#page=4),
[Eurostat](https://ec.europa.eu/eurostat/web/products-eurostat-news/w/ddn-20260128-2), [ERCOT
cost of new entry, page 28](https://www.brattle.com/wp-content/uploads/2024/08/ERCOT-CONE-for-2026.pdf#page=28)

## History and forecasts

The historical multiplier is the square root of each economy's real GDP per person relative to
its 2023 baseline. Interpolation between sampled years makes the game price vary by year. The
square-root response is a modeling choice. Historical research documents a relationship between
land prices and income alongside sizable differences among periods and countries. Actual land
cycles can diverge a great deal from this proxy. Before the earliest observation, the first
available observation supplies the level. After 2023 real land prices hold at their 2023 level,
with projected nominal inflation supplied by the game economy. [Davis and Heathcote, Federal
Reserve Board](https://www.federalreserve.gov/Pubs/feds/2004/200437/200437abs.html),
[Knoll, Schularick and Steger, AER](https://pubs.aeaweb.org/doi/10.1257/aer.20150501)

The generated table covers all 286 weather locations in 134 economies, with separate data for San
Juan and Hong Kong. Each economy row records its nominal sample year or substitute and its real
income source. Missing years use the nearest reported year. Cuba's modern level uses a region
median and Taiwan uses its statistical office for the modern level and regional peer data for
the historic curve. [World Bank current USD GDP/person](https://data.worldbank.org/indicator/NY.GDP.PCAP.CD),
[World Bank real GDP/person](https://data.worldbank.org/indicator/NY.GDP.PCAP.KD), [Taiwan
DGBAS](https://eng.stat.gov.tw/News_Content.aspx?n=2578&s=235628)

## Refresh the input table

Download the full World Bank responses. The World Development Indicators inputs are CC BY 4.0.
Downloads from the API can change after revisions. Use the same snapshots to reproduce exact
historical inputs.

```sh
curl -fsSL 'https://api.worldbank.org/v2/country/all/indicator/NY.GDP.PCAP.CD?date=2022:2025&format=json&per_page=2000' -o nominal.json
curl -fsSL 'https://api.worldbank.org/v2/country/all/indicator/NY.GDP.PCAP.KD?date=1960:2025&format=json&per_page=20000' -o real.json
python3 scripts/generate-regional-land.py nominal.json real.json
npx prettier --write src/data/RegionalLandInputs.json
```
