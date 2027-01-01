import { act, render, screen } from "@testing-library/react";
import PowerExchangeSummary from "./PowerExchangeSummary";
import { GameType, TickPresentFutureType } from "../../Types";

const game = { speed: "NORMAL" } as GameType;
const now = (flow: number) =>
  ({
    importedW: Math.max(0, flow),
    exportedW: Math.max(0, -flow),
  }) as TickPresentFutureType;
// Motion is decorative and intentionally absent from the accessibility tree.
// eslint-disable-next-line testing-library/no-node-access
const arrow = () => document.querySelector(".powerExchangeArrow")!;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it("keeps facts immediate, waits for stable direction, and cancels stale motion", () => {
  const { rerender } = render(
    <PowerExchangeSummary game={game} now={now(10)} />,
  );
  act(() => {
    jest.advanceTimersByTime(1000);
  });
  expect(arrow()).not.toHaveAttribute("data-moving");
  rerender(<PowerExchangeSummary game={game} now={now(-10)} />);
  expect(screen.getByText("Exporting")).toBeVisible();
  expect(arrow()).not.toHaveAttribute("data-moving");
  act(() => {
    jest.advanceTimersByTime(350);
  });
  expect(arrow()).toHaveAttribute("data-moving", "true");
  rerender(<PowerExchangeSummary game={game} now={now(0)} />);
  expect(screen.getByText("Standing by")).toBeVisible();
  expect(arrow()).not.toHaveAttribute("data-moving");
});

it("suppresses chatter, paused/fast motion, and resume celebrations", () => {
  const { rerender } = render(
    <PowerExchangeSummary game={game} now={now(10)} />,
  );
  rerender(<PowerExchangeSummary game={game} now={now(-10)} />);
  act(() => {
    jest.advanceTimersByTime(200);
  });
  rerender(<PowerExchangeSummary game={game} now={now(10)} />);
  act(() => {
    jest.advanceTimersByTime(350);
  });
  expect(arrow()).toHaveAttribute("data-moving", "true");
  rerender(<PowerExchangeSummary game={game} now={now(-10)} />);
  act(() => {
    jest.advanceTimersByTime(350);
  });
  expect(arrow()).not.toHaveAttribute("data-moving");
  for (const speed of ["PAUSED", "FAST", "NORMAL"] as const) {
    rerender(<PowerExchangeSummary game={{ ...game, speed }} now={now(10)} />);
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(arrow()).not.toHaveAttribute("data-moving");
  }
});

it("consumes cues even without animationend and cancels pending cues on pause", () => {
  const { rerender } = render(
    <PowerExchangeSummary game={game} now={now(0)} />,
  );
  rerender(<PowerExchangeSummary game={game} now={now(10)} />);
  act(() => {
    jest.advanceTimersByTime(350);
  });
  expect(arrow()).toHaveAttribute("data-moving", "true");
  act(() => {
    jest.advanceTimersByTime(500);
  });
  expect(arrow()).not.toHaveAttribute("data-moving");
  rerender(<PowerExchangeSummary game={game} now={now(-10)} />);
  rerender(
    <PowerExchangeSummary game={{ ...game, speed: "PAUSED" }} now={now(-10)} />,
  );
  act(() => {
    jest.advanceTimersByTime(3000);
  });
  expect(arrow()).not.toHaveAttribute("data-moving");
});

describe("as the current reading beside the exchange chart", () => {
  const MW = 1e6;
  const withLines = (nameplateMW: number[]) =>
    ({
      ...game,
      transmission: {
        tradingPolicy: "BALANCED",
        lines: nameplateMW.map((capacity) => ({
          capacityW: capacity * MW,
          yearsToBuildLeft: 0,
        })),
      },
    }) as unknown as GameType;
  const reading = (flowMW: number, availableMW: number, price: number) =>
    ({
      ...now(flowMW * MW),
      transmissionCapacityW: availableMW * MW,
      marketPricePerMWh: price,
    }) as TickPresentFutureType;

  it.each([
    [199, 200, "199MW", "200MW", false],
    [-199, 200, "199MW", "200MW", false],
    [199, 199, "199MW", "199MW", true],
    [198, 199, "198MW", "199MW", true],
    [200, 200, "200MW", "200MW", false],
    [199.9, 200, "<200MW", "200MW", false],
  ] as const)(
    "distinguishes %s MW flow from %s MW available and the rated line",
    (flow, available, output, capacity, warning) => {
      render(
        <PowerExchangeSummary
          game={withLines([200])}
          now={reading(flow, available, 40)}
        />,
      );
      expect(
        screen
          .getAllByRole("definition")
          .slice(0, 2)
          .map((node) => node.textContent),
      ).toEqual([output, capacity]);
      expect(!!screen.queryByText(/lines from 200MW nameplate capacity/)).toBe(
        warning,
      );
    },
  );

  it.each([
    [199.9998, 199.9999, 200, "Below limit", "<200MW"],
    [199.9999, 199.9999, 200, "<200MW", "<200MW"],
    [199.99995, 199.9999, 200, "Above limit", "<200MW"],
    [999.9, 1000, 1000, "<1GW", "1GW"],
    [999, 1000, 1000, "999MW", "1GW"],
    [0.7, 0.52, 1300, "700kW", "520kW"],
  ] as const)(
    "compares %s MW with the actual %s MW limit on a %s MW line",
    (flow, available, rated, output, capacity) => {
      render(
        <PowerExchangeSummary
          game={withLines([rated])}
          now={reading(flow, available, 40)}
        />,
      );
      expect(
        screen
          .getAllByRole("definition")
          .slice(0, 2)
          .map((node) => node.textContent),
      ).toEqual([output, capacity]);
    },
  );
  it("names the direction and size of the flow with the capacity and price it ran at", () => {
    render(
      <PowerExchangeSummary
        game={withLines([236])}
        now={reading(-173, 236, 52.7)}
      />,
    );
    expect(screen.getByRole("heading", { name: "Exporting" })).toBeVisible();
    const definitions = screen.getAllByRole("definition");
    expect(
      Object.fromEntries(
        screen
          .getAllByRole("term")
          .map((term, i) => [term.textContent, definitions[i].textContent]),
      ),
    ).toEqual({
      "Power flowing": "170MW",
      "Available capacity": "240MW",
      "Neighbor price": "$53/MWh",
    });
    expect(screen.queryByText(/nameplate capacity/)).toBeNull();
  });

  it("calls the price an average once several lines share the flow, and says when heat cuts them back", () => {
    render(
      <PowerExchangeSummary
        game={withLines([100, 50])}
        now={reading(10, 120, 40)}
      />,
    );
    expect(screen.getByText("Average neighbor price")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Importing" })).toBeVisible();
    expect(
      screen.getByText(/lines from 150MW nameplate capacity/),
    ).toBeVisible();
  });
});
