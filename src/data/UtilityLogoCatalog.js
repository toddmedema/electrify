const UTILITY_COLORS = [
  "Blue",
  "Teal",
  "Rose",
  "Gold",
  "Frost",
  "Lime",
  "Violet",
  "Ember",
];
const isUtilityColor = (value) => UTILITY_COLORS.includes(value);
const names = require("./UtilityLogoNames.json");

const UTILITY_LOGOS = Object.entries(names).map(([id, name]) => ({ id, name }));
// Former picker choices. Saved company marks may still name them; new rosters may not.
const RETIRED_UTILITY_LOGOS = new Set([
  "reservoir-spillway",
  "hookwater",
  "dawnshore",
  "beaconfell",
  "cell-stack",
  "stonestep",
  "switch-contacts",
  "transformer-coil",
]);
const isUtilityLogo = (value) =>
  typeof value === "string" && Object.hasOwn(names, value);
const isRetiredUtilityLogo = (value) =>
  typeof value === "string" && RETIRED_UTILITY_LOGOS.has(value);
const utilityLogoName = (id) => names[id];

function rosterIsValid(seats, allowRetired) {
  const seen = new Set();
  const colors = new Set();
  for (const { utilityLogo, utilityColor } of seats) {
    if (utilityColor !== undefined) {
      if (!isUtilityColor(utilityColor) || colors.has(utilityColor))
        return false;
      colors.add(utilityColor);
    }
    if (utilityLogo === undefined) continue;
    const allowed =
      isUtilityLogo(utilityLogo) ||
      (allowRetired && isRetiredUtilityLogo(utilityLogo));
    if (!allowed || seen.has(utilityLogo)) return false;
    seen.add(utilityLogo);
  }
  return true;
}

function validUtilityLogoRoster(seats) {
  return rosterIsValid(seats, false);
}

function validStoredUtilityLogoRoster(seats) {
  return rosterIsValid(seats, true);
}

module.exports = {
  UTILITY_COLORS,
  isUtilityColor,
  UTILITY_LOGOS,
  isUtilityLogo,
  isRetiredUtilityLogo,
  utilityLogoName,
  validUtilityLogoRoster,
  validStoredUtilityLogoRoster,
};
