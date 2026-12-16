import { firstYearReadyAllowed } from "./FirstYearOutlook";
import type { FirstYearStatus } from "./CoopBrowseBar";

describe("firstYearReadyAllowed", () => {
  it("lets a player ready up when no forecast applies", () => {
    expect(firstYearReadyAllowed(undefined)).toBe(true);
  });

  it("does not hold Ready for a forecast that cannot be made", () => {
    const unavailable = { status: "unavailable" } satisfies FirstYearStatus;
    expect(firstYearReadyAllowed(unavailable)).toBe(true);
  });

  it("holds Ready until a running forecast settles", () => {
    const loading = { status: "loading" } satisfies FirstYearStatus;
    expect(firstYearReadyAllowed(loading)).toBe(false);
  });

  it("releases Ready when the forecast meets the difficulty's share", () => {
    const met = {
      status: "ready",
      served: 0.98,
      required: 0.95,
    } satisfies FirstYearStatus;
    expect(firstYearReadyAllowed(met)).toBe(true);
  });

  it("holds Ready when the forecast falls short of the share", () => {
    const short = {
      status: "ready",
      served: 0.82,
      required: 0.95,
    } satisfies FirstYearStatus;
    expect(firstYearReadyAllowed(short)).toBe(false);
  });

  it("counts a forecast exactly at the bar as ready", () => {
    const atTheBar = {
      status: "ready",
      served: 0.995,
      required: 0.995,
    } satisfies FirstYearStatus;
    expect(firstYearReadyAllowed(atTheBar)).toBe(true);
  });
});
