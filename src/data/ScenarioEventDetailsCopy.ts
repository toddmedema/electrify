// Presentation only. These stories do not change what the scenario does or saves.
export const SCENARIO_EVENT_DETAILS: Readonly<
  Record<string, string | { body: string; forecast?: string }>
> = {
  "legacy:succession:1902":
    "The board hands the new CEO the grid the first term built. The next job is to bring more customers onto it without leaving them short of power.",
  "legacy:succession:1922":
    "The new CEO takes over the same grid and customer base. This term puts the price customers pay for electricity front and center.",
  "legacy:succession:1942":
    "The utility keeps its plants and customers as the new CEO takes over. The next job is to keep enough power in reserve as more households rely on the grid.",
  "legacy:succession:1962":
    "The board hands over a grid that can now trade with its neighbors. Saving electricity in homes and businesses is another way to meet demand without building more plants.",
  "legacy:succession:1982":
    "The new CEO inherits the utility’s plants and commitments. This term puts a premium on keeping enough cash to pay the bills when power is scarce.",
  "legacy:succession:2002":
    "The new CEO takes over a grid where the timing of supply matters as much as the total. Make sure there’s enough power after the sun goes down.",
  "legacy:succession:2022":
    "The new CEO inherits the company’s fleet, including any old oil equipment still on the books. The handover gives you time to replace those units without leaving customers short.",
  "legacy:succession:2042":
    "The CEO takes over the same grid, but this term has one emissions budget from start to finish. Every month of operation counts toward it.",
  "load:copperbelt-mines": {
    body: "The Copperbelt's mines and processing plants run nearly around the clock. They need a steady supply even when other customers use less power.",
    forecast:
      "The Copperbelt's mines and processing plants will need a steady supply even when other customers use less power.",
  },
  "load:manassas-data-centers": {
    body: "The new campus will draw power around the clock, not just at the usual peaks. Make sure the grid can meet that demand overnight too.",
    forecast:
      "The new campus will draw power overnight as well as during the usual peaks.",
  },
  "load:manassas-data-centers-phase-one": {
    body: "The first phase starts drawing power around the clock. There’s still time to prepare for the rest of the campus.",
    forecast:
      "The first group of data centers will be ready to connect before the rest of the campus.",
  },
  "load:manassas-data-centers-phase-two": {
    body: "The rest of the campus joins the grid. It will add a second round of around-the-clock demand on top of the first.",
    forecast:
      "The rest of the campus will add its own around-the-clock load beside the first phase.",
  },
  "scenario-116-contract-change-2020":
    "The old purchase terms rolled off at renewal. Champlain no longer buys nuclear power under its original agreement, and the suppliers' renewed terms reserve less power for the utilities that still have those contracts.",
  "scenario-116-contract-expiry":
    "The remaining agreements signed before your term reached their end dates. Only new agreements the utility signed in time can still deliver from those suppliers.",
  "scenario-116-contract-reminder-2016":
    "Several older supply agreements reach their renewal dates together. The sellers won't carry the full original allotments into the new terms.",
  "scenario-116-valley-supply-reduction-2017":
    "The scheduled step-down in Valley Electric's contract has taken effect. The utility can still buy from the same seller, but the smaller allotment is all the contract guarantees.",
  "scenario-116-valley-supply-reminder-2013":
    "Valley Electric's purchase agreement gives the seller the right to step down deliveries on a set date. If you own Valley, the contract you're inheriting already has a smaller allotment on the calendar.",
  "scenario:111:wildfire-damage":
    "The fire front crossed the plant site. Crews can keep part of the facility running while they check and repair the damage.",
  "scenario:111:wildfire-ignition":
    "Wind is carrying the fire southwest through the dry foothills north of Los Angeles. The same area includes part of the northern supply route.",
  "scenario:111:wildfire-repair":
    "Crews completed the repairs and cleared the plant to return to full service.",
  "story:100:carbon-fee-ratchet:published-ratchet": {
    body: "State lawmakers passed a law raising the fee utilities pay for carbon emissions. The delay gives power companies time to line up cleaner supply before the higher fee takes effect.",
    forecast:
      "The state has set a schedule for higher carbon fees. The next notice gives utilities time to plan around the increase.",
  },
  "story:100:carbon-fee-ratchet:ratchet-onset": {
    body: "The state's higher carbon fee is now in force. Coal plants pay more per unit of electricity than gas plants because they emit more.",
    forecast:
      "State law sets a higher charge for each tonne of carbon emitted. Coal will pay more per unit of power than gas because it emits more.",
  },
  "story:101:renewables-scale:bridge-contracts": {
    body: "Gas plant suppliers are cutting bids for new projects through the end of your term. It's a cheaper way to add capacity now, but contracts you've already signed keep their price.",
    forecast:
      "Gas plant suppliers are preparing lower bids, giving you a cheaper way to add capacity in the near term.",
  },
  "story:101:renewables-scale:clean-tech-load": {
    body: "New factories are drawing power from the grid. Make sure your fleet can cover the extra demand through December 2013.",
    forecast:
      "The factories will add a new source of demand alongside the power your existing customers use.",
  },
  "story:101:renewables-scale:clean-tech-load-warning":
    "Manufacturers are preparing to open new factories. Plan to serve the extra load in 2012 and 2013.",
  "story:101:renewables-scale:integration-review": {
    body: "Grid planners looked back at the factories' first year on the grid. The review shows how much demand wind and solar covered and what backup you had when they fell short.",
    forecast:
      "Grid planners will look at what clean generation supplied and whether the fleet had backup when it was needed.",
  },
  "story:101:renewables-scale:manufacturing-warning":
    "Solar and wind equipment makers expect larger production runs to cut costs. If your grid can wait until January 2009, new orders will be cheaper.",
  "story:101:renewables-scale:procurement-step": {
    body: "Panel and turbine makers have brought their costs down. You can now add solar or wind for less through the end of your term.",
    forecast:
      "As panel and turbine makers scale up production, waiting to order could make new projects cheaper.",
  },
  "story:102:coal-transition:aging-derate": {
    body: "Plant operators lowered boiler loads so worn equipment could stay in service during the overhaul.",
    forecast:
      "Utility engineers are planning an overhaul of worn boiler equipment.",
  },
  "story:102:coal-transition:aging-restoration": {
    body: "Maintenance crews finished the boiler work, and operators cleared the plants to return to full output.",
    forecast:
      "Utility crews expect to finish the boiler overhaul and clear the plants to run normally.",
  },
  "story:102:coal-transition:aging-warning":
    "Utility engineers found worn boiler equipment at older coal plants. They want to cap output until crews can overhaul it.",
  "story:102:coal-transition:compliance": {
    body: "State regulators are enforcing the new air pollution law. Coal plants must run pollution controls and stay within tighter emissions limits.",
    forecast:
      "State regulators are preparing stricter rules to cut pollution from coal plants.",
  },
  "story:102:coal-transition:compliance-warning":
    "Pennsylvania lawmakers passed a law to cut air pollution from coal plants.",
  "story:102:coal-transition:successor-review": {
    body: "Your board asked for a year of operating results to see how the shift away from coal is going.",
    forecast:
      "The board plans to look at how much power still comes from coal and whether the grid is reliable and profitable.",
  },
  "story:103:shale-boom:freeze": {
    body: "The cold cuts what gas plants can deliver while fuel gets more expensive than it was before the freeze. Cheap gas is no help if the plants can’t supply the grid.",
    forecast:
      "Heating demand will compete for gas just as the cold limits what gas plants can produce.",
  },
  "story:103:shale-boom:freeze-recovery": {
    body: "Gas plants can run at full output again as the cold eases. The regional discount is back, but the freeze showed what relying on one fuel can cost.",
    forecast:
      "As the cold eases, gas plants are expected to regain output and the regional fuel discount should return.",
  },
  "story:103:shale-boom:freeze-warning": {
    body: "A cold snap could tighten gas supply just as gas-fired plants lose output. Check what other plants can carry if gas falls short.",
    forecast:
      "Forecasters are watching a cold snap that could strain the same gas supplies power plants rely on.",
  },
  "story:103:shale-boom:normalization": {
    body: "The region no longer gets a shale discount. The review shows how much power came from gas and how much demand the grid met.",
    forecast:
      "Utilities should not count on the local shale discount lasting. Long-lived plants need to make sense at ordinary fuel prices, too.",
  },
  "story:103:shale-boom:regional-glut": {
    body: "Nearby producers now have more gas than local buyers need, so the region pays less than the national market. A cheaper month doesn’t make a plant a safe bet for decades.",
    forecast:
      "As more shale wells come online, regional buyers can expect gas to cost less than in the national market.",
  },
  "story:103:shale-boom:regional-glut-warning": {
    body: "Shale producers are adding supply faster than local buyers can use it. Gas could get cheaper well before any new plant pays for itself.",
    forecast:
      "Producers are bringing new shale wells online faster than local buyers can use the gas.",
  },
  "story:104:hurricane-2008:landfall": {
    body: "Floodwater damaged plant equipment. Port operators suspended oil deliveries while they checked the docks for damage.",
    forecast:
      "Emergency planners are watching for flooding at power plants and disruptions at oil docks.",
  },
  "story:104:hurricane-2008:outlook":
    "Puerto Rico's emergency planners warned that one storm could damage both power plants and the docks that take oil deliveries.",
  "story:104:hurricane-2008:restoration": {
    body: "Utility crews repaired the damaged plant equipment, and port operators reopened the oil docks.",
    forecast:
      "Utility and port crews are preparing to inspect equipment and reopen oil docks once they're safe.",
  },
  "story:105:island-energy:cargo-restored": {
    body: "Fuel ships are arriving on schedule again. Oil plants can buy their fuel at the usual price.",
    forecast:
      "The next oil delivery should take the pressure off local fuel prices.",
  },
  "story:105:island-energy:cargo-warning": {
    body: "The island relies on ships to fuel its oil plants. If a delivery slips, local generation or stored power can reduce how much expensive oil you need.",
    forecast:
      "The island's oil plants rely on regular deliveries by ship. A delay would push up the cost of fuel.",
  },
  "story:105:island-energy:local-energy-review": {
    body: "The fuel delay made it clear how much the island depends on shipments. This review separates that reliance from how reliably the grid served its customers.",
    forecast:
      "The review will look at how much the grid relied on shipped fuel and how reliably it served customers.",
  },
  "story:105:island-energy:oil-shock": {
    body: "The fuel ship is late, so utilities pay more for the oil they need to keep plants running. The delay raises the cost of power, not the plants’ output limit.",
    forecast:
      "A late fuel shipment will leave less oil on the island until the next delivery.",
  },
  "story:105:island-energy:visitor-peak": {
    body: "Busy hotels and businesses are using more power. The island has no neighboring grid to call on if its own plants can’t keep up.",
    forecast:
      "Hotels and visitor businesses will need more electricity. The island can't count on a neighboring grid to cover the peak.",
  },
  "story:105:island-energy:visitor-recovery": {
    body: "Fewer visitors means fewer rooms to cool. The island’s electricity use returns to normal.",
    forecast:
      "As visitors leave, hotels and businesses should need less power.",
  },
  "story:105:island-energy:visitor-warning": {
    body: "Hotels and other businesses expect more guests, which means more rooms to cool and more services to run. Plan for the extra demand before visitors arrive.",
    forecast:
      "Hotels are preparing for a busier season, when more rooms and businesses will need cooling.",
  },
  "story:106:data-center-boom:connection": {
    body: "The developers want firm power day and night. Their offer helps pay for the connection, but only if the whole campus comes online at once.",
    forecast:
      "The developers want a firm power commitment for the whole campus. The utility can ask for a staggered connection instead.",
  },
  "story:106:data-center-boom:connection:fast-track":
    "The developers help pay upfront. The utility takes on the whole campus load at once, so new capacity has to be ready on time.",
  "story:106:data-center-boom:connection:phased":
    "The utility sets a staggered connection schedule. That buys time to build capacity, but delays sales from the second phase.",
  "story:107:texas-deep-freeze:thaw": {
    body: "As temperatures rise, equipment can run normally again and pressure on gas supplies eases. The reliability report shows how the grid held up during the freeze.",
    forecast:
      "As temperatures rise, frozen equipment can come back into service and gas supplies should ease.",
  },
  "story:107:texas-deep-freeze:uri": {
    body: "Homes need more heat just as cold disables or slows generating equipment. Winterized plants lose less output, but still face the same gas prices.",
    forecast:
      "Homes will need more heat just as freezing conditions make it harder for some plants to run.",
  },
  "story:107:texas-deep-freeze:winterization": {
    body: "Heating demand will rise just as frozen equipment cuts supply. Retrofitting protects plant output, but it won’t ease gas prices or demand.",
    forecast:
      "The utility can prepare its plants for freezing weather, but winterization won't lower heating demand or the price of gas.",
  },
  "story:107:texas-deep-freeze:winterization:standard":
    "The utility keeps its construction funds available. Plants already winterized keep their protection; the rest won’t get this round of upgrades.",
  "story:107:texas-deep-freeze:winterization:winterize":
    "Crews start fitting cold-weather equipment to the remaining eligible plants. Those plants will lose less output in the freeze.",
  "story:108:heatwave-drought:cooler-weather": {
    body: "Homes and businesses don't need as much cooling now. Lower demand gives your grid some room, but it won't refill the reservoirs.",
    forecast:
      "Homes and businesses should need less cooling before the rivers have had time to refill the reservoirs.",
  },
  "story:108:heatwave-drought:heatwave-month-1": {
    body: "Air conditioners are pushing up demand across Madrid. Dams have less water to release, and reactors can't cool as effectively in warmer rivers.",
    forecast:
      "Madrid's air conditioners will draw more power as dams lose water and warm rivers limit reactor cooling.",
  },
  "story:108:heatwave-drought:heatwave-month-2": {
    body: "Rivers are dropping while homes and businesses need more cooling. You'll have less hydro and nuclear power to meet a higher peak.",
    forecast:
      "Dams and reactors will have less help from the rivers just as customers need more cooling.",
  },
  "story:108:heatwave-drought:heatwave-month-3": {
    body: "At the hottest point of the summer, customers need the most cooling while dams and reactors have the least to give. This is the month your other sources need to cover the biggest gap.",
    forecast:
      "Plan for the tightest gap of the summer, when people will need the most cooling and drought will leave the fleet with the least water.",
  },
  "story:108:heatwave-drought:seasonal-warning":
    "Forecasters expect a hot, dry summer across Spain. Air conditioners will need more power just as low reservoirs and warm rivers limit what dams and reactors can deliver.",
  "story:110:nuclear-trip:contingency-review":
    "Grid planners flagged how much of the city's power comes from one reactor. They're checking what could cover a sudden outage.",
  "story:110:nuclear-trip:trip":
    "The reactor shut itself down after it detected a fault. France's nuclear regulator is keeping it offline until operators can show it's safe to restart.",
  "story:111:wildfire-intertie:outage": {
    body: "Fire damaged equipment along the northern power line. Grid operators restricted what the surviving equipment could safely carry.",
    forecast:
      "Grid operators have flagged the northern power line as vulnerable to wildfire.",
  },
  "story:111:wildfire-intertie:readiness":
    "Utility planners flagged a stretch of the northern power line that crosses fire-prone hills. There isn't another line in that corridor that can carry the same load.",
  "story:111:wildfire-intertie:restored":
    "Line crews replaced the damaged equipment and tested the route before grid operators lifted the restriction.",
  "story:113:load-shedding:availability-step-1": {
    body: "Coal units are breaking down faster than crews can put them back in service. You'll need more power from other sources to cover demand.",
    forecast:
      "Maintenance crews are falling behind at aging coal stations, so the grid will need more power from other sources.",
  },
  "story:113:load-shedding:availability-step-2": {
    body: "Operators have had to limit another coal station's output. Diesel can help cover the gap, but buying its fuel is getting more expensive.",
    forecast:
      "Operators facing more trouble at another coal station expect to limit its output.",
  },
  "story:113:load-shedding:availability-step-3": {
    body: "Repairs still haven't caught up across the coal fleet. If you're covering the shortfall with diesel, you're buying more of a fuel that's getting pricier.",
    forecast:
      "With repairs still lagging, the fleet is expected to have less coal power to fall back on.",
  },
  "story:113:load-shedding:availability-step-4": {
    body: "South Africa's aging coal stations can deliver less power than at any earlier point in the term. Your other sources have to carry more of the grid, with diesel an increasingly expensive fallback.",
    forecast:
      "As the coal fleet hits its lowest availability, other plants will have to carry more of the grid.",
  },
  "story:113:load-shedding:maintenance-backlog":
    "Maintenance crews can't clear the repair backlog at aging coal stations. Line up replacement power before those plants start delivering less.",
  "story:114:kariba-drought:poor-rains-forecast":
    "Forecasters warn that El Niño could bring weaker rains to the Zambezi basin. With Kariba supplying nearly all your power, another source would give you room to ride out a dry year.",
  "story:114:kariba-drought:reservoir-step-1": {
    body: "Less rain upstream means less water reaching Lake Kariba. The dam can deliver less power, and the reservoir isn't refilling as fast.",
    forecast:
      "Weak rains upstream are expected to leave Lake Kariba with less water to run its turbines.",
  },
  "story:114:kariba-drought:reservoir-step-2": {
    body: "Rain upstream still hasn't made up the shortfall. Kariba's turbines have less water to work with while the Copperbelt mines still need power around the clock.",
    forecast:
      "If the Zambezi stays low, Kariba will have less power to spare for customers like the Copperbelt mines.",
  },
  "story:114:kariba-drought:reservoir-step-3": {
    body: "Lake Kariba is near its operating minimum. At the dam's lowest output in this drought, your other sources have to cover more of the load.",
    forecast:
      "As the lake nears its operating minimum, other sources will have to cover more of the grid.",
  },
  "story:114:kariba-drought:reservoir-step-4": {
    body: "Rain in the Zambezi basin is sending more water to Kariba. The dam can supply more power as the lake starts to recover.",
    forecast:
      "Better rain upstream should send more water to Lake Kariba and give the turbines more to work with.",
  },
  "story:115:delhi-summer:summer-outlook":
    "Before the monsoon, Delhi's air conditioners draw more power as the heat cuts coal and gas output. Prepare for the hottest hours, when your grid will have the least supply to spare.",
  "story:115:delhi-summer:summer-peak-1": {
    body: "Delhi homes and shops are running air conditioners through the pre-monsoon heat. Coal and gas plants can't deliver as much just when customers need more.",
    forecast:
      "Before the monsoon, Delhi's air conditioners will draw more power as the heat limits what coal and gas stations can deliver.",
  },
  "story:115:delhi-summer:summer-peak-2": {
    body: "Air conditioners are working harder than last summer, and the heat is cutting further into coal and gas output. Last year's reserve has a bigger gap to cover.",
    forecast:
      "A hotter summer could leave last year's reserve covering a bigger gap between cooling demand and plant output.",
  },
  "story:115:delhi-summer:summer-peak-3": {
    body: "Delhi's cooling demand has set another peak, and the heat is squeezing power from coal and gas plants. Plan for less help from those plants during the hottest hours.",
    forecast:
      "Plan for another increase in cooling demand at the same hours when the heat is hardest on coal and gas stations.",
  },
  "story:115:delhi-summer:summer-peak-4": {
    body: "The monsoon hasn't brought relief yet, and cooling demand has reached a record. Coal and gas plants are at their tightest limits when Delhi needs the most power.",
    forecast:
      "If cooling demand reaches a record before the monsoon, Delhi will need more power while coal and gas plants are already stretched.",
  },
  "story:117:legacy-generation-1:first-growth": {
    body: "As more customers connect in San Francisco, the city needs more power from its first utility. Make sure the fleet can cover that growing demand.",
    forecast:
      "As more San Francisco customers connect, the city's first utility will need enough supply to serve them.",
  },
  "story:117:legacy-generation-1:hydro-era-growth": {
    body: "More customers are putting the city's growing grid to work. The river site gives you another way to cover demand without buying more coal.",
    forecast:
      "More customers will be drawing power from the city's young grid, giving the river site a bigger role if you build it.",
  },
  "story:117:legacy-generation-1:hydro-opportunity": {
    body: "A site on the river can now host a small hydro plant. It gives you a new source of power that doesn't need coal deliveries.",
    forecast:
      "A new river site will give the utility an option that doesn't depend on coal deliveries.",
  },
  "story:118:legacy-generation-2:growth-first-decade": {
    body: "More homes and shops are connecting as electric service spreads. The extra demand means your old supply plan may not cover the next few years.",
    forecast:
      "As electric service spreads to more homes and shops, the old fleet will have more customers to serve.",
  },
  "story:118:legacy-generation-2:growth-second-decade": {
    body: "A second wave of customers needs power from the same grid. You'll need more room to meet demand than you did in the last decade.",
    forecast:
      "A second wave of customers will need more from the grid than it supplied in the previous decade.",
  },
  "story:119:legacy-generation-3:affordable-growth-one": {
    body: "More customers are relying on the utility. Cover their growing demand without losing sight of what they pay for electricity.",
    forecast:
      "As more customers rely on the utility, it will have to serve more demand while keeping bills affordable.",
  },
  "story:119:legacy-generation-3:affordable-growth-two": {
    body: "The customer base is growing again. Keep enough power available without letting the cost of serving it push bills out of reach.",
    forecast:
      "Another increase in demand will test whether the utility can expand supply without pushing bills out of reach.",
  },
  "story:120:legacy-generation-4:growth-first-decade": {
    body: "More households are plugging in as access to electricity spreads. Leave room in the fleet for demand to grow.",
    forecast:
      "As access spreads to more households, the utility will need enough reserve to cover the extra demand.",
  },
  "story:120:legacy-generation-4:growth-second-decade": {
    body: "Electricity is becoming a bigger part of daily life in more homes. The grid needs enough supply to cover a second jump in demand.",
    forecast:
      "As electricity becomes a bigger part of daily life in more homes, the fleet will need to cover another jump in demand.",
  },
  "story:121:legacy-generation-5:oil-shock-1973":
    "The oil shock makes every MWh from oil-fired plants more expensive. Cutting demand through efficiency means buying less of that fuel.",
  "story:121:legacy-generation-5:oil-shock-1979":
    "Another oil shock has raised fuel bills for oil-fired power. The more your grid still depends on oil, the harder the price increase hits.",
  "story:122:legacy-generation-6:regional-squeeze": {
    body: "Neighboring grids have less power to spare. Plan on less supply from the northern connection through the end of this term.",
    forecast:
      "Neighboring grids are expected to have less spare power, so plan on getting less from the northern connection.",
  },
  "story:122:legacy-generation-6:regional-squeeze:end":
    "The temporary limit on northern imports has lifted. The northern connection can again deliver up to its usual limit.",
  "story:123:legacy-generation-7:bootleg-fire": {
    body: "The fire has cut how much power can come in from the north. Local generation, storage or another route can help cover the missing imports through August.",
    forecast:
      "With less capacity expected from the northern connection, check what local supply, storage or another route can cover.",
  },
  "story:123:legacy-generation-7:bootleg-fire:end":
    "The fire-related limit on the northern connection has lifted. You can again rely on that route for its usual import capacity.",
  "story:123:legacy-generation-7:clean-era-growth": {
    body: "The utility has more demand to cover as its supply mix changes. Check whether your fleet can serve the extra load at the hours customers need it most.",
    forecast:
      "As demand grows, planners will need to check whether the fleet has enough supply after solar output drops.",
  },
  "story:124:legacy-generation-8:aging-oil": {
    body: "Operators can't get full output from the oldest oil plants anymore. Newer units can still supply their usual output, but don't count on the older ones for the same reserve.",
    forecast:
      "Operators will have to count on less reserve from the oldest oil equipment, even if it's still running.",
  },
  "story:124:legacy-generation-8:electrification-first": {
    body: "Customers are shifting more of their energy use onto the grid. Plan to serve that extra load as you replace the oldest oil equipment.",
    forecast:
      "As customers shift more energy use onto the grid, replacement plants will have more load to cover.",
  },
  "story:124:legacy-generation-8:electrification-second": {
    body: "More customers now rely on electricity for things they used to fuel directly. Your replacement fleet needs to cover another jump in demand.",
    forecast:
      "More electricity use will mean a higher peak for the fleet you're building to replace old supply.",
  },
  "story:125:legacy-generation-9:future-growth-one": {
    body: "Demand is growing again on the grid you inherited. Check whether existing plants and imports can cover the extra load before deciding what to build.",
    forecast:
      "Demand will grow again, so check whether the inherited fleet and imports can cover more load.",
  },
  "story:125:legacy-generation-9:future-growth-two": {
    body: "Customers are asking more of the grid for the second time this term. Make sure your supply plan covers the new peak, not just ordinary days.",
    forecast:
      "A second increase in demand will test how much room you left for the busiest hours.",
  },
  "story:125:legacy-generation-9:inherited-aging-oil":
    "The old oil units carried over from the last term still can't run at full output. Count on less reserve from them; newer equipment doesn't share that limit.",
  "story:126:chernobyl-recovery:disaster": {
    body: "The accident destroyed Unit 4 and took the other three reactors out of service. Your utility must find replacement power while paying for cleanup.",
    forecast:
      "With the surviving units expected to go offline, the regional utility will need supply from outside the site.",
  },
  "story:126:chernobyl-recovery:unit-one-returns": {
    body: "Plant crews have restarted Unit 1, bringing back the site's first source of power since the disaster. The cleanup costs continue.",
    forecast:
      "The plant expects to bring its first surviving reactor back into service, returning some nuclear power to the grid.",
  },
  "story:126:chernobyl-recovery:unit-three-returns": {
    body: "Unit 3's restart brings the last surviving reactor back to the grid. The extra power doesn't remove your cleanup obligation for Unit 4.",
    forecast:
      "The plant expects its last surviving reactor to resume supplying power, but the destroyed unit won't return.",
  },
  "story:126:chernobyl-recovery:unit-two-returns": {
    body: "Plant crews have brought Unit 2 back into service. Two reactors can now supply the grid, while Unit 3 is still out.",
    forecast:
      "The plant expects a second surviving reactor to rejoin the grid, restoring more of the supply lost at the site.",
  },
  "story:5:forecasting-tutorial:august-heat-wave": {
    body: "As the Bay Area heats up, customers turn up their air conditioning. Use the higher forecast peak to check whether your fleet has enough power in reserve.",
    forecast:
      "Bay Area customers will turn up their air conditioning as the heat builds.",
  },
  "utility:purchase:Champlain Electric:2020": {
    body: "The nuclear and Québec supply contracts reach a change date together. Champlain needs other sources to make up the difference.",
    forecast:
      "The nuclear and Québec supply contracts reach a change date together. Champlain needs other sources to make up the difference.",
  },
  "utility:purchase:Champlain Electric:2025": {
    body: "Champlain's remaining inherited purchase ends on the date in its original contract.",
    forecast:
      "Champlain's remaining inherited purchase ends on the date in its original contract.",
  },
  "utility:purchase:Ridge Electric:2020": {
    body: "Ridge Electric's existing firm purchase promises a smaller share of regional supply after renewal.",
    forecast:
      "Ridge Electric's existing firm purchase promises a smaller share of regional supply after renewal.",
  },
  "utility:purchase:Ridge Electric:2025": {
    body: "Ridge Electric's inherited firm purchase reaches the end date in its contract.",
    forecast:
      "Ridge Electric's inherited firm purchase reaches the end date in its contract.",
  },
  "utility:purchase:Valley Electric:2017": {
    body: "The seller's original agreement with Valley Electric calls for a scheduled step-down in nuclear deliveries.",
    forecast:
      "The seller's original agreement with Valley Electric calls for a scheduled step-down in nuclear deliveries.",
  },
  "utility:purchase:Valley Electric:2020": {
    body: "Valley Electric's Québec contract moves to a smaller allotment on its renewal date.",
    forecast:
      "Valley Electric's Québec contract moves to a smaller allotment on its renewal date.",
  },
  "utility:purchase:Valley Electric:2025": {
    body: "Valley Electric's inherited supply agreements reach their final end date.",
    forecast:
      "Valley Electric's inherited supply agreements reach their final end date.",
  },
};
