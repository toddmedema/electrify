// Webpack only. Store consecutive observations for a fuel together so gzip
// can reuse unchanged values. Keep explicit years, including gaps.
function mapTables(snapshot, transform) {
  for (const [name, table] of Object.entries(snapshot.countries)) {
    snapshot.countries[name] = transform(table);
  }
  for (const state of Object.values(snapshot.states)) {
    state.years = transform(state.years);
  }
  return snapshot;
}

function restore([years, columns]) {
  return Object.fromEntries(
    years.map((year, i) => [year, columns.map((column) => column[i])]),
  );
}

module.exports = function powerCapacity(source) {
  const snapshot = JSON.parse(source);
  mapTables(snapshot, (table) => {
    const rows = Object.values(table);
    if (rows.some((row) => row.length !== snapshot.fuels.length))
      throw new Error("Capacity row does not match the fuel list");
    return [
      Object.keys(table),
      snapshot.fuels.map((_, i) => rows.map((row) => row[i])),
    ];
  });

  const json = JSON.stringify(snapshot);
  return `${mapTables}
    ${restore}
    module.exports = mapTables(JSON.parse(${JSON.stringify(json)}), restore);`;
};
