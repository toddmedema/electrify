import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { createAppTheme } from "../../Theme";
import { createGame } from "../../testing/Simulator";
import { getDateFromMinute } from "../../helpers/DateTime";
import { selectProjection } from "../../helpers/Projection";
import GridStatus, { useGridGaugeCeiling } from "./GridStatus";
import {
  projectionReady,
  readProjection,
  requestProjection,
} from "./DeferredProjection";

jest.mock("./DeferredProjection", () => ({
  projectionReady: jest.fn(() => false),
  readProjection: jest.fn(),
  requestProjection: jest.fn(),
  subscribeProjection: () => () => undefined,
}));

function setup(scenarioId = 116) {
  const game = createGame({ scenarioId });
  const now = game.timeline[0];
  const onEvidence = jest.fn();
  const props = { game, now, onEvidence };
  return {
    props,
    ...render(
      <ThemeProvider theme={createAppTheme()}>
        <GridStatus {...props} />
      </ThemeProvider>,
    ),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(projectionReady).mockReturnValue(false);
});

it("keeps current facts visible while requesting the shared forecast, never reading a stale projection", () => {
  const { props } = setup();
  const status = screen.getByRole("button", {
    name: /^Current grid status: NOW/,
  });
  expect(status).toBeVisible();
  expect(requestProjection).toHaveBeenCalledWith(
    props.game,
    props.now,
    "top-bar",
  );
  expect(readProjection).not.toHaveBeenCalled();
  fireEvent.click(status);
  expect(screen.queryByRole("dialog", { name: "Grid status" })).toBeNull();
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
  });
});

it("names a later shortfall on the reserve control and opens Lowest reserve", () => {
  const { props, rerender } = setup();
  const minute = 18 * 60 + 15;
  props.game.date = getDateFromMinute(minute, props.game.startingYear);
  props.game.timeline = [
    { ...props.now, minute, demandW: 100e6, supplyW: 100e6 },
    { ...props.now, minute: minute + 30, demandW: 100e6, supplyW: 50e6 },
  ];
  rerender(
    <ThemeProvider theme={createAppTheme()}>
      <GridStatus {...props} now={props.game.timeline[0]} />
    </ThemeProvider>,
  );
  const status = screen.getByRole("button", {
    name: /Current grid status: NOW .* reserve\. FUTURE Short at 6:45 PM\. Supply .* Demand .* Open Lowest reserve/,
  });
  expect(status).toHaveTextContent("Short at 6:45 PM");
  fireEvent.click(status);
  expect(props.onEvidence).toHaveBeenCalledWith({
    forecastMonth: 0,
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
  });
});

it("names the first month below the reliability threshold", () => {
  const { props, rerender } = setup();
  const { game, now } = props;
  game.timeline = [now];
  const projection = selectProjection(game, now, undefined, "top-bar");
  jest.mocked(projectionReady).mockReturnValue(true);
  jest.mocked(readProjection).mockReturnValue({
    ...projection,
    financeProjected: [
      {
        ...projection.financeProjected[0],
        year: game.startingYear,
        month: 7,
        demandWh: 70e9,
        supplyWh: 65e9,
      },
    ],
  });
  rerender(
    <ThemeProvider theme={createAppTheme()}>
      <GridStatus {...props} />
    </ThemeProvider>,
  );
  expect(
    screen.getByRole("button", { name: /^Current grid status/ }),
  ).toHaveTextContent(`Short in Jul ${game.startingYear}`);
  expect(readProjection).toHaveBeenCalledWith(game, now, "top-bar");
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
    forecastMonth: 6,
  });
});

