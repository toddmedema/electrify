import { physicalWater } from "./PhysicalWater";
import { regionalProjection } from "./RegionalProjection";

it("clears the last river stub beside a removed shared-grid face without draining unrelated water", () => {
  const projection = regionalProjection({ lat: 0, long: 0 });
  const origin = { q: 0, r: 0 };
  const adjoining = { q: 1, r: 0 };
  const lake = { q: 0, r: -1 };
  const a = projection.coordinates(origin);
  const b = projection.coordinates(adjoining);
  const local = {
    sample: (point: { lat: number; long: number }) =>
      Math.abs(point.lat - projection.coordinates(lake).lat) < 1e-9 &&
      point.long === projection.coordinates(lake).long
        ? { terrain: "lake" as const, mask: 0 }
        : { mask: 0 },
    reaches: [
      {
        id: 500,
        kind: 2,
        line: [
          [a.long, a.lat],
          [b.long, b.lat],
        ] as [number, number][],
      },
    ],
  };
  const source = { scale: 1000, buckets: {} };
  const baseline = physicalWater(projection, 2, source, local);
  expect(baseline(origin)).toMatchObject({ terrain: "river", mask: 2 });
  expect(baseline(adjoining)).toMatchObject({ terrain: "river", mask: 16 });
  const water = physicalWater(projection, 2, source, {
    ...local,
    refinements: [{ cell: origin, mask: 0, replaceFaces: true }],
  });
  expect(water(origin)).toMatchObject({ terrain: undefined, mask: 0 });
  expect(water(adjoining)).toMatchObject({ mask: 0 });
  expect(water(adjoining)?.terrain).toBeUndefined();
  expect(water(lake)).toMatchObject({ terrain: "lake", mask: 0 });
});
