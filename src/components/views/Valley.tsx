import { useEffect, useRef } from "react";

const tau = Math.PI * 2;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
// A single east-west tracker follows the sun's horizontal position.
// Ease into the flat overnight position during twilight.
export function solarTilt(phase: number) {
  const daylight = clamp(1 + 3 * Math.sin(phase));
  return -0.43 * Math.cos(phase) * daylight * daylight * (3 - 2 * daylight);
}

// Generate in scene order once so skipping hidden objects never shifts the seed.
function createLandscape() {
  let seed = 741;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 215 }, () => ({
    x: rand() * 1280,
    y: rand() * 365,
    r: rand() * 1.35,
  }));
  const clouds = Array.from({ length: 17 }, () => ({
    offset: rand() * 1700,
    y: 25 + rand() * 270,
    alpha: 0.24 + rand() * 0.44,
  }));
  const peaks = Array.from({ length: 12 }, () => 223 + rand() * 103);
  const ridges = Array.from({ length: 3 }, (_, k) =>
    Array.from({ length: Math.ceil(1280 / 3) }, (_, i) => {
      const x = i * 3;
      return (
        346 +
        k * 27 +
        25 * Math.sin(0.013 * x + k) +
        8 * Math.sin(0.032 * x) -
        rand() * 5
      );
    }),
  );
  const ripples = Array.from({ length: 400 }, () => ({
    offset: rand() * 1280,
    y: 441 + rand() * 190,
    alpha: 0.12 + rand() * 0.36,
    width: rand() * 46,
  }));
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
    return { x, y, width, trees };
  }
  const back = hill(118, 478, 264);
  const middle = [hill(41, 518, 204), hill(1254, 535, 247)];
  const front = [hill(1104, 641, 343), hill(102, 641, 311)];
  const forest = Array.from({ length: 38 }, () => ({
    x: rand() * 367,
    r: 57 + rand() * 150,
  }));
  return {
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

function paint(
  c: CanvasRenderingContext2D,
  t: number,
  veil: HTMLCanvasElement,
  scrollTop: number,
) {
  const scene = (landscape ??= createLandscape());
  const w = c.canvas.width,
    h = c.canvas.height;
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
  c.setTransform(Math.max(w / 1280, h / 760), 0, 0, h / 720, 0, 0);
  const right = Math.min(1280, w / c.getTransform().a);
  const narrow = right < 760;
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
    1280,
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
  const moon = sun < -0.36;
  const xOrb = right * (0.5 + (moon ? 0.305 : -0.4) * cos(phase)),
    yOrb = 342 - (moon ? -242 : 294) * sun;
  c.globalAlpha = moon ? clamp((-sun - 0.36) * 5) : clamp((sun + 0.36) * 5);
  glow(xOrb, yOrb, 192, moon ? "#90cbff6a" : "#ffea87fa");
  orb(moon ? "#f0ffff" : "#fffcd1", xOrb, yOrb, moon ? 27 : 47);
  if (moon) orb("#172960", xOrb - 11, yOrb - 8, 24);
  c.globalAlpha = 1;
  const cloud = tone(0x384a83, 0xffffff, 0xffbc9c);
  for (const [i, { offset, y, alpha }] of scene.clouds.entries()) {
    const x = ((offset + t * (5 + (i % 5))) % 1700) - 320;
    if (x > right || x + 246 < 0) continue;
    c.globalAlpha = alpha;
    c.beginPath();
    c.moveTo(x, y);
    c.bezierCurveTo(x + 20, y - 5, x + 25, y - 19, x + 58, y - 14);
    c.bezierCurveTo(x + 75, y - 47, x + 120, y - 40, x + 136, y - 19);
    c.bezierCurveTo(x + 174, y - 23, x + 181, y - 5, x + 246, y);
    c.fillStyle = cloud;
    c.fill();
    rect(cloud, x + 39, y + 6, 132, 2);
  }
  c.globalAlpha = 1;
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
    1280,
    280,
  );
  c.fillStyle = horizon;
  for (const { offset, y, alpha, width } of scene.ripples) {
    const x = (offset + t * 6) % 1280;
    if (x > right) continue;
    c.globalAlpha = alpha;
    c.fillRect(x, y, width, 1.4);
  }
  c.globalAlpha = 1;
  // Waterfront district
  const wallColors = [
    tone(0x303566, 0x7192ae, 0x88567f),
    tone(0x222954, 0x49688a, 0x563f66),
    steel,
  ];
  const trim = tone(0x494565, 0xe9ded1, 0xffb282);
  for (const [k, row] of scene.district.entries()) {
    const walls = wallColors[k],
      y = 436 + k * 5;
    for (const [i, { x, height: b, windows, reflections }] of row.entries()) {
      if (x - 7 > right) break;
      rect(walls, x, y - b, 32, b);
      rect(walls, x + 6, y - b - 7, 14, 8);
      rect(trim, x, y - b, 6, b);
      if (i % 3 === 0) line(walls, 2, x + 8, y - b, x + 8, y - b - 28);
      const power = clamp(0.7 - light * 1.3 + 0.4 * sin(i * 6 + k));
      for (const { u, z, threshold } of windows)
        rect(threshold < power ? lamp : "#95cfff52", x + u, y - b + z, 3, 4);
      if (reflections.length && power > 0) {
        c.globalAlpha = power;
        for (const [j, width] of reflections.entries())
          rect(lamp, x + sin(j + t * 5) * 7, y + j * 4, width, 1.6);
        c.globalAlpha = 1;
      }
    }
  }
  rect(steel, 792, 444, 488, 6);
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
  function hill({ x, y, width, trees }: typeof scene.back, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, width, 49, 0, Math.PI, tau);
    c.fill();
    for (const treeData of trees)
      tree(treeData.x, treeData.y, treeData.r, color);
  }
  hill(scene.back, tone(0x122247, 0x236160, 0x313357));
  function turbine(x: number, y: number, r: number) {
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
    c.rotate(t * 1.42 + x);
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
  for (const h of scene.middle) hill(h, steel);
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
  line(steel, 1, 0, 524, 1280, 524);
  rect(steel, 0, 551, 1280, 10);
  rect(tone(0x58648b, 0xc49574, 0xdd856d), 0, 551, 1280, 3);
  const trainX = ((t * 142 + 146) % 2060) - 80;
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
  rect(steel, 0, 627, 1280, 165);
  const foreground = tone(0x101931, 0x285150, 0x262445);
  for (const h of scene.front) hill(h, foreground);
  const pine = tone(0x070f22, 0x153849, 0x211a39);
  for (const { x, r } of scene.forest) tree(x, 735, r, pine);
  // Project the rotating east-west axis while keeping the depth axis fixed.
  const tilt = solarTilt(phase);
  const glass = tone(0x223465, 0x16519b, 0x463962);
  const reflection = tone(0x495a94, 0x92defe, 0xffa489);
  const rim = tone(0x7c8fb3, 0xebfbff, 0xffe0b9);
  const post = tone(0x516683, 0x67899e, 0xd59780);
  for (let row = 0; row < (narrow ? 1 : 2); row++) {
    const y = 605 + row * 77;
    for (let i = 0; i < (narrow ? 2 : 3); i++) {
      const x = right - 62 - i * 114 - row * 38;
      rect(post, x - 4, y, 8, 51);
      line(post, 4, x - 16, y + 50, x, y + 27, x + 16, y + 50);
      line(post, 4, x - 19, y + 10, x, y + 29, x + 19, y + 10);
      c.save();
      c.translate(x, y);
      c.transform(cos(tilt), sin(tilt), -0.32, 0.88, 0, 0);
      rect(steel, -49, -18, 98, 42);
      rect(rim, -49, -20, 98, 41);
      rect(gradient(-19, 20, reflection, glass, steel), -47, -18, 94, 37);
      c.globalAlpha = 0.64;
      for (let j = -2; j <= 2; j++) line(rim, 1, j * 16, -18, j * 16, 19);
      for (const yCell of [-6, 6]) line(rim, 1, -47, yCell, 47, yCell);
      c.restore();
    }
  }
  c.resetTransform();
  c.drawImage(veil, 0, -scrollTop);
}

