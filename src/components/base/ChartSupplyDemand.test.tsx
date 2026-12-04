import { render, screen } from "@testing-library/react";
import ChartSupplyDemand, {
  formatProductionTooltip,
  productionStack,
  supplyDemandStack,
  Props,
} from "./ChartSupplyDemand";
import { LOCATIONS } from "../../Constants";

const timeline: Props["timeline"] = [
  {
    minute: 0,
    supplyW: 120,
    demandW: 100,
    supplyByFuel: { Coal: 100, Sun: 0, Wind: 0 },
    importedW: 30,
    storageChargeW: 10,
  },
  {
    minute: 60,
    supplyW: 110,
    demandW: 120,
    supplyByFuel: { Coal: 80, Sun: 40 },
    storageDischargeW: 10,
    exportedW: 20,
  },
];

it("stacks fuels in dispatch order and includes production absent from the current fleet", () => {
  const stack = productionStack(timeline, ["Sun", "Wind"]);
  expect(stack.fuels).toEqual(["Sun", "Coal"]);
  expect(stack.byFuel).toEqual([
    [0, 40],
    [100, 80],
  ]);
  expect(stack.stacked).toEqual([
    [0, 40],
    [100, 120],
  ]);
  expect(stack.production).toEqual([100, 120]);
});

it("balances charging, discharging, imports and exports without netting away storage", () => {
  const ticks = timeline.map((tick) => ({ ...tick }));
  ticks[1].storageChargeW = 5;
  ticks[1].supplyW -= 5;
  const stack = supplyDemandStack(ticks, ["Sun", "Coal"]);
  expect(stack.sources).toEqual([
    "Variable",
    "Dispatchable",
    "Storage",
    "Interties",
  ]);
  expect(stack.supply).toEqual([130, 130]);
  expect(stack.totalDemand).toEqual([110, 145]);
  ticks.forEach((tick, i) => {
    expect(stack.supply[i] - stack.totalDemand[i]).toBe(
      tick.supplyW - tick.demandW,
    );
  });
  expect(stack.bySource[2]).toEqual([0, 10]);
  expect(stack.bySource[3]).toEqual([30, 0]);
});

it("handles records without optional flow fields and omits unused source keys", () => {
  const stack = supplyDemandStack(
    [
      { minute: 0, supplyW: 50, demandW: 40, supplyByFuel: { Coal: 50 } },
      {
        minute: 60,
        supplyW: 0,
        demandW: 40,
        supplyByFuel: { Coal: 0 },
        storageDischargeW: 0,
        importedW: 0,
      },
    ],
    ["Coal", "Sun"],
  );
  expect(stack.sources).toEqual(["Dispatchable"]);
  expect(stack.supply).toEqual([50, 0]);
  expect(stack.totalDemand).toEqual([40, 40]);
});

it("counts customer grid battery charging in the existing storage load and accessible summary", () => {
  const ticks: Props["timeline"] = [
    {
      minute: 0,
      supplyW: 80,
      demandW: 80,
      supplyByFuel: { Sun: 100 },
      customerBatteryGridChargeW: 20,
    },
  ];
  const stack = supplyDemandStack(ticks, []);
  expect(stack.storageCharging).toEqual([20]);
  expect(stack.totalDemand).toEqual([100]);
  expect(stack.supply[0] - stack.totalDemand[0]).toBe(0);
  expect(stack.loadStack).toEqual([[80], [100], [100]]);
  expect(stack.sources).toContain("Storage");
  expect(
    formatProductionTooltip(0, {
      ...stack,
      timeline: ticks,
      startingYear: 2020,
    }),
  ).toContain("Storage charging: 20W");
  render(
    <ChartSupplyDemand
      timeline={ticks}
      currentMinute={0}
      location={LOCATIONS.SF}
      startingYear={2020}
    />,
  );
  expect(screen.getByRole("img")).toHaveAccessibleName(
    /Storage charging: latest 20W/,
  );
});

