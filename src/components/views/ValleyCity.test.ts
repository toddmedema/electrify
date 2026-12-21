import { drawCity } from "./ValleyCity";

it("keeps window reflections below the quay and under the tower through a slow wave", () => {
  const rect = jest.fn();
  const c = {
    save: jest.fn(),
    restore: jest.fn(),
    translate: jest.fn(),
    beginPath: jest.fn(),
    moveTo: jest.fn(),
    quadraticCurveTo: jest.fn(),
    lineTo: jest.fn(),
    fill: jest.fn(),
  };
  const sample = (t: number, threshold = 0) => {
    rect.mockClear();
    drawCity({
      c: c as unknown as CanvasRenderingContext2D,
      district: [
        [],
        [],
        [
          {
            x: 792,
            height: 100,
            windows: [{ u: 9, z: 9, threshold }],
            reflections: [20, 20, 20, 20],
          },
        ],
      ],
      right: 1280,
      t,
      light: 0,
      tone: () => "wall",
      rect,
      shape: jest.fn(),
      steel: "steel",
      lamp: "lamp",
    });
    return rect.mock.calls.filter(
      ([color, , , , height]) => color === "lamp" && height < 4,
    );
  };
  expect(sample(0, 1)).toHaveLength(0);
  const start = sample(0);
  expect(start.length).toBeGreaterThan(0);
  for (const [, x, y] of start) {
    expect(x).toBeGreaterThanOrEqual(792);
    expect(y).toBeGreaterThan(450);
  }
  expect(sample(Math.PI / 2.5)).not.toEqual(start);
  expect(sample((2 * Math.PI) / 2.5)[0][1]).toBeCloseTo(start[0][1]);
});
