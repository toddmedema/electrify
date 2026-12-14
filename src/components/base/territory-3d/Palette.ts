import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import type { RGB } from "./Types";

export function rgb(hex: string): RGB {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

export const PALETTE = {
  grass: rgb("#B8D9C3"),
  grassShade: rgb("#9ABDAB"),
  forest: rgb("#587F69"),
  forestLight: rgb("#739A77"),
  earth: rgb("#C6B493"),
  earthShade: rgb("#9A886E"),
  rock: rgb("#A8B4B8"),
  rockShade: rgb("#89979C"),
  water: rgb("#5DBDC8"),
  riverWater: rgb("#6AC3D9"),
  riverShelf: rgb("#D3BC94"),
  riverShallows: rgb("#B7A387"),
  deepWater: rgb("#4B929F"),
  oceanShallow: rgb("#6FDCCB"),
  oceanMid: rgb("#35B0D0"),
  oceanDeep: rgb("#2872B4"),
  oceanFloor: rgb("#2A6596"),
  sand: rgb("#F5E9C6"),
  wetSand: rgb("#C9B684"),
  lakeSilt: rgb("#D2C5A5"),
  lakeMud: rgb("#AA977B"),
  sunlitTurf: rgb("#D8E0B8"),
  duneGrass: rgb("#B7C58C"),
  surf: rgb("#EEF6F2"),
  cliffLip: rgb("#DAD5C4"),
  cliffFace: rgb("#A8A294"),
  cliffFaceShade: rgb("#968F81"),
  cliffBase: rgb("#7F796E"),
  cream: rgb("#FFF8E1"),
  steel: rgb("#CFD8DC"),
  steelShade: rgb("#71858A"),
  mint: rgb("#64DFC5"),
  solar: rgb("#3F78A8"),
  ink: rgb("#20353A"),
  timber: rgb("#796B56"),
  smoke: rgb("#D2DDDA"),
} as const;

export const GROUND_PALETTES = {
  arid: {
    turf: rgb("#D6B78B"),
    fieldMargin: rgb("#BF9F77"),
    duneGrass: rgb("#D8C395"),
  },
  dry: {
    turf: rgb("#C8C696"),
    fieldMargin: rgb("#A9AE80"),
    duneGrass: rgb("#CABF8A"),
  },
  temperate: {
    turf: PALETTE.grass,
    fieldMargin: PALETTE.grassShade,
    duneGrass: PALETTE.duneGrass,
  },
  lush: {
    turf: rgb("#98C38A"),
    fieldMargin: rgb("#7CA77C"),
    duneGrass: rgb("#A5B97F"),
  },
} satisfies Record<
  RegionalGroundClimate,
  { turf: RGB; fieldMargin: RGB; duneGrass: RGB }
>;