it("combines utility and customer grid charging while excluding rooftop-only battery charging", () => {
  const ticks = [
    {
      minute: 0,
      supplyW: 100,
      demandW: 100,
      supplyByFuel: { Coal: 140 },
      storageChargeW: 10,
      customerBatteryGridChargeW: 20,
      exportedW: 10,
      customerBatteryChargeW: 60,
      rooftopSurplusW: 40,
    },
    {
      minute: 60,
      supplyW: 100,
      demandW: 80,
      supplyByFuel: { Sun: 100 },
      customerBatteryGridChargeW: 0,
      customerBatteryChargeW: 20,
      rooftopSurplusW: 20,
    },
  ];
  const stack = supplyDemandStack(ticks, []);
  expect(stack.storageCharging).toEqual([30, 0]);
  expect(stack.totalDemand).toEqual([140, 80]);
  ticks.forEach((tick, i) =>
    expect(stack.supply[i] - stack.totalDemand[i]).toBe(
      tick.supplyW - tick.demandW,
    ),
  );
});

it("breaks supply into the four legend groups and keeps the full demand breakdown", () => {
  const stack = supplyDemandStack(timeline, ["Sun", "Coal"]);
  const state = {
    timeline,
    ...stack,
    startingYear: 2020,
  };
  expect(formatProductionTooltip(0, state)).toContain("Trade: 30W");
  expect(formatProductionTooltip(0, state)).toContain("Storage: 0W");
  expect(formatProductionTooltip(0, state)).toContain("Storage charging: 10W");
  expect(formatProductionTooltip(0, state)).toContain("Unused surplus: 20W");
  expect(formatProductionTooltip(1, state).split("\n").slice(1, 6)).toEqual([
    "Total supply: 130W",
    "Variable: 40W",
    "Dispatchable: 80W",
    "Storage: 10W",
    "Trade: 0W",
  ]);
  expect(formatProductionTooltip(1, state)).not.toContain("Coal");
  expect(formatProductionTooltip(1, state)).not.toContain("discharging");
  expect(formatProductionTooltip(1, state)).not.toContain("importing");
  expect(formatProductionTooltip(1, state)).toContain("Demand: 120W");
  expect(formatProductionTooltip(1, state)).toContain("Trade: 20W");
  expect(formatProductionTooltip(1, state)).toContain("Total load: 140W");
  expect(formatProductionTooltip(1, state)).not.toContain("Blackout:");
});

it("makes unstacked fuel output and blackout meaning readable without the canvas", () => {
  render(
    <ChartSupplyDemand
      timeline={timeline}
      fuelOrder={["Sun", "Coal"]}
      currentMinute={30}
      location={LOCATIONS.SF}
      startingYear={2020}
      legend
    />,
  );
  const chart = screen.getByRole("img", {
    name: /electricity supply and demand over the day/i,
  });
  expect(chart).toHaveAccessibleName(
    /Coal: latest 80W, recorded range 100W to 100W, forecast range 80W to 80W/,
  );
  expect(chart).toHaveAccessibleName(
    /Sun: latest 40W, recorded range 0W to 0W, forecast range 40W to 40W/,
  );
  expect(chart).toHaveAccessibleName(/Total supply: latest 130W/);
  expect(chart).toHaveAccessibleName(/Total load: latest 140W/);
  expect(chart).toHaveAttribute("tabindex", "0");
  expect(chart).toHaveAccessibleName(/1 blackout period shaded/);
  expect(screen.queryByText("Blackout")).not.toBeInTheDocument();
  expect(screen.queryByText("Supply to customers")).not.toBeInTheDocument();
  expect(screen.queryByText(/Bands: fuel output/)).not.toBeInTheDocument();
  expect(screen.queryByText("Wind")).not.toBeInTheDocument();
});

