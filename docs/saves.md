# Save formats

Save structure evolves independently of app releases and simulation compatibility.
`src/SaveUpgrade.ts` owns ordered schema migrations. The current version is derived
from the first supported version (6) and the number of steps, and is re-exported by
`src/SaveSchema.ts` for writers and newer-app detection.

`parseSave` decodes packed records, migrates supported older structures as copies,
then applies the same domain validation used for current-format imports. Device,
cloud, shared and file-import payloads use this boundary. Loading never overwrites
the stored original; normal successful saves persist the upgraded structure through
the existing revision-checked repository.

Schema 43 prevents earlier app versions from projecting named Hydro purchases on
the old regional board. New solo regional saves record the named Hydro siting
version, including the authored Wildfire Emergency board. The current app rejects
earlier regional layouts because a dam's plot can change when the named sites
are applied. Across the Valley and the tutorials follow the same rules from schema
44. Co-op keeps its own board rules.

Schema 42 retains the land cost included in a new facility's purchase price. Hail repairs
apply only to the indexed construction cost. Facilities without a recorded split keep their
previous replacement value.

Schema 6 drops retired replay fields. Schema 7 converts the old intertie trading
policy to independent buying and selling rules with the same permissions: imports
serve shortages and exports use surplus. Neither storage imports nor profitable
extra generation is enabled by migration. Recorded history, facilities, finances,
policy queues and commitment forecasts stay intact. Schema 8 adds a version fence:
apps without the continued-run forecast refresh must not load those saves.

Schemas before 6 are unsupported development formats. Missing, malformed and newer
schema tags are rejected rather than guessed at. A valid newer tag retains the
existing newer-app message. Migrations do not fill missing current-schema fields,
repair damaged progress, or bypass domain validation.

For a structural change, append one migration; never renumber or rewrite an existing
step. Add an old-shape fixture or representative payload, prove progress is retained,
keep a current-schema round trip idempotent, reject malformed and future schemas,
and advance a migrated game through the real reducer. Run the new acceptance test
against the prior loader to demonstrate that it detects the missing migration.

A coherent authored save from a different simulation fingerprint can continue under
the running rules after its progress passes the current domain checks. The loader
checks the prior identity against its embedded authored setup, removes the stale
identity, and sets the persistent `rulesChanged` marker. Upgraded runs retain
leaderboard eligibility and normal scenario-completion credit. The marker calls
for a forecast refresh. Once data loads, resumed runs rebuild only their future weather,
fuel prices, demand and supply forecasts under the running rules; recorded frames,
current-frame finances and history are retained. Repeated loads rebuild the same
forecast and also pick up later runtime changes after the old identity is gone.
Current fingerprints use canonical identity checks. Saved friend challenges require
a score target and a matching scenario and difficulty. Starting a new game clears
the forecast-refresh marker.

Mod snapshots must match the current mod runtime and their frozen digests. See
[run compatibility](run-compatibility.md) for fingerprint generation. Historical
custom/mod formats and old co-op worlds are outside the solo migration contract.

Co-op checkpoints require the current world schema, per-grid save schema and multiplayer
rules fingerprint. All grids and connections are validated together before resume;
individual grids are never imported as solo saves. Solo migrations do not imply
that peers with different simulation or message formats can play together.

See [cloud saves](cloud-saves.md) for synchronization and immutable shared snapshots.

Across the Valley and the agreement tutorial keep their acquisitions, contracts
and debt in `utilityExpansion`. Schema 35 records that ledger with the current
contract terms. Earlier Valley and territory-board saves, including authored
Valley co-op checkpoints, are unsupported.

Schema 25 introduced the scenario, difficulty and score target for saved friend
challenges. Ordinary schema 24 saves advance to 25 without a data conversion.

Schema 28 keeps the recorded observations for the remaining official goal in
ongoing Legacy runs. Completed Legacy terms retain their original objectives
and verdicts.

Schema 32 records connections bought on regional maps. Land the layout already
wires to the home city stays derived from the fleet, so older runs need no receipts
and keep every facility, price and balance. Current saves validate each receipt's
tile, hookup price, distance and construction lead time, and reject receipts in
co-op runs. Across the Valley and the tutorials record them too since schema 44.
Every Wildfire Emergency (scenario 111) run now also carries `territoryWeather`
from its first month, holding the dry-ground reading and, once the outage begins, the
authored fire. Builds that predate the connect-tiles work report such a save as newer than
they understand, and the schema 32 tag already covers that, so there is no further
migration. A run saved before the fire existed gains the reading at its next monthly check,
and one already past the outage never gets a fire.

Surveyed regional saves use solo map version 5 or co-op map version 6.
Earlier regional saves and co-op checkpoints are unsupported. Scenarios with
fixed authored boards keep their own map rules.
Territorial co-op checkpoints pick their board from the saved match specification.

Recognized published custom co-op identities can be upgraded when their state
can still be validated.

Schema 36 uses fixed projects for new intertie purchases. Older solo interties
retain their purchase price, debt, operating terms, and remaining construction.
If widening was already under way, the line keeps operating at its purchased
rating until that work finishes.

Schema 39 inserts the Energy slider at the start of Mission 3. A checkpoint that
has not ordered storage yet begins on that step. One that already moved on keeps
the same objective, and a finished chapter stays finished.

Schema 41 inserts Mission 7’s Trade explanation before the import-clock step.
A save already on that clock step, on the following reorder step, or finished
moves forward with it. Earlier steps stay put.

Schema 44 moves Across the Valley and the map tutorials from the retired hand-made
board to the regional board of their location. It reads hand-made-board saves from
schemas 41, 42 and 43, including the land cost recorded on their facilities from
schema 42, which is kept.
The old board record, facility lot placements and per-tick territory readings are
dropped; the regional board places the fleet again, and the save is stamped
`regionalMapVersion: 5` and the named Hydro siting version, as on a new run of the
same scenario. Valley Electric and Ridge Electric purchases keep their receipts,
contracts and debt, with loans renamed to `acquisition-*`. A town lot bought on the
old board (Vergennes, Waterbury, Bristol or Middlebury) becomes an acquisition of
that town's utility on the date it connected, valued and financed at today's
listing. Every other lot, and a dam on a retired hydro lot, is refunded to cash, so
net worth is unchanged. Customers from cities that aren't utilities on the regional
board don't carry over. Recorded goal evidence is rebound to the current goals,
which name towns by their utilities, and to the new retention baseline, even for a
run kept going after its final month. A Valley mod saved before markets were
scenario data inherits its base scenario's market, its ownership goal is renamed
the same way, and its digests are reissued. Co-op saves are unchanged.
