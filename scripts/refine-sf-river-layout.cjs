// Generalize the tidal Delta to one channel at the 10 km board scale. Keep
// the Sacramento and San Joaquin stems, not parallel sloughs the board
// cannot separate. California DWR survey reference: docs/regional-maps.md.
const TIDAL_TRUNK = [
  [4, -3], // Suisun Bay / Carquinez approach stays ocean.
  [5, -4],
  [6, -4],
  [7, -4],
  [8, -4],
];
const SACRAMENTO = [
  [8, -4],
  [9, -5],
  [10, -5],
  [11, -6],
];
const SAN_JOAQUIN = [
  [8, -4],
  [8, -3],
  [9, -3],
  [10, -3],
  [11, -3],
  [11, -2],
  [10, -1],
];

function refineSfRiverLayout(row, cells, neighbors, digits) {
  const [lat, long, grid, passages = [], seasonalLakes = []] = row;
  const key = (q, r) => `${q}:${r}`;
  const index = new Map(cells.map(({ q, r }, i) => [key(q, r), i]));
  const adjacent = cells.map(({ q, r }) =>
    neighbors.map(([dq, dr]) => index.get(key(q + dq, r + dr))),
  );
  const codes = cells.map((_, i) => digits.indexOf(grid[i] ?? "."));
  const surfaces = codes.map((code) => code & 3);
  const edges = adjacent.map(
    (nearby, i) =>
      new Set(
        nearby.filter(
          (n, edge) =>
            n !== undefined &&
            (edge < 3
              ? (codes[i] >> 2) & (1 << edge)
              : (codes[n] >> 2) & (1 << (edge - 3))),
        ),
      ),
  );
  const restricted = new Set(passages);
  const [ocean, river] = [1, 3];
  const reserved = new Set(
    [...TIDAL_TRUNK, ...SACRAMENTO, ...SAN_JOAQUIN].map(([q, r]) =>
      index.get(key(q, r)),
    ),
  );
  function clearEdges(i) {
    for (const neighbor of edges[i]) edges[neighbor].delete(i);
    edges[i].clear();
  }
  function drop(i) {
    clearEdges(i);
    surfaces[i] = 0;
    restricted.delete(i);
  }
  for (const i of restricted) {
    const { q, r } = cells[i];
    if (
      surfaces[i] === river &&
      q >= 5 &&
      q <= 11 &&
      r >= -6 &&
      r <= 0 &&
      !reserved.has(i)
    )
      drop(i);
  }

  // A river mask carries the flow through each reclassified bay hex.
  const fork = index.get(key(8, -4));
  const tidal = [...TIDAL_TRUNK.slice(1), ...SAN_JOAQUIN.slice(1, 3)];
  for (const [q, r] of tidal) {
    const i = index.get(key(q, r));
    clearEdges(i);
    surfaces[i] = river;
    restricted.add(i);
  }
  if (surfaces[index.get(key(...TIDAL_TRUNK[0]))] !== ocean)
    throw new Error("The SF river layout expects the bay terminal to be ocean");
  for (const path of [TIDAL_TRUNK, SACRAMENTO, SAN_JOAQUIN]) {
    const ids = path.map(([q, r]) => index.get(key(q, r)));
    for (let i = 1; i < ids.length; i++) {
      const [a, b] = [ids[i - 1], ids[i]];
      if (!adjacent[a].includes(b) || surfaces[b] !== river)
        throw new Error("Invalid SF river face or missing main stem");
      edges[a].add(b);
      edges[b].add(a);
    }
  }

  // Keep the authored Delta first, then the longest surveyed reach. Short
  // overlapping fragments lose only the conflicting cells; never invent a
  // confluence to join different rivers just because their hexes touch.
  function reaches() {
    const seen = new Set();
    return cells.flatMap((_, index) => {
      if (surfaces[index] !== river || seen.has(index)) return [];
      const reach = [index];
      seen.add(index);
      for (const i of reach)
        for (const n of edges[i]) {
          if (surfaces[n] !== river || seen.has(n)) continue;
          seen.add(n);
          reach.push(n);
        }
      return [reach];
    });
  }
  for (;;) {
    const kept = new Set();
    let changed = false;
    const priority = (reach) => Number(reach.includes(fork));
    for (const reach of reaches().sort(
      (a, b) => priority(b) - priority(a) || b.length - a.length,
    )) {
      for (const i of reach) {
        if (!adjacent[i].some((n) => kept.has(n))) continue;
        drop(i);
        changed = true;
      }
      for (const i of reach) {
        if (surfaces[i] !== river) continue;
        if (edges[i].size > 0) kept.add(i);
        else {
          drop(i);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const packed = surfaces
    .map((terrain, i) => {
      let mask = 0;
      for (let edge = 0; edge < 3; edge++)
        if (edges[i].has(adjacent[i][edge])) mask |= 1 << edge;
      return digits[terrain | (mask << 2)];
    })
    .join("")
    .replace(/\.+$/, "");
  const passageIndices = [...restricted].sort((a, b) => a - b);
  return seasonalLakes.length
    ? [lat, long, packed, passageIndices, seasonalLakes]
    : [lat, long, packed, passageIndices];
}

module.exports = refineSfRiverLayout;
