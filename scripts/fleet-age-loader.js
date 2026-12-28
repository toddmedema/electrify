// Webpack only. The state and renewable surveys usually have a known age for
// the entire installed capacity. Store a separate figure only when it differs.
function mapProfiles(snapshot, transform) {
  const fleets = snapshot.states
    ? Object.values(snapshot.states)
    : [
        snapshot.global,
        ...Object.values(snapshot.countries),
        ...Object.values(snapshot.regions),
      ];
  for (const fleet of fleets) {
    for (const fuel of Object.keys(fleet)) fleet[fuel] = transform(fleet[fuel]);
  }
  return snapshot;
}

function restore([capacityMW, ages, knownCapacityMW = capacityMW]) {
  return { capacityMW, knownCapacityMW, ages };
}

module.exports = function fleetAge(source) {
  const snapshot = mapProfiles(JSON.parse(source), (profile) => {
    const { capacityMW, knownCapacityMW, ages, ...extra } = profile;
    if (Object.keys(extra).length) throw new Error("Unknown fleet age field");
    return capacityMW === knownCapacityMW
      ? [capacityMW, ages]
      : [capacityMW, ages, knownCapacityMW];
  });
  const json = JSON.stringify(snapshot);
  return `${mapProfiles}
    ${restore}
    module.exports = mapProfiles(JSON.parse(${JSON.stringify(json)}), restore);`;
};
