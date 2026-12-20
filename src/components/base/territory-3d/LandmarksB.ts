import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import type { MapModel, RGB, Vec3 } from "./Types";

const limestone = rgb("#e8dfc8"),
  snow = rgb("#f5fbff"),
  slate = rgb("#364a62"),
  copper = rgb("#ce553a"),
  water = rgb("#219ec6");
const light = [0.1, 0, 0] as const;
function model(
  key: string,
  height: number,
  body: MeshBuilder,
  lamps: MeshBuilder,
): MapModel {
  return {
    key,
    height,
    footprint: 0.9,
    terminals: [],
    parts: [
      { mesh: body.build(), castsShadow: true, receivesShadow: true },
      { mesh: lamps.build(), material: "city-window" },
    ],
  };
}

export function CAMountains(): MapModel {
  const body = new MeshBuilder(),
    lamps = new MeshBuilder();
  const rock = rgb("#938a80");
  body.cylinder([0, 0, 0], 0.45, 0.41, 0.036, rgb("#769967"), 9);
  // Impound the high lake between two granite ridges. The rear summit closes the bowl.
  body.cylinder([0, 0, -0.19], 0.29, 0.21, 0.19, rock, 8);
  body.cylinder([0, 0.19, -0.19], 0.211, 0.211, 0.01, water, 8);
  for (const [x, z, r, h] of [
    [-0.23, -0.106, 0.23, 0.345],
    [0.22, -0.136, 0.24, 0.32],
    [-0.065, -0.31, 0.144, 0.4],
    [0.107, -0.29, 0.118, 0.315],
  ]) {
    body.cylinder([x, 0, z], r, r * 0.57, 0.205, rock, 7);
    body.cylinder(
      [x, 0.205, z],
      r * 0.57,
      r * 0.2,
      (h - 0.205) * 0.69,
      rgb("#abb2bb"),
      7,
    );
    body.cylinder(
      [x, h - (h - 0.205) * 0.31, z],
      r * 0.2,
      0,
      (h - 0.205) * 0.31,
      snow,
      7,
    );
  }
  // Concrete crest and paired steel penstocks lead to the low turbine hall.
  body.groundedBox([0, 0.215, -0.006], [0.32, 0.061], limestone);
  body.box([0, 0.217, -0.006], [0.34, 0.01, 0.03], slate);
  for (const x of [-0.06, 0.06]) {
    body.groundedBox([x, 0.156, 0.062], [0.055, 0.08], rock);
    body.groundedBox([x, 0.086, 0.152], [0.055, 0.062], rock);
    body.beam([x, 0.184, 0.017], [x, 0.065, 0.244], 0.026, slate, 8);
    body.beam([x, 0.197, 0.017], [x, 0.078, 0.244], 0.013, rgb("#a9d3d7"), 6);
  }
  body.groundedBox([0, 0.109, 0.263], [0.218, 0.112], limestone);
  body.box([0, 0.118, 0.263], [0.237, 0.022, 0.13], copper);
  body.groundedBox([0, 0.039, 0.369], [0.125, 0.098], water);
  for (const x of [-0.066, 0, 0.066])
    lamps.box([x, 0.078, 0.319], [0.042, 0.028, 0.005], light);
  for (const side of [-1, 1]) {
    for (const [x, z, h] of [
      [0.311, 0.099, 0.155],
      [0.223, 0.164, 0.105],
      [0.178, 0.264, 0.088],
      [0.363, 0.011, 0.145],
    ]) {
      body.cylinder([x * side, 0.022, z], 0.055, 0, h, rgb("#245d4d"), 6);
      body.cylinder(
        [x * side, 0.022 + h * 0.38, z],
        0.041,
        0,
        h * 0.8,
        rgb("#418259"),
        6,
      );
    }
  }
  return model("CAMountains", 0.4, body, lamps);
}

