import { getSolarOutputFactor } from "../../helpers/Energy";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import type { OutputWeatherTick } from "../../helpers/ExpectedOutput";
import { generatorDayProfiles } from "./GeneratorDayProfile";

function weather(minute: number, irradiance: number): OutputWeatherTick {
  return {
    minute,
    solarIrradianceWM2: irradiance,
    windKph: 0,
    windAirborneKph: 0,
    hydroRunoffMm: 0,
  };
}

it("caches normalized calendar-hour averages across capacity changes", () => {
  const noon = 12 * 60;
  const novemberNoon = 10 * MINUTES_PER_MONTH + noon;
  const timeline = [
    weather(noon, 900),
    weather(novemberNoon, 300),
    weather(novemberNoon + 15, 600),
    weather(novemberNoon + 12 * MINUTES_PER_MONTH, 0),
    weather(10 * MINUTES_PER_MONTH, 0),
  ];
  const solar = { name: "Solar", fuel: "Sun", peakW: 20e6 } as const;
  const small = generatorDayProfiles(solar, timeline)!;
  const large = { ...solar, peakW: 80e6 };
  expect(generatorDayProfiles(large, timeline)).toBe(small);
  expect(small).toHaveLength(12);
  expect(small[10]).toHaveLength(24);
  expect(small[10][0]).toBe(0);
  expect(small[10][12]).toBeGreaterThan(0);
  expect(small[10][12]).toBeCloseTo(
    (getSolarOutputFactor(300, 20) + getSolarOutputFactor(600, 20)) / 3,
  );
  expect(small[10][12]).toBeLessThan(small[0][12]);
  expect(generatorDayProfiles(large, timeline.slice())).not.toBe(small);
});
