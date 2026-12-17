/* eslint-disable testing-library/no-node-access, testing-library/no-container --
  The month marks are decorative, so they carry no role for a query by. */
import { render, screen } from "@testing-library/react";
import type { DateType } from "../../Types";
import { YearProgressBar } from "./GameCalendar";

// A fixed quarter-year date keeps the assertions independent of the real clock.
const date: DateType = {
  minute: 0,
  minuteOfDay: 720,
  hourOfDay: 12,
  hourOfFullYear: 4 * 30 * 24 + 12,
  percentOfMonth: 0.5,
  percentOfYear: 0.25,
  month: "Apr",
  monthNumber: 4,
  monthsElapsed: 3,
  year: 30,
};

describe("YearProgressBar", () => {
  it("states the elapsed year to assistive technology", () => {
    render(<YearProgressBar date={date} />);
    const bar = screen.getByRole("progressbar", { name: "Year 30 elapsed" });
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar).toHaveAttribute("aria-valuenow", "25");
  });

  it("sizes the fill to the elapsed year", () => {
    render(<YearProgressBar date={date} />);
    const fill = screen
      .getByRole("progressbar")
      .querySelector(".yearProgressFill");
    expect(fill).toHaveStyle({ width: "25%" });
  });

  it("carves the bar into months with marks hidden from assistive technology", () => {
    render(<YearProgressBar date={date} />);
    const ticks = screen
      .getByRole("progressbar")
      .querySelector(".yearProgressTicks");
    expect(ticks).toBeInTheDocument();
    expect(ticks).toHaveAttribute("aria-hidden", "true");
    expect(ticks).toHaveAttribute("data-month-marks", "12");
  });
});
