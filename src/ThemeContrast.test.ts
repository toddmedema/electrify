import { decomposeColor, getContrastRatio } from "@mui/material/styles";
import {
  buildOutputFill,
  chartPalette,
  createAppTheme,
  demandTypeColors,
  fuelColors,
} from "./Theme";

function compositeOn(background: string) {
  const base = decomposeColor(background).values;
  return (color: string) => {
    const { values } = decomposeColor(color === "black" ? "#000000" : color);
    const alpha = values[3] ?? 1;
    const rgb = values
      .slice(0, 3)
      .map((channel, i) => channel * alpha + base[i] * (1 - alpha));
    return `rgb(${rgb.join(", ")})`;
  };
}

function contrastOn(background: string) {
  const composite = compositeOn(background);
  return (color: string) => getContrastRatio(composite(color), background);
}

it("keeps the blue comparison line visible over every Build output fill", () => {
  const onCard = compositeOn("#1d2c3b");
  for (const accent of Object.values(fuelColors())) {
    const fill = onCard(buildOutputFill(accent, true));
    expect(
      getContrastRatio(chartPalette().interactive, fill),
    ).toBeGreaterThanOrEqual(3);
  }
});

it("keeps chart labels, scale marks, and grid readable without making the grid compete with the data", () => {
  const { axis, background, grid, legendText, tick, tickLabel } =
    chartPalette();
  const contrast = contrastOn(background);

  expect(contrast(tickLabel)).toBeGreaterThanOrEqual(7);
  expect(contrast(legendText)).toBeGreaterThanOrEqual(7);
  expect(contrast(axis)).toBeGreaterThanOrEqual(3);
  expect(contrast(tick)).toBeGreaterThanOrEqual(3);
  expect(contrast(grid)).toBeGreaterThanOrEqual(1.8);
  expect(contrast(grid)).toBeLessThan(contrast(axis));
});

it("keeps every fuel and demand category visible, including the thin offshore wind series", () => {
  const { background, offshoreWind } = chartPalette();
  const contrast = contrastOn(background);

  expect(contrast(offshoreWind)).toBeGreaterThanOrEqual(4.5);
  for (const color of [
    ...Object.values(fuelColors()),
    ...Object.values(demandTypeColors()),
  ]) {
    expect(contrast(color)).toBeGreaterThanOrEqual(3);
  }
});

it("keeps error copy readable on the raised dialog surface", () => {
  expect(
    contrastOn("#1d2c3b")(createAppTheme().palette.error.main),
  ).toBeGreaterThanOrEqual(4.5);
});
