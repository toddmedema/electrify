import { useEffect, useRef } from "react";
import { drawCity } from "./ValleyCity";
import { drawClouds } from "./ValleyClouds";

const tau = Math.PI * 2;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
// A single east-west tracker follows the sun's horizontal position.
// Ease into the flat overnight position during twilight.
export function solarTilt(phase: number) {
  const daylight = clamp(1 + 3 * Math.sin(phase));
  return -0.43 * Math.cos(phase) * daylight * daylight * (3 - 2 * daylight);
}

export function valleyForeground(right: number, width = right) {
  const narrow = right < 720;
  // Reserve enough ground for one tracker before fitting the dam. Keep the
  // dam centered where possible. Preserve the 96px bank at 760px tall.
  const reserve = Math.min((96 * 720) / 760, right * 0.22);
  const span = Math.min(590, right * 0.96 - reserve);
  const center = Math.min(right / 2, right - reserve - span / 2);
  const shoulder = right - (center + span / 2);
  const bankTop = 627;
  // The projected panel reaches 57 units either side. Leave another five
  // for clearance and limit height so both rows fit below the railway.
  const pitch = Math.min(124 * 0.76, shoulder);
  const scale = pitch / 124;
  // Leave the centered home links a 700 px clear strip in the front row.
  const frontRoom = Math.min(shoulder, ((width - 700) / 2) * (right / width));
  const racks = [];
  for (let row = 0; row < (narrow ? 1 : 2); row++) {
    const footY = narrow ? 638 : 634 + row * 75;
    const room = row ? frontRoom : shoulder;
    const stagger = Math.max(0, Math.min(row * 25, room - pitch));
    for (let i = 0; i < (narrow ? 1 : 3); i++) {
      if (stagger + (i + 1) * pitch > room) break;
      const x = right - stagger - (i + 0.5) * pitch;
      racks.push({ x, footY, scale });
    }
  }
  return { narrow, span, center, racks, bankTop };
}

// Generate in scene order once so skipping hidden objects never shifts the seed.
function createLandscape(width: number) {
  let seed = 741;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const star = () => ({
    x: rand() * width,
    y: rand() * 365,
    r: rand() * 1.35,
  });
  const stars = Array.from({ length: 215 }, star);
  const cloud = () => ({
    offset: rand() * (width + 420),
    y: 25 + rand() * 270,
    alpha: 0.24 + rand() * 0.44,
  });
  const clouds = Array.from({ length: 17 }, cloud);
  const peaks = Array.from({ length: 12 }, () => 223 + rand() * 103);
  function ridgeHeight(k: number, i: number) {
    const x = i * 3;
    return (
      346 +
      k * 27 +
      25 * Math.sin(0.013 * x + k) +
      8 * Math.sin(0.032 * x) -
      rand() * 5
    );
  }
  const ridges = Array.from({ length: 3 }, (_, k) =>
    Array.from({ length: Math.ceil(1280 / 3) }, (_, i) => ridgeHeight(k, i)),
  );
  const ripple = () => ({
    offset: rand() * width,
    y: 441 + rand() * 190,
    alpha: 0.12 + rand() * 0.36,
    width: rand() * 46,
  });
  const ripples = Array.from({ length: 400 }, ripple);
  const district = Array.from({ length: 3 }, (_, k) =>
    Array.from({ length: 15 }, (_, i) => {
      const x = 787 + i * 35 + rand() * 18;
      const height =
        20 + rand() * 105 * (1 - k * 0.33) + 44 * Math.sin(i * 0.55) ** 2;
      const windows = [];
      for (let z = 9; z < height; z += 8)
        for (let u = 9; u < 30; u += 6)
          windows.push({ u, z, threshold: rand() });
      const reflections =
        k === 2 ? Array.from({ length: 14 }, () => rand() * 22) : [];
      return { x, height, windows, reflections };
    }),
  );
  function hill(x: number, y: number, width: number) {
    const trees = Array.from({ length: 54 }, () => {
      const q = rand() * 2 - 1;
      return {
        x: x + q * width,
        y: y - 43 * Math.sqrt(1 - q * q),
        r: 14 + rand() * 51,
      };
    });
    // Include overhanging branches when fitting a hill against the reservoir.
    const left = Math.min(x - width, ...trees.map((t) => t.x - t.r * 0.22));
    const right = Math.max(x + width, ...trees.map((t) => t.x + t.r * 0.22));
    return { x, y, width, trees, left, right };
  }
  const back = hill(118, 478, 264);
  const middle = [hill(41, 518, 204), hill(1254, 535, 247)];
  const front = [hill(1104, 641, 343), hill(102, 641, 311)];
  const forest = Array.from({ length: 38 }, () => ({
    x: rand() * 367,
    r: 57 + rand() * 150,
  }));
  // Extend the scenery after generating the original valley so resizing
  // never re-rolls the skyline, trees or the first mountain range.
  const extra = (width - 1280) / 1280;
  while (peaks.length * 119 - 17 < width) peaks.push(223 + rand() * 103);
  for (const [k, ridge] of ridges.entries()) {
    while (ridge.length * 3 < width) ridge.push(ridgeHeight(k, ridge.length));
  }
  for (let i = 0; i < extra * 215; i++) stars.push(star());
  for (let i = 0; i < extra * 17; i++) clouds.push(cloud());
  for (let i = 0; i < extra * 400; i++) ripples.push(ripple());
  return {
    width,
    stars,
    clouds,
    peaks,
    ridges,
    ripples,
    district,
    back,
    middle,
    front,
    forest,
  };
}
let landscape: ReturnType<typeof createLandscape> | undefined;

