function packedWaterRow(row, cells, neighbors, digits) {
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

  function clearEdges(i) {
    for (const neighbor of edges[i]) edges[neighbor].delete(i);
    edges[i].clear();
  }
  function pack() {
    const packed = surfaces
      .map((terrain, i) => {
        let mask = 0;
        for (let edge = 0; edge < 3; edge++)
          if (edges[i].has(adjacent[i][edge])) mask |= 1 << edge;
        return digits[terrain | (mask << 2)];
      })
      .join("")
      .replace(/\.+$/, "");
    const indices = [...restricted].sort((a, b) => a - b);
    return seasonalLakes.length
      ? [lat, long, packed, indices, seasonalLakes]
      : indices.length
        ? [lat, long, packed, indices]
        : [lat, long, packed];
  }
  return {
    adjacent,
    clearEdges,
    edges,
    index,
    key,
    pack,
    restricted,
    surfaces,
  };
}

function refinedWaterCells(before, after, cells, neighbors, digits) {
  const from = packedWaterRow(before, cells, neighbors, digits);
  const to = packedWaterRow(after, cells, neighbors, digits);
  return cells.flatMap((_, i) =>
    from.surfaces[i] !== to.surfaces[i] ||
    from.restricted.has(i) !== to.restricted.has(i) ||
    !from.edges[i].isSubsetOf(to.edges[i]) ||
    from.edges[i].size !== to.edges[i].size
      ? [i]
      : [],
  );
}

module.exports = { packedWaterRow, refinedWaterCells };
