// @ts-check
// The Electron store and the world restore path accept the same saved seat fields.
/** @satisfies {Record<keyof import("./Types").Seat, true>} */
const fields = { id: true, name: true, utilityLogo: true, utilityColor: true };

/** @param {unknown} seat */
function hasPersistedSeatFields(seat) {
  return (
    !!seat &&
    typeof seat === "object" &&
    !Array.isArray(seat) &&
    "id" in seat &&
    typeof seat.id === "string" &&
    "name" in seat &&
    typeof seat.name === "string" &&
    Object.keys(seat).every((key) => Object.hasOwn(fields, key))
  );
}

module.exports = { hasPersistedSeatFields };