it.each([
  [123e6, 124e6, "123MW", "120MW", "up"],
  [127e6, 126e6, "127MW", "130MW", "down"],
  [999e3, 1001e3, "999kW", "1MW", "up"],
])(
  "separates recorded %sW and forecast %sW ranges without reversing rounded bounds",
  (recorded, forecast, recordedLabel, forecastLabel, trend) => {
    render(
      <ChartSupplyDemand
        timeline={[recorded, forecast].map((value, index) => ({
          minute: index * 60,
          supplyW: value,
          demandW: value,
          supplyByFuel: { Coal: value },
        }))}
        currentMinute={60}
        location={LOCATIONS.SF}
        startingYear={2020}
      />,
    );
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
      `Total supply: latest ${forecastLabel}, recorded range ${recordedLabel} to ${recordedLabel}, forecast range ${forecastLabel} to ${forecastLabel}, trend ${trend}`,
    );
  },
);

it("explains unused surplus in the tutorial when it appears only at the chart edge", () => {
  render(
    <ChartSupplyDemand
      timeline={[
        { minute: 0, demandW: 100, supplyW: 100, supplyByFuel: { Coal: 100 } },
        { minute: 60, demandW: 100, supplyW: 100, supplyByFuel: { Coal: 100 } },
        {
          minute: 120,
          demandW: 100,
          supplyW: 140,
          supplyByFuel: { Coal: 140 },
        },
      ]}
      currentMinute={60}
      location={LOCATIONS.SF}
      startingYear={2020}
      legend
      highlightSurplus
    />,
  );
  expect(
    screen.getByText("Supply above total load is unused surplus"),
  ).toBeVisible();
});

it("shows imported supply when no generators are producing", () => {
  render(
    <ChartSupplyDemand
      timeline={[
        {
          minute: 0,
          supplyW: 50,
          demandW: 50,
          supplyByFuel: {},
          importedW: 50,
        },
      ]}
      currentMinute={0}
      location={LOCATIONS.SF}
      startingYear={2020}
      legend
    />,
  );
  expect(screen.getByText("Demand")).toBeVisible();
  expect(screen.getByText("Trade")).toBeVisible();
  expect(screen.queryByText("Supply to customers")).not.toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAccessibleName(
    /Total supply: latest 50W/,
  );
  expect(screen.queryByText("Blackout")).not.toBeInTheDocument();
});

it("groups every solar and wind variant separately from other generation", () => {
  const stack = supplyDemandStack(
    [
      {
        minute: 0,
        supplyW: 100,
        demandW: 100,
        supplyByFuel: {
          Sun: 10,
          Wind: 20,
          "Offshore Wind": 5,
          "Airborne Wind": 5,
          Hydro: 30,
          Uranium: 20,
          "Natural Gas": 10,
        },
      },
    ],
    ["Hydro", "Sun", "Wind"],
  );
  expect(stack.sources).toEqual(["Variable", "Dispatchable"]);
  expect(stack.bySource).toEqual([[40], [60]]);
  expect(stack.stacked).toEqual([[40], [100]]);
  expect(stack.fuels).toContain("Hydro");
});

it("retains generic flow keys on days that only charge or export", () => {
  const stack = supplyDemandStack(
    [
      {
        minute: 0,
        supplyW: 70,
        demandW: 70,
        supplyByFuel: { Coal: 100 },
        storageChargeW: 20,
        exportedW: 10,
      },
    ],
    ["Coal"],
  );
  expect(stack.sources).toEqual(["Dispatchable", "Storage", "Interties"]);
  expect(stack.supply).toEqual([100]);
  expect(stack.totalDemand).toEqual([100]);
  expect(stack.loadStack).toEqual([[70], [90], [100]]);
});

