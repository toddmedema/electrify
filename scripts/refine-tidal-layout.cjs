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
  // Survey references and selection criteria in docs/regional-maps.md.
  // Lower Delaware
  Baltimore: { riverCells: [[10, -2]] },
  // Pará
  Belem: { riverCells: [[-15, 2]] },
  // Brisbane River
  Brisbane: { riverCells: [[1, 0]] },
  // Karnaphuli and lower delta channels
  Chittagong: {
    riverCells: [
      [1, 0],
      [-11, -5],
      [-8, -9],
    ],
  },
  // Padma–Meghna and delta distributaries
  Dhaka: {
    riverCells: [
      [-14, 18],
      [-6, 16],
      [-2, 6],
      [-2, 8],
      [-1, 7],
      [-4, 10],
      [-4, 13],
    ],
  },
  // Upper Solway and inner Tay
  Edinburgh: {
    riverCells: [
      [-6, 13],
      [4, -6],
    ],
  },
  // Demerara
  Georgetown: { riverCells: [[0, 0]] },
  // Pearl River distributaries
  Guangzhou: {
    riverCells: [
      [2, 1],
      [4, 0],
      [-5, 9],
    ],
  },
  // Babahoyo
  Guayaquil: { riverCells: [[2, -2]] },
  // Hải Phòng junction
  Hanoi: { riverCells: [[9, 1]] },
  // Mekong and Cần Giờ channels
  HoChiMinhCity: {
    riverCells: [
      [-9, 9],
      [-8, 11],
      [-1, 4],
      [-13, 12],
    ],
  },
  // Upper Derwent above the city harbour
  Hobart: {
    riverCells: [
      [0, -2],
      [0, -1],
    ],
  },
  // Pearl River distributaries
  HongKong: {
    riverCells: [
      [-9, 0],
      [-2, -9],
    ],
  },
  // Rupnarayan, Hooghly and Sundarbans
  Kolkata: {
    riverCells: [
      [-6, 4],
      [13, 5],
      [-5, 5],
      [-5, 6],
      [-6, 7],
      [7, 9],
    ],
  },
  // Thames at Canvey
  London: { riverCells: [[5, 0]] },
  // Trent Falls and the inner Humber
  Manchester: {
    riverCells: [
      [12, -3],
      [14, -3],
    ],
  },
  // Lower Delaware and Hudson
  NewYork: {
    riverCells: [
      [-16, 11],
      [3, -4],
    ],
  },
  // Douro
  Porto: { riverCells: [[0, 0]] },
  // Daugava
  Riga: { riverCells: [[0, -1]] },
  // Lower Yangtze
  Shanghai: {
    riverCells: [
      [-5, -10],
      [4, -7],
      [-2, -10],
    ],
  },
  // Pearl River distributaries
  Shenzhen: {
    riverCells: [
      [-9, 0],
      [-3, -7],
    ],
  },
  // Tamsui
  Taipei: { riverCells: [[-1, -1]] },
  // Yangon and Mawlamyine channels
  Yangon: {
    riverCells: [
      [0, 1],
      [12, 6],
      [14, 4],
    ],
  },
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