export function Hamburg(): MapModel {
  const body = new MeshBuilder(),
    lamps = new MeshBuilder();
  body.cylinder([0, 0, 0], 0.458, 0.458, 0.012, water, 12);
  body.groundedBox([0, 0.045, -0.043], [0.651, 0.403], rgb("#a18b79"));
  body.box([0, 0.05, -0.043], [0.66, 0.016, 0.41], limestone);
  body.groundedBox([0, 0.172, -0.05], [0.554, 0.271], rgb("#af4f38"));
  for (const y of [0.094, 0.141]) {
    for (let i = -5; i <= 5; i++)
      body.box([i * 0.048, y, 0.086], [0.024, 0.021, 0.006], slate);
  }
  lamps.box([0, 0.182, -0.05], [0.529, 0.019, 0.249], light);
  // A continuous scalloped parapet with different crests on the river and city faces.
  const front = [
    0.464, 0.371, 0.328, 0.315, 0.328, 0.368, 0.325, 0.306, 0.313, 0.34, 0.405,
  ];
  const back = [
    0.38, 0.336, 0.325, 0.353, 0.414, 0.357, 0.332, 0.326, 0.348, 0.392, 0.475,
  ];
  const pane = rgb("#5694b8"),
    sky = rgb("#bdedf5");
  const rim = (i: number, rear: boolean): Vec3 => [
    (i - 5) * 0.056,
    rear ? back[i] : front[i],
    rear ? -0.19 : 0.09,
  ];
  const sill = ([x, , z]: Vec3): Vec3 => [x, 0.192, z];
  const wall = (a: Vec3, b: Vec3) => {
    body.quad(sill(a), sill(b), b, a, pane, pane, sky, sky);
    body.beam(a, b, 0.009, snow);
    body.beam(sill(a), a, 0.004, limestone);
  };
  for (let i = 0; i < front.length - 1; i++) {
    const a = rim(i, false),
      b = rim(i + 1, false),
      c = rim(i + 1, true),
      d = rim(i, true);
    wall(a, b);
    wall(c, d);
    body.quad(a, b, c, d, snow);
  }
  wall(rim(0, true), rim(0, false));
  wall(rim(10, false), rim(10, true));
  for (const y of [0.222, 0.26, 0.295])
    body.box([0, y, 0.091], [0.56, 0.007, 0.005], sky);
  // Harbor ferry and its split wake in front of the quay.
  body.box([0.097, 0.026, 0.277], [0.2, 0.029, 0.066], copper);
  body.box([0.091, 0.051, 0.277], [0.144, 0.028, 0.055], snow);
  body.box([0.092, 0.052, 0.305], [0.124, 0.012, 0.004], slate);
  for (const side of [-1, 1])
    body.beam(
      [0.002, 0.014, 0.277 + 0.027 * side],
      [-0.183, 0.014, 0.277 + 0.066 * side],
      0.006,
      snow,
    );
  return model("Hamburg", 0.485, body, lamps);
}

export function Toronto(): MapModel {
  const body = new MeshBuilder(),
    lamps = new MeshBuilder();
  body.cylinder([0, 0, 0], 0.451, 0.42, 0.02, rgb("#749852"), 10);
  body.cylinder([0, 0.02, 0], 0.356, 0.356, 0.009, rgb("#bdb6ae"), 10);
  // Rail corridor beside the retractable stadium dome.
  for (const z of [0.247, 0.305]) {
    body.box([0, 0.019, z], [0.63, 0.038, 0.042], slate);
    for (const dz of [-0.012, 0.012])
      body.box([0, 0.041, z + dz], [0.63, 0.006, 0.005], limestone);
  }
  body.cylinder([-0.162, 0.029, 0.008], 0.177, 0.177, 0.074, slate, 16);
  body.cylinder([-0.162, 0.103, 0.008], 0.18, 0.137, 0.047, rgb("#bcd3e3"), 16);
  body.cylinder([-0.162, 0.15, 0.008], 0.137, 0.07, 0.024, snow, 16);
  for (const x of [-0.224, -0.162, -0.1])
    body.box([x, 0.162, 0.008], [0.012, 0.029, 0.18], limestone);
  // Three broad buttresses taper to a single shaft below the circular observation deck.
  const x = 0.126;
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3;
    body.beam(
      [x + 0.083 * Math.sin(angle), 0.032, 0.083 * Math.cos(angle)],
      [x, 0.384, 0],
      0.022,
      limestone,
      5,
    );
  }
  const ring = (y: number, base: number, top: number, h: number, color: RGB) =>
    body.cylinder([x, y, 0], base, top, h, color, 16);
  ring(0.029, 0.056, 0.026, 0.33, limestone);
  ring(0.359, 0.036, 0.098, 0.044, limestone);
  ring(0.403, 0.098, 0.098, 0.026, slate);
  lamps.cylinder([x, 0.429, 0], 0.101, 0.101, 0.014, light, 16);
  ring(0.443, 0.102, 0.061, 0.026, snow);
  ring(0.469, 0.028, 0.018, 0.064, limestone);
  ring(0.533, 0.039, 0.034, 0.025, slate);
  ring(0.558, 0.015, 0.009, 0.087, copper);
  for (const y of [0.57, 0.602]) ring(y, 0.015, 0.014, 0.016, snow);
  for (const [tx, tz] of [
    [-0.32, 0.169],
    [-0.26, 0.185],
    [0.287, 0.159],
    [0.34, 0.068],
    [0.281, -0.126],
  ]) {
    body.cylinder([tx, 0.02, tz], 0.046, 0.029, 0.067, rgb("#38744d"), 7);
  }
  return model("Toronto", 0.645, body, lamps);
}