it("keeps simultaneous inward and outward flows distinct around the customer-demand baseline", () => {
  const stack = supplyDemandStack(
    [
      {
        minute: 0,
        supplyW: 90,
        demandW: 100,
        supplyByFuel: { Coal: 80 },
        storageDischargeW: 20,
        importedW: 10,
        storageChargeW: 15,
        exportedW: 5,
      },
    ],
    ["Coal"],
  );
  expect(stack.stacked).toEqual([[80], [100], [110]]);
  expect(stack.loadStack).toEqual([[100], [115], [120]]);
  expect(stack.supply[0] - stack.totalDemand[0]).toBe(-10);
  const label = formatProductionTooltip(0, {
    ...stack,
    timeline: [
      {
        minute: 0,
        supplyW: 90,
        demandW: 100,
        supplyByFuel: { Coal: 80 },
        storageDischargeW: 20,
        importedW: 10,
        storageChargeW: 15,
        exportedW: 5,
      },
    ],
    startingYear: 2020,
  });
  expect(label).toContain("Storage: 20W");
  expect(label).toContain("Storage charging: 15W");
  expect(label).toContain("Trade: 10W");
  expect(label).toContain("Trade: 5W");
  expect(label).not.toContain("Blackout:");
});

it("ends blackout shading when storage exactly meets the customer deficit", () => {
  render(
    <ChartSupplyDemand
      timeline={[
        { minute: 0, supplyW: 80, demandW: 100, supplyByFuel: { Coal: 80 } },
        {
          minute: 60,
          supplyW: 100,
          demandW: 100,
          supplyByFuel: { Coal: 80 },
          storageDischargeW: 20,
        },
        { minute: 120, supplyW: 80, demandW: 100, supplyByFuel: { Coal: 80 } },
      ]}
      currentMinute={60}
      location={LOCATIONS.SF}
      startingYear={2020}
      legend
    />,
  );
  expect(screen.getByRole("img")).toHaveAccessibleName(
    /2 blackout periods shaded/,
  );
});

it("keeps daylight times out of the supply and demand tooltip", () => {
  const state = {
    timeline,
    ...supplyDemandStack(timeline, []),
    startingYear: 2020,
  };
  const tooltip = formatProductionTooltip(0, state);
  expect(tooltip).toContain("Total supply:");
  expect(tooltip).not.toMatch(/sunrise|solar noon|sunset/i);
});

it("keeps weather in the chart tooltip without a separate weather strip", () => {
  const ticks = [
    { ...timeline[0], temperatureC: -2, windKph: 32 },
    { ...timeline[1], temperatureC: 35, windKph: 8 },
  ];
  render(
    <ChartSupplyDemand
      timeline={ticks}
      currentMinute={30}
      location={LOCATIONS.SF}
      startingYear={2020}
    />,
  );
  expect(screen.queryByLabelText("Current weather")).not.toBeInTheDocument();
  const state = {
    timeline: ticks,
    ...supplyDemandStack(ticks, []),
    startingYear: 2020,
  };
  expect(formatProductionTooltip(0, { ...state, units: "metric" })).toContain(
    "Weather: Cold -2°C · Windy 32 km/h",
  );
  expect(formatProductionTooltip(0, { ...state, units: "imperial" })).toContain(
    "Weather: Cold 28°F · Windy 20 mph",
  );
  expect(formatProductionTooltip(1, { ...state, units: "metric" })).toContain(
    "Weather: Hot 35°C · Wind 8 km/h",
  );
  expect(formatProductionTooltip(1, { ...state, units: "imperial" })).toContain(
    "Weather: Hot 95°F · Wind 5 mph",
  );
});

it("names Trade in the legend, chart summary and tooltip", () => {
  render(
    <ChartSupplyDemand
      timeline={timeline}
      currentMinute={0}
      location={LOCATIONS.SF}
      startingYear={2020}
      legend
    />,
  );
  expect(screen.getByText("Trade")).toBeVisible();
  expect(screen.queryByText("Interties")).not.toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAccessibleName(/Trade imports/);
  const stack = supplyDemandStack(timeline, []);
  expect(
    formatProductionTooltip(0, {
      timeline,
      ...stack,
      startingYear: 2020,
    }),
  ).toContain("Trade: 30W");
});