function paint(c: CanvasRenderingContext2D, t: number) {
  const w = c.canvas.width,
    h = c.canvas.height;
  // Fit the full height and reveal more terrain on wide screens.
  const scale = h / 720;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  const right = w / scale;
  const width = Math.max(1280, Math.ceil(right));
  if (landscape?.width !== width) landscape = createLandscape(width);
  const scene = landscape;
  const { sin, cos } = Math;
  const phase = (t * tau) / 30,
    sun = sin(phase);
  const light = clamp(0.5 + sun * 1.9),
    dusk = clamp(1 - Math.abs(sun) * 1.85);
  function tone(n: number, d: number, s = d) {
    const channel = (bits: number) => {
      const a = (n >> bits) & 255,
        b = (d >> bits) & 255,
        e = (s >> bits) & 255;
      return Math.round((a + (b - a) * light) * (1 - dusk) + e * dusk);
    };
    return "rgb(" + channel(16) + "," + channel(8) + "," + channel(0) + ")";
  }
  type Fill = string | CanvasGradient;
  function rect(color: Fill, x: number, y: number, a: number, b: number) {
    c.fillStyle = color;
    c.fillRect(x, y, a, b);
  }
  function orb(color: Fill, x: number, y: number, r: number) {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    c.fillStyle = color;
    c.fill();
  }
  function shape(color: Fill, ...v: number[]) {
    c.beginPath();
    for (let i = 0; i < v.length; i += 2) c.lineTo(v[i], v[i + 1]);
    c.fillStyle = color;
    c.fill();
  }
  function line(color: string, size: number, ...v: number[]) {
    c.beginPath();
    for (let i = 0; i < v.length; i += 2) c.lineTo(v[i], v[i + 1]);
    c.lineWidth = size;
    c.strokeStyle = color;
    c.stroke();
  }
  function glow(x: number, y: number, r: number, color: string) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + "00");
    orb(g, x, y, r);
  }
  function gradient(a: number, b: number, ...colors: string[]) {
    const g = c.createLinearGradient(0, a, 0, b);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  }
  const { narrow, span, center, racks, bankTop } = valleyForeground(right, w);
  // The outer gate piers sit 191 units from the center in dam coordinates.
  const channel = span * (191 / 600);
  const leftBank = center - channel;
  const rightBank = center + channel;
  const horizon = tone(0x5767a8, 0xfef8dc, 0xffce82);
  rect(
    gradient(
      0,
      420,
      tone(0x081330, 0x398fd2, 0x523c89),
      tone(0x203572, 0x95e1ff, 0xee7585),
      horizon,
    ),
    0,
    0,
    width,
    720,
  );
  if (light < 1) {
    for (const [i, { x, y, r }] of scene.stars.entries()) {
      if (x - r > right) continue;
      c.globalAlpha = (1 - light) * (0.6 + 0.39 * sin(t * 3 + i));
      orb("#d6fdff", x, y, r);
    }
    c.globalAlpha = 1;
  }
  // Both lights cross the same horizon half a cycle apart. Keep drawing
  // past the horizon so the terrain, not a change in opacity, hides each limb.
  for (const moon of [false, true]) {
    const direction = moon ? -1 : 1;
    const x = right * (0.5 - direction * 0.4 * cos(phase));
    const y = 342 - direction * 294 * sun;
    if (y > 440) continue;
    c.globalAlpha = clamp((440 - y) / 98);
    glow(x, y, 192, moon ? "#90cbff6a" : "#ffea87fa");
    c.globalAlpha = 1;
    if (moon) {
      // Tilt the tips toward the upper right and lower left. The inner
      // curve bows out to 21 units, leaving a six-unit rim at its widest.
      c.save();
      c.translate(x, y);
      c.rotate(Math.PI / 6);
      c.beginPath();
      c.arc(0, 0, 27, -Math.PI / 2, Math.PI / 2);
      c.bezierCurveTo(28, 21, 28, -21, 0, -27);
      c.fillStyle = "#f0ffff";
      c.fill();
      c.restore();
    } else {
      orb("#fffcd1", x, y, 47);
    }
  }
  drawClouds({ c, clouds: scene.clouds, t, right, tone, period: width + 420 });
  // Snow ridges and foothills
  const face = tone(0x333d78, 0x87b5d5, 0xbb7791),
    shade = tone(0x253565, 0x5c8bb8, 0x865a83),
    snow = tone(0x677cb1, 0xfff8f0, 0xffcdab);
  for (const [i, y] of scene.peaks.entries()) {
    const x = i * 119 - 17;
    if (x - 196 > right) break;
    shape(
      face,
      x - 196,
      425,
      x - 66,
      y + 54,
      x - 55,
      y + 53,
      x,
      y,
      x + 207,
      425,
    );
    shape(
      shade,
      x,
      y,
      x + 35,
      y + 23,
      x + 64,
      y + 32,
      x + 239,
      425,
      x + 39,
      425,
      x + 7,
      y + 83,
      x + 29,
      y + 98,
    );
    shape(
      snow,
      x - 55,
      y + 53,
      x,
      y,
      x + 35,
      y + 23,
      x + 64,
      y + 32,
      x + 87,
      y + 55,
      x + 17,
      y + 23,
      x + 29,
      y + 50,
      x - 4,
      y + 25,
      x - 28,
      y + 51,
      x - 21,
      y + 33,
    );
  }
  const ridgeColors = [
    tone(0x26346b, 0x558fa9, 0x885276),
    tone(0x1e315b, 0x3a8290, 0x61486f),
    tone(0x102748, 0x337572, 0x42416a),
  ];
  for (const [k, ridge] of scene.ridges.entries()) {
    c.fillStyle = ridgeColors[k];
    for (let i = 0; i * 3 < right; i++) {
      const y = ridge[i];
      c.fillRect(i * 3, y, 3, 452 - y);
    }
  }
  const steel = tone(0x0c1935, 0x234466, 0x292140),
    lamp = "#ffde83";
  rect(
    gradient(
      440,
      715,
      tone(0x455992, 0x84ceda, 0xffb283),
      tone(0x182757, 0x298eb6, 0x894478),
      steel,
    ),
    0,
    440,
    width,
    280,
  );
  c.fillStyle = horizon;
  for (const { offset, y, alpha, width } of scene.ripples) {
    const x = (offset + t * 6) % scene.width;
    if (x > right) continue;
    c.globalAlpha = alpha;
    c.fillRect(x, y, width, 1.4);
  }
  c.globalAlpha = 1;
  drawCity({
    c,
    district: scene.district,
    right,
    t,
    light,
    tone,
    rect,
    shape,
    steel,
    lamp,
  });
  function tree(x: number, y: number, r: number, color: string) {
    if (x - r * 0.22 > right || x + r * 0.22 < 0) return;
    rect(color, x - r * 0.035, y - r * 0.5, r * 0.07, r * 0.5);
    for (let i = 0; i < 3; i++) {
      const a = y - r + i * r * 0.18,
        b = r * (0.15 + i * 0.033);
      shape(
        color,
        x,
        a,
        x + b,
        a + r * 0.46,
        x,
        a + r * 0.43,
        x - b,
        a + r * 0.46,
      );
    }
  }
  function hill(
    { x, y, width, trees }: typeof scene.back,
    color: string,
    offset = 0,
  ) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x + offset, y, width, 49, 0, Math.PI, tau);
    c.fill();
    for (const treeData of trees)
      tree(treeData.x + offset, treeData.y, treeData.r, color);
  }
  // Slide the whole headland west with the crop. Keep the innermost
  // turbine on screen and leave room for its 56-unit blades beside the menu.
  const windOffset = Math.min(0, Math.max(46, right * 0.29 - 56) - 309);
  hill(scene.back, tone(0x122247, 0x236160, 0x313357), windOffset);
  function turbine(origin: number, y: number, r: number) {
    // Once the hub leaves the frame, carry its blades off the edge quickly.
    const hub = origin + windOffset;
    const x = hub < 0 ? 2 * hub : hub;
    if (x + r < 0) return;
    const white = tone(0x9badce, 0xfffcf0, 0xffd5ad);
    shape(
      white,
      x - 5,
      y,
      x - 1.8,
      y - r * 1.46,
      x + 1.8,
      y - r * 1.46,
      x + 5,
      y,
    );
    c.save();
    c.translate(x, y - r * 1.46);
    c.rotate(t * 1.42 + origin);
    for (let i = 0; i < 3; i++) {
      shape(
        white,
        0,
        0,
        -r * 0.05,
        -r * 0.22,
        0,
        -r,
        r * 0.03,
        -r * 0.19,
        r * 0.018,
        0,
      );
      c.rotate(tau / 3);
    }
    orb(steel, 0, 0, r * 0.055);
    orb(white, 0, 0, r * 0.035);
    c.restore();
  }
  turbine(309, 451, 56);
  turbine(206, 431, 88);
  turbine(53, 454, 120);
  // On phones the raised dam meets the middle headland as well.
  const [west, east] = scene.middle;
  hill(west, steel, narrow ? Math.min(0, leftBank - west.right) : 0);
  hill(east, steel, width - 1280);
  // Raise the foreground on narrow screens to clear the footer.
  if (narrow) c.translate(0, -72);
  // Elevated electric railway
  for (let x = 0; x < right + 1; x += 104) {
    shape(
      steel,
      x,
      555,
      x + 38,
      555,
      x + 25,
      575,
      x + 23,
      660,
      x + 9,
      660,
      x + 9,
      575,
    );
    line(steel, 2, x + 3, 555, x + 3, 523, x + 15, 523);
  }
  line(steel, 1, 0, 524, width, 524);
  rect(steel, 0, 551, width, 10);
  rect(tone(0x58648b, 0xc49574, 0xdd856d), 0, 551, width, 3);
  const trainX = ((t * 142 + 146) % (width + 780)) - 80;
  for (let i = 0; i < 7; i++) {
    const x = trainX - i * 93;
    if (x < 0 || x - 96 > right) continue;
    rect(steel, x - 96, 545, 96, 6);
    shape("#ece8d9", x - 91, 547, x - 91, 530, x - 14, 530, x, 543, x, 547);
    rect("#d6533b", x - 91, 542, 87, 4);
    for (let j = 0; j < 8; j++)
      rect(light > 0.6 ? steel : lamp, x - 86 + j * 9, 533, 7, 6);
  }
  glow(trainX, 543, 32, "#ffe69aaa");
  // Leave the channel between the banks open to the reservoir.
  rect(steel, 0, bankTop, leftBank, 165);
  rect(steel, rightBank, bankTop, right - rightBank, 165);
  const foreground = tone(0x101931, 0x285150, 0x262445);
  // Shift only hills that intrude on the intake, including their widest branches.
  const [eastHill, westHill] = scene.front;
  hill(eastHill, foreground, Math.max(width - 1280, rightBank - eastHill.left));
  hill(westHill, foreground, Math.min(0, leftBank - westHill.right));
  const pine = tone(0x070f22, 0x153849, 0x211a39);
  for (const { x, r } of scene.forest) {
    if (x + r * 0.22 < leftBank) tree(x, 735, r, pine);
  }
  // The river runs through the gap between the wooded banks. Fit the same
  // structure below the railway on phones, where the scene is cropped on the right.
  function hydroDam() {
    c.save();
    // Mirror the wings about a whole device pixel. On a fractional center their
    // antialiased edges meet halfway and leave a hairline of lake between them.
    const pixel = c.getTransform().a;
    const mid = Math.round(center * pixel) / pixel;
    c.translate(mid, narrow ? 610 : 582);
    const damWidth = span / 600;
    const damHeight = narrow ? 0.8 : 1;
    c.scale(damWidth, damHeight);
    const concrete = tone(0x374769, 0x91adb5, 0x837a8b);
    const edge = tone(0x7685a5, 0xf6edcf, 0xffc49b);
    const shade = tone(0x182847, 0x496981, 0x484464);
    const foam = tone(0x86badd, 0xecffff, 0xffeee1);
    const water = tone(0x3687ae, 0x54cbd2, 0x79a9c4);
    const deep = tone(0x091831, 0x103f59, 0x1a284b);
    const bottom = narrow ? 228 : 138;
    const river = gradient(
      74,
      bottom,
      tone(0x245478, 0x2586a2, 0x445080),
      deep,
      steel,
    );
    // Continue the right abutment out to the edge of the canvas. Overlap
    // its rock faces and let the river carve the lower shoreline.
    const edgeX = ((right - mid) * 600) / span;
    shape(foreground, 296, -14, edgeX, 2, edgeX, bottom, 230, bottom, 230, 90);
    shape(pine, 296, 29, 320, 57, 305, 85, 342, bottom, 252, bottom, 246, 94);
    // Cut the waterline into both banks, widening downstream.
    shape(
      river,
      -210,
      66,
      210,
      66,
      213,
      88,
      179,
      96,
      233,
      108,
      216,
      115,
      330,
      bottom,
      -344,
      bottom,
      -215,
      116,
      -236,
      110,
      -168,
      94,
      -210,
      87,
    );
    for (let i = 0; i < 85; i++) {
      const f = (i * 0.618 + t * 0.15) % 1;
      const x = (((i * 73) % 101) / 50 - 1) * (146 + f * 68);
      c.globalAlpha = 0.1 + 0.28 * sin(f * Math.PI);
      rect(
        i % 4 ? water : foam,
        x,
        82 + f * (bottom - 82),
        3 + (i % 13) * (1 + f),
        1 + f,
      );
    }
    c.globalAlpha = 1;
    // Mirrored concrete wings, gate piers and spillways.
    const face = gradient(0, 80, concrete, shade, steel);
    const cascade = gradient(
      18,
      82,
      foam,
      water,
      tone(0x38739b, 0x3799bb, 0x557ba6),
      foam,
    );
    // On phones run four gates per side all the way to the center pier.
    // Both layouts end at the same outer abutment.
    const powerhouse = w >= 600;
    const gates = powerhouse ? 3 : 4;
    const pitch = powerhouse ? 41 : 46;
    const firstGate = 148 - (gates - 1) * pitch;
    for (const side of [-1, 1]) {
      c.save();
      c.scale(side, 1);
      shape(face, 0, 7, 190, 7, 286, -10, 260, 50, 189, 79, 0, 79);
      shape(shade, 190, 7, 286, -10, 260, 50, 189, 79);
      shape(edge, 190, 5, 286, -12, 286, -8, 190, 10);
      for (let i = 0; i < gates; i++) {
        const x = firstGate + i * pitch;
        rect(steel, x, 10, 32, 18);
        rect(shade, x + 2, 12, 28, 4);
        // The falling sheets flare out at the foot of the dam.
        c.fillStyle = cascade;
        c.beginPath();
        c.moveTo(x, 19);
        c.lineTo(x + 32, 19);
        c.quadraticCurveTo(x + 32, 58, x + 39, 82);
        c.lineTo(x - 7, 82);
        c.quadraticCurveTo(x, 58, x, 19);
        c.fill();
        for (let j = 0; j < 10; j++) {
          const f = (t * 0.92 + j * 0.37 + i * 0.61 + side * 0.17 + 1) % 1;
          const dx = ((j * 17) % 31) - 15;
          c.globalAlpha = 0.32 + 0.35 * f;
          rect(
            foam,
            x + 16 + dx * (1 + 0.24 * f * f),
            20 + 49 * f * f,
            1.5,
            3 + 10 * f,
          );
        }
        c.globalAlpha = 1;
        // Match the bubble height to its width even on a narrow spillway.
        c.save();
        c.scale(1, damWidth / damHeight);
        for (let j = 0; j < 8; j++) {
          const wave = sin(6 * t + j * 2 + x * side);
          orb(
            j % 3 ? foam : water,
            x - 5 + j * 6,
            ((81 + wave * 1.6) * damHeight) / damWidth,
            4.6 + wave,
          );
        }
        c.restore();
        rect(foam, x + 3, 90 + sin(4 * t + x), 23, 1.5);
        const pier = Math.max(0, x - (pitch - 32));
        rect(concrete, pier, 1, x - pier, 22);
        // Phones put the innermost gates against the center, where both wings'
        // lit edges would double up into one bright stripe down the middle pier.
        if (pier > 0) rect(edge, pier, 1, 3, 22);
      }
      rect(concrete, 180, 0, 11, 74);
      rect(edge, 180, 0, 3, 74);
      rect(steel, 0, 5, 191, 5);
      rect(edge, 0, 3, 191, 2);
      // Both wings share the center lamp on the uninterrupted deck.
      const firstLamp = powerhouse ? firstGate - 7 : side === 1 ? 0 : pitch;
      for (let x = firstLamp; x < 192; x += pitch) {
        rect(steel, x - 1, -5, 2, 9);
        rect(lamp, x - 2, -6, 4, 2);
      }
      // Jagged abutments below the trees.
      shape(
        foreground,
        300,
        -17,
        300,
        110,
        219,
        104,
        245,
        97,
        195,
        85,
        207,
        55,
        237,
        44,
        247,
        16,
      );
      shape(pine, 300, 25, 300, 103, 241, 96, 260, 90, 218, 80, 248, 66);
      c.restore();
    }
    if (powerhouse) {
      rect(shade, -53, 4, 106, 68);
      rect(steel, -57, 0, 114, 8);
      rect(edge, -57, 0, 114, 2);
      // Recessed ventilation louvers between the powerhouse's concrete piers.
      for (const x of [-44, -12, 20]) {
        rect(deep, x, 18, 24, 33);
        for (let y = 21; y < 50; y += 6) rect(shade, x, y, 24, 2);
      }
      rect(steel, -62, 57, 124, 20);
      rect(concrete, -62, 57, 124, 3);
      for (let x = -54; x < 54; x += 28) rect(deep, x, 64, 22, 13);
    }
    c.restore();
  }
  hydroDam();
  // Project the rotating east-west axis while keeping the depth axis fixed.
  const tilt = solarTilt(phase);
  const glass = tone(0x223465, 0x16519b, 0x463962);
  const reflection = tone(0x495a94, 0x92defe, 0xffa489);
  const rim = tone(0x7c8fb3, 0xebfbff, 0xffe0b9);
  const post = tone(0x516683, 0x67899e, 0xd59780);
  for (const { x, footY, scale } of racks) {
    c.save();
    c.translate(x, footY);
    c.scale(scale, scale);
    shape(pine, -25, 0, 0, -3, 25, 0, 6, 4);
    rect(post, -4, -51, 8, 51);
    line(post, 4, -16, -1, 0, -24, 16, -1);
    line(post, 4, -19, -41, 0, -22, 19, -41);
    c.translate(0, -51);
    c.transform(cos(tilt), sin(tilt), -0.32, 0.88, 0, 0);
    rect(steel, -49, -18, 98, 42);
    rect(rim, -49, -20, 98, 41);
    rect(gradient(-19, 20, reflection, glass, steel), -47, -18, 94, 37);
    c.globalAlpha = 0.64;
    for (let j = -2; j <= 2; j++) line(rim, 1, j * 16, -18, j * 16, 19);
    for (const yCell of [-6, 6]) line(rim, 1, -47, yCell, 47, yCell);
    c.restore();
  }
  c.resetTransform();
}