it.each([
  [120e6, 20e6, "20MW reserve"],
  [105e6, 5e6, "5MW reserve"],
  [100e6, 0, "0MW reserve"],
  [70e6, 0, "30MW short"],
])(
  "opens Lowest reserve from a %s W supply with %s W of reserve",
  (supplyW, reserveW, metric) => {
    const { props, rerender } = setup();
    const now = { ...props.now, demandW: 100e6, supplyW, reserveW };
    rerender(
      <ThemeProvider theme={createAppTheme()}>
        <GridStatus {...props} now={now} />
      </ThemeProvider>,
    );
    const status = screen.getByRole("button", {
      name: new RegExp(`NOW ${metric}.*Open Lowest reserve`),
    });
    expect(status).toHaveTextContent(metric);
    fireEvent.click(status);
    expect(props.onEvidence).toHaveBeenCalledWith({
      card: "INSIGHTS",
      layer: "SPARE_CAPACITY",
    });
  },
);

it("holds Lowest reserve until the tutorial reveals Insights", () => {
  const { props, rerender } = setup(0);
  const readout = screen.getByRole("button", {
    name: /^Current grid status: NOW/,
  });
  expect(readout).toHaveAttribute("aria-disabled", "true");
  expect(readout).not.toHaveAccessibleName(/Open Lowest reserve/);
  fireEvent.click(readout);
  expect(props.onEvidence).not.toHaveBeenCalled();
  rerender(
    <ThemeProvider theme={createAppTheme()}>
      <GridStatus {...props} tutorialActions={["INSIGHTS"]} />
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Open Lowest reserve/ }));
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
    forecastMonth: undefined,
  });
});

it("shows two separate readings without substituting their difference for reserve", () => {
  const { props, rerender } = setup();
  const now = { ...props.now, supplyW: 318e6, demandW: 236e6, reserveW: 192e6 };
  rerender(<GridStatus {...props} now={now} gaugeCeilingW={400e6} />);
  const status = screen.getByRole("button", {
    name: /192MW reserve.*Supply 318MW.*Demand 236MW.*Open Lowest reserve/,
  });
  // These decorative fills must stay out of the accessibility tree.
  // eslint-disable-next-line testing-library/no-node-access
  const fills = status.querySelectorAll<HTMLElement>(".gridStatusGaugeFill");
  expect(fills).toHaveLength(2);
  expect(fills[0].style.transform).toBe("scaleX(0.795)");
  expect(fills[1].style.transform).toBe("scaleX(0.59)");

  rerender(
    <GridStatus
      {...props}
      now={{ ...now, supplyW: 236e6, demandW: 318e6 }}
      gaugeCeilingW={400e6}
    />,
  );
  expect(status).toHaveAccessibleName(/82MW short.*Supply 236MW.*Demand 318MW/);
  expect(fills[0].style.transform).toBe("scaleX(0.59)");
  expect(fills[1].style.transform).toBe("scaleX(0.795)");

  rerender(<GridStatus {...props} now={{ ...now, supplyW: 0, demandW: 0 }} />);
  for (const fill of fills) {
    expect(fill.style.transform).toBe("scaleX(0)");
  }
});

it("holds the live scale and rebases against only the latest settled year", () => {
  const game = { ...createGame({ scenarioId: 116 }), inGame: true };
  const now = { ...game.timeline[0], supplyW: 318e6, demandW: 236e6 };
  const { result, rerender } = renderHook(
    ({ game, now }) => useGridGaugeCeiling(game, now),
    { initialProps: { game, now } },
  );
  const initial = result.current;
  expect(initial).toBeGreaterThan(318e6);
  rerender({ game, now: { ...now, supplyW: 200e6 } });
  expect(result.current).toBe(initial);
  rerender({ game, now: { ...now, demandW: initial + 1 } });
  const expanded = result.current;
  expect(expanded).toBeGreaterThan(initial);
  rerender({ game, now });
  expect(result.current).toBe(expanded);

  rerender({
    game: {
      ...game,
      date: { ...game.date, monthsElapsed: 12 },
      monthlyHistory: Array.from({ length: 13 }, (_, index) => ({
        ...game.monthlyHistory[0],
        peakDemandW: index === 0 ? 500e6 : index === 12 ? 900e6 : 400e6,
      })),
    },
    now,
  });
  expect(result.current).toBeGreaterThanOrEqual(500e6);
  expect(result.current).toBeLessThan(900e6);
});
