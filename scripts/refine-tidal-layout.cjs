const { packedWaterRow } = require("./packed-water-row.cjs");

// Keep existing reciprocal faces, bays, and lakes. These narrow tidal
// reaches carry flow but are neither hydro sites nor offshore wind plots.
const TIDAL_RIVER_LAYOUTS = {
  // USGS OFR 2023-1087, Figs. 3 and 6: Sherman Island and the lower Sacramento.
  // Carry the narrow Delta channel to the bay and connect the missing stem face.
  Sacramento: {
    riverCells: [
      [-10, 7],
      [-9, 7],
      [-8, 6],
      [-6, 7],
      [-5, 6],
    ],
    connect: [
      [
        [-6, 6],
        [-5, 6],
      ],
    ],
  },
  // USGS 01474703: the Delaware just below the Schuylkill mouth at Fort Mifflin.
  Philadelphia: { riverCells: [[-1, 1]] },
  // Seoul Hangang park authority: the Imjin joins the tidal Han. Keep all
  // three surveyed faces at the junction.
  Seoul: { riverCells: [[-1, -3]] },
  // Port of Seville: the lower Guadalquivir remains a single tidal navigation channel.
  Seville: { riverCells: [[-5, 6]] },
};
function refineTidalRiverLayout(layout, row, cells, neighbors, digits) {
  const { adjacent, edges, index, key, pack, restricted, surfaces } =
    packedWaterRow(row, cells, neighbors, digits);
  const [ocean, river] = [1, 3];
  for (const [q, r] of layout.riverCells) {
    const i = index.get(key(q, r));
    if (surfaces[i] !== ocean && surfaces[i] !== river)
      throw new Error(`Expected surveyed tidal water at ${key(q, r)}`);
    surfaces[i] = river;
    restricted.add(i);
  }
  for (const [from, to] of layout.connect ?? []) {
    const a = index.get(key(...from));
    const b = index.get(key(...to));
    if (
      surfaces[a] !== river ||
      surfaces[b] !== river ||
      !adjacent[a].includes(b)
    )
      throw new Error(`Invalid tidal channel face ${from} ↔ ${to}`);
    edges[a].add(b);
    edges[b].add(a);
  }
  return pack();
}

module.exports = { TIDAL_RIVER_LAYOUTS, refineTidalRiverLayout };
