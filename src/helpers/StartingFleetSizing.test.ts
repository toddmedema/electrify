import { ScenarioType, TickPresentFutureType } from "../Types";
import { missingStartingBackupW } from "./StartingFleetSizing";

it("asks for backup when a fleet covers the margin but not the demand itself", () => {
  // Slow plants committed for the higher demand can still be short at the real one.
  const forecast = ({ startingDemandScale, facilities }: ScenarioType) => [
    {
      demandW: 100e6,
      supplyW: startingDemandScale || facilities.length > 1 ? 100e6 : 90e6,
    } as TickPresentFutureType,
  ];
  const coal = { name: "Coal", peakW: 100e6 };
  expect(
    missingStartingBackupW(
      { facilities: [coal] } as ScenarioType,
      forecast,
      (peakW) => [coal, { name: "Natural Gas Peaker", peakW }],
    ),
  ).toBe(10e6);
});
