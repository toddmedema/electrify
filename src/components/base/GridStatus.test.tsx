import { fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { createAppTheme } from "../../Theme";
import { createGame } from "../../testing/Simulator";
import { getDateFromMinute } from "../../helpers/DateTime";
import { selectProjection } from "../../helpers/Projection";
import GridStatus from "./GridStatus";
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
      <ThemeProvider theme={createAppTheme("light")}>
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
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} now={props.game.timeline[0]} />
    </ThemeProvider>,
  );
  const status = screen.getByRole("button", {
    name: /Current grid status: NOW .* reserve\. FUTURE Short at 6:45 PM\. Open Lowest reserve/,
  });
  expect(status).toHaveTextContent("Short at 6:45 PM");
  fireEvent.click(status);
  expect(props.onEvidence).toHaveBeenCalledWith({
    planningMonth: 0,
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
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} />
    </ThemeProvider>,
  );
  expect(
    screen.getByRole("button", { name: /^Current grid status/ }),
  ).toHaveTextContent(`Shortage: Jul ${game.startingYear}`);
  expect(readProjection).toHaveBeenCalledWith(game, now, "top-bar");
  fireEvent.click(screen.getByRole("button", { name: /^Current grid status/ }));
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
    planningMonth: 6,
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
      <ThemeProvider theme={createAppTheme("light")}>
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
    <ThemeProvider theme={createAppTheme("light")}>
      <GridStatus {...props} tutorialActions={["INSIGHTS"]} />
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Open Lowest reserve/ }));
  expect(props.onEvidence).toHaveBeenCalledWith({
    card: "INSIGHTS",
    layer: "SPARE_CAPACITY",
  });
});
