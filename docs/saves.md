# Save formats

`src/SaveSchema.ts` defines the current save schema independently of the app
version and simulation fingerprint. Solo saves and co-op checkpoints require
the current schema. Loading validates the received payload and preserves the
stored original when validation fails. A newer solo schema keeps the existing
newer-app message.

`parseSave` decodes packed records and validates the game state at the same
boundary for device, cloud, shared and file-import saves. When the structure
changes, increment the schema and verify a current-format round trip, rejection
of invalid payloads, and deterministic continuation through the real reducer.

An authored save in the current schema can continue under changed simulation
rules after its embedded setup and recorded progress pass validation. The loader
sets `rulesChanged` to refresh future weather, fuel prices, demand and supply.
The refresh preserves recorded frames, current finances, history and scenario
completion credit. Friend challenges require a score target and a matching
scenario and difficulty. Starting a new game clears the refresh marker.

Mod snapshots must match the current mod runtime and their frozen digests. See
[run compatibility](run-compatibility.md) for fingerprint generation.

Co-op checkpoints also require the current world schema and multiplayer rules
fingerprint. The loader validates every grid and connection together, and the
saved match specification selects the board.

Across the Valley and the agreement tutorial store acquisitions, contracts and
debt in `utilityExpansion`. Solo regional saves store the map and surveyed
Hydro siting versions. The opening fleet and its wired land are derived from
the board. Each purchased connection records its tile, price, distance and
construction lead time. Wildfire Emergency checkpoints retain the authored
ground conditions and the fire once it begins.

See [cloud saves](cloud-saves.md) for synchronization and immutable shared snapshots.
