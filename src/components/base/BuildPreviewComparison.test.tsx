import { compareBuildPreview } from "./BuildPreviewComparison";
import type { FacilityShoppingType } from "../../Types";

function storage(
  buildCost: number,
  roundTripEfficiency = 0.8,
): FacilityShoppingType {
  return {
    buildCost,
    yearsToBuild: 1,
    peakW: 1,
    peakWh: 4,
    roundTripEfficiency,
  } as FacilityShoppingType;
}

function markers(options: FacilityShoppingType[], index: number) {
  return compareBuildPreview(options[index], options, false, 0, () => 0);
}

it("shares Best across a money near-tie and keeps a real step at Better", () => {
  const options = [100, 101, 120, 200, 300, 400].map((cost) => storage(cost));
  expect(markers(options, 0).buildCost).toEqual({ tone: "best", text: "Best" });
  expect(markers(options, 1).buildCost).toEqual({ tone: "best", text: "Best" });
  expect(markers(options, 2).buildCost).toEqual({
    tone: "good",
    text: "Better",
  });
  expect(markers(options, 3).buildCost).toEqual({ tone: "bad", text: "Worse" });
  expect(markers(options, 5).buildCost).toEqual({
    tone: "worst",
    text: "Worst",
  });

  const crowdedWorst = [100, 200, 300, 396, 400].map((cost) => storage(cost));
  expect(markers(crowdedWorst, 3).buildCost).toEqual({
    tone: "worst",
    text: "Worst",
  });
  expect(markers(crowdedWorst, 4).buildCost).toEqual({
    tone: "worst",
    text: "Worst",
  });
});

it("keeps a one-point efficiency lead as Better, and an exact tie as Best", () => {
  const stepped = [0.9, 0.89, 0.7, 0.4].map((efficiency) =>
    storage(1000, efficiency),
  );
  expect(markers(stepped, 0).efficiency).toEqual({
    tone: "best",
    text: "Best",
  });
  expect(markers(stepped, 1).efficiency).toEqual({
    tone: "good",
    text: "Better",
  });
  expect(markers(stepped, 2).efficiency).toEqual({
    tone: "bad",
    text: "Worse",
  });

  const tied = [0.9, 0.9, 0.5, 0.4].map((efficiency) =>
    storage(1000, efficiency),
  );
  expect(markers(tied, 0).efficiency).toEqual({ tone: "best", text: "Best" });
  expect(markers(tied, 1).efficiency).toEqual({ tone: "best", text: "Best" });
});

it("marks an option Best when it leads peers that do not include it", () => {
  const leader = storage(100);
  expect(
    compareBuildPreview(
      leader,
      [storage(150), storage(250), storage(400)],
      false,
      0,
      () => 0,
    ).buildCost,
  ).toEqual({ tone: "best", text: "Best" });
});

it("calls a tied field Typical instead of Best", () => {
  const options = [100, 100, 100].map((cost) => storage(cost));
  expect(markers(options, 0).buildCost).toEqual({
    tone: "neutral",
    text: "Typical",
  });
});