function paintMist(
  c: CanvasRenderingContext2D,
  dark: boolean,
  logo: HTMLElement,
  menu: HTMLElement,
  footer: HTMLElement,
) {
  const { width, height } = c.canvas;
  const base = dark ? "#0c1424" : "#f8fbff";
  function mist(y: number, rx: number, ry: number) {
    c.save();
    c.translate(width / 2, y);
    c.scale(rx, ry);
    const veil = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    veil.addColorStop(0.25, base);
    veil.addColorStop(0.42, base + "f5");
    veil.addColorStop(0.6, base + "c4");
    veil.addColorStop(0.78, base + "52");
    veil.addColorStop(1, base + "00");
    c.fillStyle = veil;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  // Use layout offsets so the mist stays put during the entrance animation.
  mist(
    logo.offsetTop + logo.offsetHeight / 2,
    logo.offsetWidth * 0.94,
    logo.offsetHeight + 80,
  );
  mist(
    menu.offsetTop + menu.offsetHeight / 2,
    Math.min(340, width * 0.65),
    menu.offsetHeight + 24,
  );

  // Bring the light up from the bottom edge behind both rows of links.
  const footerHeight = height - footer.offsetTop;
  mist(height, Math.min(850, width * 1.35), footerHeight * 1.65 + 32);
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

export function Valley({
  dark,
  reduceMotion = false,
}: {
  dark: boolean;
  reduceMotion?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof CanvasRenderingContext2D === "undefined") return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const staticScene = () => reduceMotion || reduce.matches;
    const card = canvas.parentElement!;
    const logo = card.querySelector<HTMLElement>(".homeLogo")!;
    const menu = card.querySelector<HTMLElement>("#centeredMenu")!;
    const footer = card.querySelector<HTMLElement>(".mainMenuFooter")!;
    const veil = document.createElement("canvas");
    const overlay = veil.getContext("2d");
    if (!overlay) return;
    let frame = 0;
    let start: number | undefined;
    let scrollTop = card.scrollTop;
    const onScroll = () => {
      scrollTop = card.scrollTop;
      if (staticScene()) paint(context, 7.5, veil, scrollTop);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      if (!canvas.width || !canvas.height) return;
      veil.width = canvas.width;
      veil.height = Math.max(canvas.height, card.scrollHeight);
      paintMist(overlay, dark, logo, menu, footer);
      const drawFrame = createValleyFrame((seconds) =>
        paint(context, staticScene() ? 7.5 : seconds, veil, scrollTop),
      );
      const animateValley = (now: number) => {
        start ??= now;
        drawFrame(now - start);
        if (!staticScene()) frame = requestAnimationFrame(animateValley);
      };
      animateValley(performance.now());
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(card);
    for (const child of card.children) {
      if (child !== canvas) observer.observe(child);
    }
    card.addEventListener("scroll", onScroll);
    reduce.addEventListener("change", refresh);
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      card.removeEventListener("scroll", onScroll);
      reduce.removeEventListener("change", refresh);
    };
  }, [dark, reduceMotion]);
  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: -1 }}
    />
  );
}
