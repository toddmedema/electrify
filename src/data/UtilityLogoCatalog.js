const names = require("./UtilityLogoNames.json");

const UTILITY_LOGOS = Object.entries(names).map(([id, name]) => ({ id, name }));
const isUtilityLogo = (value) =>
  typeof value === "string" && Object.hasOwn(names, value);
const utilityLogoName = (id) => names[id];

function validUtilityLogoRoster(seats) {
  const seen = new Set();
  for (const { utilityLogo } of seats) {
    if (utilityLogo === undefined) continue;
    if (!isUtilityLogo(utilityLogo) || seen.has(utilityLogo)) return false;
    seen.add(utilityLogo);
  }
  return true;
}

module.exports = {
  UTILITY_LOGOS,
  isUtilityLogo,
  utilityLogoName,
  validUtilityLogoRoster,
};