export function createValleyFrame(paintAt: (seconds: number) => void) {
  let lastFrame = -1;
  return (elapsedMs: number) => {
    // Paint once per 60 Hz interval. Correct only floating-point roundoff at
    // exact boundaries, and skip missed intervals without slowing the scene.
    const position = (elapsedMs * 60) / 1000;
    const frame = Math.floor(position + position * Number.EPSILON);
    if (frame <= lastFrame) return;
    lastFrame = frame;
    paintAt(elapsedMs / 1000);
  };
}

export function Valley() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof CanvasRenderingContext2D === "undefined") return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let start: number | undefined;
    const refresh = () => {
      cancelAnimationFrame(frame);
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      if (!canvas.width || !canvas.height) return;
      const drawFrame = createValleyFrame((seconds) =>
        paint(context, reduce.matches ? 7.5 : seconds),
      );
      const animateValley = (now: number) => {
        start ??= now;
        drawFrame(now - start);
        if (!reduce.matches) frame = requestAnimationFrame(animateValley);
      };
      animateValley(performance.now());
    };
    window.addEventListener("resize", refresh);
    reduce.addEventListener("change", refresh);
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", refresh);
      reduce.removeEventListener("change", refresh);
    };
  }, []);
  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: -1 }}
    />
  );
}
