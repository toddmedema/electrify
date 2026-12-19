// Presentation only. These stories do not change what the scenario does or saves.
export const SCENARIO_EVENT_DETAILS: Readonly<
  Record<string, string | { body: string; forecast?: string }>
> = {
  "legacy:succession:1902":
    "The board wants the young grid to reach more homes and businesses without leaving existing customers short.",
  "legacy:succession:1922":
    "The board's priority this term is keeping electricity affordable as more customers come to depend on it.",
  "legacy:succession:1942":
    "As more households plug in, the board wants enough spare capacity to cover the busiest hours.",
  "legacy:succession:1962":
    "The utility can now trade with neighboring grids; helping customers use less power can also put off the need for new plants.",
  "legacy:succession:1982":
    "The board wants the utility to keep enough cash on hand to pay its bills when power gets scarce.",
  "legacy:succession:2002":
    "The board wants enough evening supply to serve customers after solar output drops.",
  "legacy:succession:2022":
    "The board wants to phase out the oldest oil units without leaving customers short of power.",
  "legacy:succession:2042":
    "The new term has one emissions budget, and every month of operation counts toward it.",
  "load:copperbelt-mines": {
    body: "Mines and processing plants in the Copperbelt need power even when other customers use less.",
    forecast:
      "Mines and processing plants in the Copperbelt will need power even when other customers use less.",
  },
  "load:manassas-data-centers": {
    body: "The server campus draws power overnight as well as at the city's usual peaks.",
    forecast:
      "The server campus will draw power overnight as well as at the city's usual peaks.",
  },
  "load:manassas-data-centers-phase-one": {
    body: "The first server buildings need power day and night, even before the full campus is online.",
    forecast:
      "The first server buildings will need power day and night, even before the full campus is online.",
  },
  "load:manassas-data-centers-phase-two": {
    body: "The remaining server buildings add overnight demand on top of what the first phase already draws.",
    forecast:
      "The remaining server buildings will add overnight demand on top of what the first phase already draws.",
  },
  "scenario-116-contract-change-2020":
    "The suppliers offered less power when the old terms came up for renewal.",
  "scenario-116-contract-expiry":
    "The original contracts ended on their own schedule.",
  "scenario-116-contract-reminder-2016":
    "Several suppliers' contracts come up for renewal at the same time.",
  "scenario-116-valley-supply-reduction-2017":
    "The smaller allotment was written into the original agreement.",
  "scenario-116-valley-supply-reminder-2013":
    "Buying Valley won't undo a cut that's already in its contract.",
  "scenario:111:wildfire-damage":
    "The fire crossed the plant site, leaving crews to check what they can keep running during repairs.",
  "scenario:111:wildfire-ignition":
    "Wind is carrying the fire southwest through the dry foothills north of Los Angeles.",
  "scenario:111:wildfire-repair":
    "Crews have finished the work and cleared the equipment to run again.",
  "story:100:carbon-fee-ratchet:published-ratchet":
    "State lawmakers set the start date to give utilities time to line up cleaner power.",
  "story:100:carbon-fee-ratchet:ratchet-onset": {
    body: "State law hits coal harder because it emits more per unit of power.",
    forecast:
      "A new state law ties the fee to emissions, which are higher for coal.",
  },
  "story:101:renewables-scale:bridge-contracts": {
    body: "Gas plant suppliers are cutting bids for new projects, not reopening signed contracts.",
    forecast: "The discount will come from lower bids on new gas plants.",
  },
  "story:101:renewables-scale:clean-tech-load": {
    body: "Manufacturers have switched on new factories, adding industrial load to the grid.",
    forecast:
      "Manufacturers will start drawing power as their new factories open.",
  },
  "story:101:renewables-scale:clean-tech-load-warning":
    "Manufacturers are getting their new production lines ready to switch on.",
  "story:101:renewables-scale:integration-review": {
    body: "Grid planners looked back at the factories' first year to see what covered demand when wind and solar fell short.",
    forecast:
      "Grid planners will check what backup was available when wind and solar fell short.",
  },
  "story:101:renewables-scale:manufacturing-warning":
    "Panel and turbine makers expect larger production runs to bring down prices on new orders.",
  "story:101:renewables-scale:procurement-step": {
    body: "Larger production runs have brought down the cost of making panels and turbines.",
    forecast:
      "Panel and turbine makers expect larger production runs to cut their costs.",
  },
  "story:102:coal-transition:aging-derate": {
    body: "Operators lowered boiler loads so worn equipment could stay in service during the overhaul.",
    forecast: "Utility engineers are preparing an overhaul of worn boilers.",
  },
  "story:102:coal-transition:aging-restoration": {
    body: "Maintenance crews finished the boiler overhaul, clearing the way for higher loads.",
    forecast: "Crews expect to finish the boiler overhaul.",
  },
  "story:102:coal-transition:aging-warning":
    "Engineers found worn boilers that need an overhaul before they can safely carry full loads again.",
  "story:102:coal-transition:compliance": {
    body: "State regulators are enforcing tighter limits on pollution from coal plants.",
    forecast:
      "State regulators are preparing tighter limits on pollution from coal plants.",
  },
  "story:102:coal-transition:compliance-warning":
    "State lawmakers passed a law tightening what coal plants can release into the air.",
  "story:102:coal-transition:successor-review": {
    body: "The board asked for a year of operating results to judge how well replacement power is serving customers.",
    forecast:
      "The board will check whether the shift away from coal is leaving the utility reliable and profitable.",
  },
  "story:103:shale-boom:freeze": {
    body: "Homes need gas for heat just as freezing conditions make it harder for plants to run.",
    forecast:
      "Homes will compete with power plants for gas just as freezing conditions threaten plant equipment.",
  },
  "story:103:shale-boom:freeze-recovery": {
    body: "The thaw takes pressure off the gas supply and lets plant equipment run normally again.",
    forecast:
      "The thaw should take pressure off the gas supply and let plant equipment run normally again.",
  },
  "story:103:shale-boom:freeze-warning":
    "Forecasters expect heating demand to strain the same gas supply that power plants rely on.",
  "story:103:shale-boom:normalization": {
    body: "With the local discount gone, a plant that looked cheap to run now has to make sense at ordinary fuel prices.",
    forecast:
      "A plant built around today's shale discount will still need to make sense at ordinary fuel prices.",
  },
  "story:103:shale-boom:regional-glut": {
    body: "New wells have brought more gas to the region than local buyers need.",
    forecast:
      "New wells are coming online faster than local buyers can take their gas.",
  },
  "story:103:shale-boom:regional-glut-warning":
    "Producers are bringing new shale wells online faster than local buyers can use the gas.",
  "story:104:hurricane-2008:landfall": {
    body: "Floodwater damaged plant equipment, and port operators paused deliveries while they checked the oil docks.",
    forecast:
      "Emergency planners are watching for floods that could reach both power plants and oil docks.",
  },
  "story:104:hurricane-2008:outlook":
    "Emergency planners warn that the same storm could reach power plants and the docks that supply them with oil.",
  "story:104:hurricane-2008:restoration": {
    body: "Utility crews finished the equipment repairs, and port operators cleared the docks to take deliveries again.",
    forecast:
      "Utility and port crews will check damaged equipment before plants and docks can reopen.",
  },
  "story:105:island-energy:cargo-restored": {
    body: "Fuel ships are back on schedule, so utilities no longer have to scramble for oil.",
    forecast: "The next fuel ship should end the scramble for oil.",
  },
  "story:105:island-energy:cargo-warning":
    "The island's oil plants depend on regular deliveries by ship, with little room for a delay.",
  "story:105:island-energy:local-energy-review": {
    body: "Grid planners checked whether dependence on fuel ships left customers short of power.",
    forecast:
      "Grid planners will check how dependence on fuel ships affects the island's ability to serve customers.",
  },
  "story:105:island-energy:oil-shock": {
    body: "The late ship leaves less oil to buy, but plant capacity hasn’t changed.",
    forecast:
      "A late ship will leave less oil for the island's power plants to buy until the next delivery.",
  },
  "story:105:island-energy:visitor-peak": {
    body: "Hotels have more rooms to cool, and there’s no neighboring grid to cover the extra load.",
    forecast:
      "Hotels will have more rooms to cool, and there’s no neighboring grid to cover the extra load.",
  },
  "story:105:island-energy:visitor-recovery": {
    body: "Hotels have fewer rooms to cool now that visitors are heading home.",
    forecast: "Hotels will have fewer rooms to cool as visitors head home.",
  },
  "story:105:island-energy:visitor-warning":
    "Hotels expect more guests, which means more rooms to cool and more services to run.",
  "story:106:data-center-boom:connection": {
    body: "The developers will help pay if the utility can serve the whole campus from day one.",
    forecast:
      "The developers need power around the clock and will ask for the whole campus to connect at once.",
  },
  "story:106:data-center-boom:connection:fast-track":
    "The campus will draw power overnight, so covering the daytime peak won’t be enough.",
  "story:106:data-center-boom:connection:phased":
    "The second phase buys time to build, but delays sales.",
  "story:107:texas-deep-freeze:thaw": {
    body: "The thaw frees up equipment and eases competition for gas.",
    forecast:
      "Warmer weather should ease the strain as homes turn down the heat.",
  },
  "story:107:texas-deep-freeze:uri": {
    body: "An Arctic front froze equipment as homes turned up the heat.",
    forecast: "An Arctic front is expected to reach Texas.",
  },
  "story:107:texas-deep-freeze:winterization": {
    body: "A retrofit can keep more of your fleet running, but it won’t lower the price you pay for gas.",
    forecast:
      "The utility can protect plant output ahead of the freeze, but heating demand and fuel prices will still rise.",
  },
  "story:107:texas-deep-freeze:winterization:standard":
    "Any plants you haven’t winterized will take the full cold-weather hit.",
  "story:107:texas-deep-freeze:winterization:winterize":
    "Crews are fitting cold-weather equipment so more of your fleet can keep running through the freeze.",
  "story:108:heatwave-drought:cooler-weather": {
    body: "Air conditioners are easing off, but cooler air doesn’t put water back behind a dam.",
    forecast:
      "Air conditioners should ease off before there’s time for reservoirs to refill.",
  },
  "story:108:heatwave-drought:heatwave-month-1": {
    body: "Low flows leave dams short of water, and warmer rivers make it harder to cool reactors.",
    forecast:
      "Low flows will limit dams, and warmer rivers will make it harder to cool reactors.",
  },
  "story:108:heatwave-drought:heatwave-month-2": {
    body: "Less water is flowing into reservoirs, so dams have less to draw on while customers keep their air conditioners running.",
    forecast:
      "Dams will have less water to draw on while customers keep their air conditioners running.",
  },
  "story:108:heatwave-drought:heatwave-month-3": {
    body: "Air conditioning is pushing demand highest just as drought leaves dams and reactors with the least room to help.",
    forecast:
      "Expect the biggest strain when air conditioners work hardest and drought limits the fleet most.",
  },
  "story:108:heatwave-drought:seasonal-warning":
    "Air conditioning will drive the peak just as low flows limit dams and warm rivers make it harder to cool reactors.",
  "story:110:nuclear-trip:contingency-review":
    "Grid planners want to know what can carry the load if the city loses its largest plant.",
  "story:110:nuclear-trip:trip":
    "The missing power isn’t just a peak-hour problem: the reactor was built to run around the clock.",
  "story:111:wildfire-intertie:outage": {
    body: "Fire damage makes it unsafe to send as much power along the northern route.",
    forecast:
      "Fire threatens the northern line; a second connection on the same route would face the same limit.",
  },
  "story:111:wildfire-intertie:readiness":
    "The northern line crosses fire-prone country; another connection on the same route won’t avoid the limit.",
  "story:111:wildfire-intertie:restored":
    "Repairs let the grid carry northern imports without the temporary restriction.",
  "story:113:load-shedding:availability-step-1": {
    body: "Years of wear are catching up with the coal fleet.",
    forecast:
      "Older coal units will need more time out of service for repairs.",
  },
  "story:113:load-shedding:availability-step-2": {
    body: "Diesel can cover some of the gap, but its price is rising.",
    forecast: "Another aging station may have to run below full power.",
  },
  "story:113:load-shedding:availability-step-3": {
    body: "Diesel is an even pricier fallback while coal repairs drag on.",
    forecast: "With repairs still behind, less coal power will be available.",
  },
  "story:113:load-shedding:availability-step-4": {
    body: "Diesel is getting more expensive just when the coal fleet has the least to spare.",
    forecast:
      "Years of breakdowns will leave the surviving coal units with the least to spare.",
  },
  "story:113:load-shedding:maintenance-backlog":
    "Aging coal stations are piling up repairs faster than crews can finish them.",
  "story:114:kariba-drought:poor-rains-forecast":
    "Lake Kariba stores the Zambezi's rainy-season runoff for the dry months.",
  "story:114:kariba-drought:reservoir-step-1": {
    body: "Weak rains upstream leave the Zambezi with less water to feed Lake Kariba.",
    forecast:
      "Weak rains upstream will leave less water in the Zambezi to feed Lake Kariba.",
  },
  "story:114:kariba-drought:reservoir-step-2": {
    body: "Copperbelt mines still need steady power, day and night.",
    forecast: "Copperbelt mines will still need steady power, day and night.",
  },
  "story:114:kariba-drought:reservoir-step-3": {
    body: "The remaining water has to last until the next rains.",
    forecast: "The remaining water may have to last until the next rains.",
  },
  "story:114:kariba-drought:reservoir-step-4": {
    body: "More water is coming down the Zambezi, but the lake will take time to refill.",
    forecast:
      "Even with better rain upstream, the lake will take time to refill.",
  },
  "story:115:delhi-summer:summer-outlook":
    "Air conditioning drives Delhi's peak in the pre-monsoon heat.",
  "story:115:delhi-summer:summer-peak-1": {
    body: "Homes and shops are running their air conditioners harder before the monsoon.",
    forecast:
      "Homes and shops will run their air conditioners harder before the monsoon.",
  },
  "story:115:delhi-summer:summer-peak-2": {
    body: "Power stations have a harder time getting rid of waste heat when it's this hot.",
    forecast:
      "Power stations will have a harder time getting rid of waste heat.",
  },
  "story:115:delhi-summer:summer-peak-3": {
    body: "The heat is hardest on power stations at the same time customers need cooling.",
    forecast:
      "The heat will be hardest on power stations when customers need cooling most.",
  },
  "story:115:delhi-summer:summer-peak-4": {
    body: "Delhi is still waiting for the monsoon to bring cooler weather.",
    forecast: "Delhi may have to wait until the monsoon for cooler weather.",
  },
  "story:117:legacy-generation-1:first-growth": {
    body: "More San Francisco homes and shops are wiring up to the city's first grid.",
    forecast:
      "More San Francisco homes and shops will connect to the city's first grid.",
  },
  "story:117:legacy-generation-1:hydro-era-growth": {
    body: "River power can serve the new customers without buying more coal.",
    forecast:
      "River power could serve the new customers without buying more coal.",
  },
  "story:117:legacy-generation-1:hydro-opportunity": {
    body: "The river can supply power without a coal delivery.",
    forecast: "River power won't need a coal delivery.",
  },
  "story:118:legacy-generation-2:growth-first-decade": {
    body: "Electric service is reaching more homes and shops.",
    forecast: "Electric service will reach more homes and shops.",
  },
  "story:118:legacy-generation-2:growth-second-decade": {
    body: "Another wave of customers is hooking up to the same grid.",
    forecast: "Another wave of customers will hook up to the same grid.",
  },
  "story:119:legacy-generation-3:affordable-growth-one": {
    body: "More households rely on the utility, so the board is watching their bills as well as supply.",
    forecast: "The board will watch household bills as closely as supply.",
  },
  "story:119:legacy-generation-3:affordable-growth-two": {
    body: "The board still wants bills kept affordable as the grid expands.",
    forecast:
      "The board will still expect affordable bills as the grid expands.",
  },
  "story:120:legacy-generation-4:growth-first-decade": {
    body: "More households are getting electric service for the first time.",
    forecast: "More households will get electric service for the first time.",
  },
  "story:120:legacy-generation-4:growth-second-decade": {
    body: "Households are using electricity for more of their daily needs.",
    forecast:
      "Households will rely on electricity for more of their daily needs.",
  },
  "story:121:legacy-generation-5:oil-shock-1973":
    "Higher oil costs make every MWh you can save more valuable.",
  "story:121:legacy-generation-5:oil-shock-1979":
    "Utilities still leaning on oil will feel the increase most.",
  "story:122:legacy-generation-6:regional-squeeze": {
    body: "Neighboring grids need more of their own power.",
    forecast: "Neighboring grids will have less power to spare.",
  },
  "story:122:legacy-generation-6:regional-squeeze:end":
    "Neighboring grids have power to spare again.",
  "story:123:legacy-generation-7:bootleg-fire": {
    body: "The Bootleg Fire cut capacity on the northern route.",
    forecast: "The Bootleg Fire will strain the northern route.",
  },
  "story:123:legacy-generation-7:bootleg-fire:end":
    "The northern route is clear to carry its usual load.",
  "story:123:legacy-generation-7:clean-era-growth": {
    body: "More customers need power even after solar output drops.",
    forecast: "The growing customer base will still need power after sunset.",
  },
  "story:124:legacy-generation-8:aging-oil": {
    body: "Years of wear make the oldest units less dependable for reserve power.",
    forecast: "Wear will leave older units with less power in reserve.",
  },
  "story:124:legacy-generation-8:electrification-first": {
    body: "Customers are shifting more of their energy use onto the grid.",
    forecast: "Customers will shift more of their energy use onto the grid.",
  },
  "story:124:legacy-generation-8:electrification-second": {
    body: "Electricity is taking over jobs customers used to fuel directly.",
    forecast:
      "Electricity will take over more jobs customers used to fuel directly.",
  },
  "story:125:legacy-generation-9:future-growth-one": {
    body: "The new term's first demand jump tests the grid the board handed you.",
    forecast:
      "The first demand jump will test the inherited fleet and imports.",
  },
  "story:125:legacy-generation-9:future-growth-two": {
    body: "The extra load will be hardest to serve at the busiest hours.",
    forecast: "The next demand jump will test what the grid has in reserve.",
  },
  "story:125:legacy-generation-9:inherited-aging-oil":
    "The handover didn't restore the capacity those old units lost.",
  "story:126:chernobyl-recovery:disaster": {
    body: "Replacement power has to come from outside the site.",
    forecast: "Replacement power will have to come from outside the site.",
  },
  "story:126:chernobyl-recovery:unit-one-returns": {
    body: "The first restart doesn't end the cleanup bill.",
    forecast: "The first restart won't end the cleanup bill.",
  },
  "story:126:chernobyl-recovery:unit-three-returns": {
    body: "The site can supply more power, but the utility still has to pay for cleanup.",
    forecast: "Restoring the surviving reactors won't end the cleanup bill.",
  },
  "story:126:chernobyl-recovery:unit-two-returns": {
    body: "The restart gives the region another option besides running its coal and oil plants.",
    forecast:
      "The restart will give the region another option besides running its coal and oil plants.",
  },
  "story:5:forecasting-tutorial:august-heat-wave": {
    body: "Bay Area customers are turning up their air conditioning.",
    forecast:
      "Bay Area customers will turn up their air conditioning as temperatures climb.",
  },
  "utility:purchase:Champlain Electric:2020": {
    body: "Two inherited contracts came up for renewal together.",
    forecast: "Two inherited contracts will come up for renewal together.",
  },
  "utility:purchase:Champlain Electric:2025": {
    body: "New trades don't inherit the old contract's end date.",
    forecast: "New trades won't inherit the old contract's end date.",
  },
  "utility:purchase:Ridge Electric:2020": {
    body: "The supplier set aside less power for Ridge under the renewed terms.",
    forecast:
      "The supplier will reserve less power for Ridge under the renewed terms.",
  },
  "utility:purchase:Ridge Electric:2025": {
    body: "The old agreement didn't renew automatically.",
    forecast: "The old agreement won't renew automatically.",
  },
  "utility:purchase:Valley Electric:2017": {
    body: "The smaller allotment was written into the original agreement.",
    forecast: "Buying Valley won't undo the cut in its original agreement.",
  },
  "utility:purchase:Valley Electric:2020": {
    body: "The renewed agreement guarantees less power from Québec.",
    forecast: "The renewed agreement will guarantee less power from Québec.",
  },
  "utility:purchase:Valley Electric:2025": {
    body: "Trades you sign keep their own end dates.",
    forecast: "Any trades you sign will keep their own end dates.",
  },
};
