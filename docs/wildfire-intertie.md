# Wildfire intertie mission

Scenario 111 now tests preparation for losing a pivotal import route. It starts with a
completed, debt-free 40 MW Northern intertie and an intentionally import-dependent local
fleet. In January and February 2025, the northern route retains 10% of its nameplate
capacity (a 4 MW surviving-route cap); it returns to normal in March. The restriction applies in both trade directions,
before the ordinary weather rating. Upgrading the same route cannot raise this cap.
The Desert connection remains an independent alternative.

Co-op retains this authored outside connection alongside the player links, so the outage
still affects an existing import route. That connection belongs to its company; only shared
player links require a co-signed upgrade. Existing co-op saves retain their previous topology.

The severity is grounded in [CAISO's September 20, 2021 opening brief, printed page 7](https://www.caiso.com/documents/sep20-2021-openingbrief-amendedscopingmemo-ruling-phase2-reliableelectricservice-extremeweatherevents-r20-11-003.pdf#page=10).
It reports that the Bootleg fire tripped three of four lines north of Malin on July 9,
reducing Malin transfer capacity from 2,967 MW to 285 MW, approximately a 90% loss.

This mission is an authored stress exercise inspired by that mechanism. Its Los Angeles
setting, utility scale, starting portfolio, January-February timing and two-month duration
are game design assumptions. It does not claim that the historical Malin reduction lasted
two months, or reconstruct LADWP's January 2025 emergency. Existing mission dates and ID
are retained for saved runs, achievements and links.

## Player contract

Prepare replacement supply before the outage. The shared difficulty rule applies:
three months in a row below 90%, 95%, 97%, 99% or 99.5% demand served ends the run,
from Intern through CEO. Buying more capacity on the affected route retains its 90%
restriction. Local generation, storage, demand programs and independent connections use
the ordinary construction and dispatch systems; there is no preparedness purchase.

The route restriction is the mission's only economic effect on the intertie. The former
smoke calendar, small service-energy reductions, arbitrary generator penalties,
restoration charges, mobile backup and standing preparedness program are removed. The
design omits minor secondary effects below 10% instead of adding events or controls for
them. The map fire below layers on top of that restriction and never replaces it.

The representative-day engine applies the full restriction throughout each emergency
month, preserving its peak impact rather than diluting it into a small monthly average.
It does not model the chronology of a particular multiday fire or prove multiday battery
endurance.

## The fire on the map

The regional map shows a wildfire when the outage begins, so the cut route has a visible
cause. It is authored rather than rolled. The Valley's seeded fire model is separate and does
not run here. The fire is the same on every seed and difficulty, whatever the player has built:

- **When.** It starts the minute the "Northern intertie capacity down 90%" phase begins
  (January 2025), and only while the scenario's authored story effects are on. A control run
  without them has no fire. The three months before show the existing dry and parched forest
  labels from the representative-day weather.
- **Where.** One fixed origin chosen by geography: the mountain tile `frontier:1:-4`, the centre
  of the San Gabriel relief on the northern edge of the regional board. A test pins that it is
  combustible on the shipped map.
- **Spread.** Four tiles, never more than the territory model's eight-tile cap. From the origin
  each next tile is the unburned fuel tile farthest downwind of anything burning, with the wind
  from the north-east (Santa Ana winds blow offshore). On the shipped map that is
  `frontier:1:-4`, `0:-3`, `-1:-2` and `-2:-1`, a south-west line toward the coast. Tiles
  ignite two hours apart, burn for four hours and stay scorched for six months.
- **Effect.** A plant standing on a tile when the front reaches it is cut to 40-65% output for
  eight hours, with a "Wildfire damage" entry, using the same contact rule as the territory
  model. The route restriction is exactly as authored: no second route penalty and no change
  to `california-south`. Everything ends inside the first outage month, so it cannot add a
  month below the demand-served threshold. A plant on the fire's path is the one place the fire
  touches balance: it grows the neglected shortage by up to about 15% in the seeds that place a plant
  there, and preparing still beats neglecting.
- **Story.** The log entry says a wildfire started in the foothills as winds and dry fuel
  peaked and that the northern intertie is down at the same time. It names no real fire and
  gives no cause. The toast's View button centres the map on the origin.

The model stays simple on purpose. Cities are not combustible, so the fire never crosses
them, and it does not model distribution poles, service lines, precautionary shutoffs or
evacuation load. The route outage is a Pacific Northwest tie (the Bootleg fire above), hundreds
of kilometres beyond the map, so the map fire does not cause it. Nothing on the map restores the
intertie: firebreaks, hardening or the burn ending leave the 90% restriction in place until
March. The fire lasts about ten game hours; the line stays down for the two outage months.

Saves and co-op use the existing `territoryWeather` field, so there is no new save field or
migration. A save or co-op checkpoint is accepted only if its fire is the authored one for a
run that has reached the outage, in the official scenario alone. The same data is rejected in
every other scenario. Runs saved before the fire existed and past the outage load without one.

## Verification

`AuthoredWildfire.test.ts` (helpers and reducers) pins the origin and footprint, shows they do
not change with seed or difficulty, and covers the burning, scorched and recovered map states,
contact damage, save and resume, forged saves, and the absence of a fire without story effects.
The co-op test in `World.scenarios.test.ts` checks that every company sees the same fire and
that a forged checkpoint is refused.

`WildfireIntertie.test.tsx` exercises the real forecast and owning transmission API: the
starting connection works, the route loses 90% capacity, other routes remain available,
imports and exports obey the same limit, and normal capacity returns after the outage.
The compact forecast worker transport retains the restriction. Negative or nonfinite saved limits are rejected.

`WildfireIntertieBalance.sim.test.tsx` compares neglect, affected-route upgrades and viable
preparation plans using the real reducer, across both difficulty endpoints and multiple
seeds, including seeds whose plants stand in the fire's path. Existing economy tests retain
their one-action Intern and ten-decision CEO plans.
