# Save formats

`src/SaveSchema.ts` defines the current save schema independently of the app
version and simulation fingerprint. Solo saves and co-op checkpoints require
the current schema. Loading validates the received payload and preserves the
stored original when validation fails. A newer solo schema keeps the existing
newer-app message.

Before upgrading to schema 52, keep the original schema 51 solo save or
complete co-op checkpoint and the build that can open it. Before rolling
back, keep a separate copy of any schema 52 progress and its compatible
build. Neither build can resume the other schema's progress. There is no
migration. Rejection preserves the input but does not back it up against
later writes.

Schema 52 checks wear rates against the facility technology and, for wind,
the turbine vintage. Facilities subject to wear need a commissioning date
once operational and must omit it during construction. Storage must be empty
during construction. Stored energy cannot exceed usable capacity after
battery fade, and stored water cannot exceed reservoir capacity after
sedimentation.

`parseSave` decodes packed records and validates the game state at the same
boundary for device, cloud, shared and file-import saves.

Bump the schema when a new build can't safely read or interpret a previously
valid current-format save. That includes changes to the meaning of saved state,
even when the JSON shape is unchanged. For example, a map update that makes an
existing facility site illegal needs its own cutover; an earlier release's bump
doesn't protect saves written after that release.

Don't bump for an optional additive field if absence already means exactly the
same thing as a documented default. For example, a missing utility color means
Auto, not an unknown explicit color. Validate supplied values and verify that
an omitted field behaves like the default through a packed save round trip.
Don't default missing fields that would guess at finances, decisions, or
progress. A format cutover still needs a current-format round trip, rejection of
unsupported or invalid payloads, and deterministic continuation through the
real reducer.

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

Tutorial progress lives separately from saved games. It stores the stable
chapter ID, not a step, board, facilities, or finances. Resuming opens that
chapter at its authored start; live handoffs and practice grids last only in
the current session. Changing objectives within a chapter doesn't require a
save schema bump. A retired chapter ID needs a deliberate fallback. Earlier
full tutorial checkpoints aren't converted.

Across the Valley stores acquisitions, contracts and debt in
`utilityExpansion`. Solo regional saves store the map and surveyed Hydro siting
versions. The opening fleet and its wired land are derived from
the board. Each purchased connection records its tile, price, distance and
construction lead time. Wildfire Emergency checkpoints retain the authored
ground conditions and the fire once it begins.

See [cloud saves](cloud-saves.md) for synchronization and immutable shared snapshots.
