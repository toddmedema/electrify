import { buildProgress, BUILD_SECONDS } from "./ValleyBuild";
const widths = [38, 26, 23, 32, 30];

type Waterfront = {
  c: CanvasRenderingContext2D;
  district: {
    x: number;
    height: number;
    windows: { u: number; z: number; threshold: number }[];
    reflections: number[];
  }[][];
  right: number;
  t: number;
  light: number;
  tone: (night: number, day: number, dusk?: number) => string;
  rect: (color: string, x: number, y: number, w: number, h: number) => void;
  shape: (color: string, ...points: number[]) => void;
  steel: string;
  lamp: string;
};

export function drawCity(
  { c, district, right, t, light, tone, rect, shape, steel, lamp }: Waterfront,
  age = BUILD_SECONDS,
) {
  // Keep the start of the quay at the same fraction of the visible valley.
  // Crop the far towers instead of squeezing the buildings and reflections.
  if (age <= 2) return;
  const offset = (right - 1280) * (792 / 1280);
  c.save();
  c.translate(offset, 0);
  const walls = [
    tone(0x303566, 0x7192ae, 0x88567f),
    tone(0x222954, 0x49688a, 0x563f66),
    steel,
  ];
  const glass = tone(0x374578, 0x62a6b4, 0x864f78);
  const trim = tone(0x626795, 0xb4d4da, 0xe99480);
  const white = tone(0xb8c9ef, 0xfffcf0, 0xffdfb7);
  let quayEnd = 1280;
  for (const [k, row] of district.entries()) {
    const y = 436 + k * 5;
    for (const [i, { x, height, windows, reflections }] of row.entries()) {
      if (x + offset > right) break;
      // Low waterfront blocks expose the taller towers behind them.
      const start = 2.5 + (2 - k) * 2.3 + ((i * 7) % 15) * 0.38;
      const progress = buildProgress(age, start, 2.5);
      if (!progress) continue;
      const h = (k === 2 ? height * 0.56 : height) * progress;
      const roof = y - h;
      const style = (i + 2 * k) % 5;
      const w = widths[style];
      quayEnd = Math.max(quayEnd, x + w);
      const wall = style === 1 && k !== 2 ? glass : walls[k];
      rect(wall, x, roof, w, h);
      rect(trim, x, roof, 3, h);
      if (style === 0 || style === 3) {
        rect(wall, x + 4, roof - 6 * progress, w - 10, 7 * progress);
        rect(wall, x + 8, roof - 10 * progress, 9, 5 * progress);
      } else if (style === 2) {
        shape(
          wall,
          x,
          roof + 1,
          x,
          roof - 14 * progress,
          x + w,
          roof - 5 * progress,
          x + w,
          roof + 1,
        );
        rect(trim, x, roof - 14 * progress, 3, 15 * progress);
      }
      const power = Math.min(
        1,
        Math.max(0, 0.7 - light * 1.3 + 0.4 * Math.sin(i * 6 + k)),
      );
      let hasLitWindow = false;
      for (const { u, z, threshold } of windows) {
        if (z + 4 > h || u + 4 > w) continue;
        if (threshold < power) hasLitWindow = true;
        rect(threshold < power ? lamp : "#95cfff52", x + u - 2, roof + z, 4, 4);
      }
      if (style === 4) {
        for (let z = 6; z < h; z += 8) rect(trim, x - 2, roof + z, w + 3, 1.5);
      }
      if (reflections.length && hasLitWindow) {
        c.globalAlpha = power;
        // The quay ends at y=450. Keep the nearest glints under their building.
        for (const [j, width] of reflections.entries()) {
          const sway = Math.min(7, (w - width) / 2) * Math.sin(j + t * 2.5);
          rect(lamp, x + (w - width) / 2 + sway, 453 + j * 4, width, 1.6);
        }
        c.globalAlpha = 1;
      }
    }
    // Harbour Centre's flared observation deck rises above the waterfront.
    if (k === 0 && age > BUILD_SECONDS - 3.5) {
      if (age < BUILD_SECONDS) {
        c.save();
        c.translate(0, 436);
        c.scale(1, buildProgress(age, BUILD_SECONDS - 3.5, 3.5));
        c.translate(0, -436);
      }
      rect(walls[1], 843, 309, 11, 127);
      rect(trim, 843, 309, 3, 127);
      rect(steel, 848, 266, 2, 33);
      shape(steel, 829, 300, 869, 300, 858, 314, 840, 314);
      rect(tone(0xffde83, 0xb4d4da, 0xffb282), 830, 299, 38, 5);
      rect(steel, 828, 296, 42, 3);
      rect(steel, 837, 291, 24, 5);
      if (age < BUILD_SECONDS) c.restore();
    }
  }
  // The five white sails of Canada Place sit on a low pier.
  if (age > 14) {
    rect(steel, 881, 425, 112, 20);
    rect(glass, 885, 432, 104, 7);
    for (let x = 887; x < 987; x += 20) {
      const progress = buildProgress(age, 14 + (x - 887) / 40, 1.5);
      if (!progress) continue;
      if (progress < 1) {
        c.save();
        c.translate(0, 425);
        c.scale(1, progress);
        c.translate(0, -425);
      }
      c.beginPath();
      c.moveTo(x, 394);
      c.quadraticCurveTo(x + 6, 409, x + 25, 418);
      c.lineTo(x + 20, 427);
      c.lineTo(x - 3, 427);
      c.fillStyle = white;
      c.fill();
      shape(trim, x, 394, x + 4, 427, x - 4, 427);
      if (progress < 1) c.restore();
    }
  }
  rect(steel, 792, 444, (quayEnd - 792) * buildProgress(age, 2, 1), 6);
  c.restore();
}
