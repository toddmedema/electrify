import { useEffect, useRef } from "react";

const tau = Math.PI * 2;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
function paint(c: CanvasRenderingContext2D, t: number, dark: boolean) {
  const w = c.canvas.width,
    h = c.canvas.height;
  const { sin, cos } = Math;
  const phase = (t * tau) / 30,
    sun = sin(phase);
  const light = clamp(0.5 + sun * 1.9),
    dusk = clamp(1 - Math.abs(sun) * 1.85);
  let seed = 741;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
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
  for (let i = 0; i < 215; i++) {
    c.globalAlpha = (1 - light) * (0.6 + 0.39 * sin(t * 3 + i));
    orb("#d6fdff", rand() * 1280, rand() * 365, rand() * 1.35);
  }
  c.globalAlpha = 1;
  const moon = sun < -0.36;
  const xOrb = 640 + (moon ? 390 : -513) * cos(phase),
    yOrb = 342 - (moon ? -242 : 294) * sun;
  c.globalAlpha = moon ? clamp((-sun - 0.36) * 5) : clamp((sun + 0.36) * 5);
  glow(xOrb, yOrb, 192, moon ? "#90cbff6a" : "#ffea87fa");
  orb(moon ? "#f0ffff" : "#fffcd1", xOrb, yOrb, moon ? 27 : 47);
  if (moon) orb("#172960", xOrb - 11, yOrb - 8, 24);
  c.globalAlpha = 1;
  for (let i = 0; i < 17; i++) {
    const x = ((rand() * 1700 + t * (5 + (i % 5))) % 1700) - 320,
      y = 25 + rand() * 270;
    const cloud = tone(0x384a83, 0xffffff, 0xffbc9c);
    c.globalAlpha = 0.24 + rand() * 0.44;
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
  for (let i = 0; i < 12; i++) {
    const x = i * 119 - 17,
      y = 223 + rand() * 103;
    const face = tone(0x333d78, 0x87b5d5, 0xbb7791),
      shade = tone(0x253565, 0x5c8bb8, 0x865a83);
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
      tone(0x677cb1, 0xfff8f0, 0xffcdab),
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
  for (let k = 0; k < 3; k++) {
    const color = [
      tone(0x26346b, 0x558fa9, 0x885276),
      tone(0x1e315b, 0x3a8290, 0x61486f),
      tone(0x102748, 0x337572, 0x42416a),
    ][k];
    for (let x = 0; x < 1280; x += 3) {
      const y =
        346 +
        k * 27 +
        25 * sin(0.013 * x + k) +
        8 * sin(0.032 * x) -
        rand() * 5;
      rect(color, x, y, 3, 452 - y);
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
  for (let i = 0; i < 400; i++) {
    const x = (rand() * 1280 + t * 6) % 1280,
      y = 441 + rand() * 190;
    c.globalAlpha = 0.12 + rand() * 0.36;
    rect(horizon, x, y, rand() * 46, 1.4);
  }
  c.globalAlpha = 1;
  // Waterfront district
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < 15; i++) {
      const x = 787 + i * 35 + rand() * 18,
        y = 436 + k * 5;
      const b =
        20 + rand() * 105 * (1 - k * 0.33) + 44 * Math.sin(i * 0.55) ** 2;
      const walls = [
        tone(0x303566, 0x7192ae, 0x88567f),
        tone(0x222954, 0x49688a, 0x563f66),
        steel,
      ][k];
      rect(walls, x, y - b, 32, b);
      rect(walls, x + 6, y - b - 7, 14, 8);
      rect(tone(0x494565, 0xe9ded1, 0xffb282), x, y - b, 6, b);
      if (i % 3 === 0) line(walls, 2, x + 8, y - b, x + 8, y - b - 28);
      const power = clamp(0.7 - light * 1.3 + 0.4 * sin(i * 6 + k));
      for (let z = 9; z < b; z += 8)
        for (let u = 9; u < 30; u += 6) {
          rect(rand() < power ? lamp : "#95cfff52", x + u, y - b + z, 3, 4);
        }
      if (k === 2) {
        c.globalAlpha = power;
        for (let j = 0; j < 14; j++)
          rect(lamp, x + sin(j + t * 5) * 7, y + j * 4, rand() * 22, 1.6);
        c.globalAlpha = 1;
      }
    }
  }
  rect(steel, 792, 444, 488, 6);
  function tree(x: number, y: number, r: number, color: string) {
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
  function hill(x: number, y: number, width: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, width, 49, 0, Math.PI, tau);
    c.fill();
    for (let i = 0; i < 54; i++) {
      const q = rand() * 2 - 1;
      tree(
        x + q * width,
        y - 43 * Math.sqrt(1 - q * q),
        14 + rand() * 51,
        color,
      );
    }
  }
  hill(118, 478, 264, tone(0x122247, 0x236160, 0x313357));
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
  hill(41, 518, 204, steel);
  hill(1254, 535, 247, steel);
  // Elevated electric railway
  for (let x = 0; x < 1320; x += 104) {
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
    rect(steel, x - 96, 545, 96, 6);
    shape("#ece8d9", x - 91, 547, x - 91, 530, x - 14, 530, x, 543, x, 547);
    rect("#d6533b", x - 91, 542, 87, 4);
    for (let j = 0; j < 8; j++)
      rect(light > 0.6 ? steel : lamp, x - 86 + j * 9, 533, 7, 6);
  }
  glow(trainX, 543, 32, "#ffe69aaa");
  rect(steel, 0, 627, 1280, 93);
  hill(1104, 641, 343, tone(0x101931, 0x285150, 0x262445));
  hill(102, 641, 311, tone(0x101931, 0x285150, 0x262445));
  // Foreground solar terraces
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < 5; i++) {
      const x = 838 + i * 112 - row * 41,
        y = 586 + row * 68;
      rect(steel, x + 42, y + 41, 7, 28);
      shape(
        gradient(y, y + 48, tone(0x47518a, 0x75c7ff, 0xff9382), steel),
        x + 24,
        y,
        x + 126,
        y,
        x + 102,
        y + 48,
        x,
        y + 48,
      );
      for (let j = 0; j <= 6; j++)
        line("#c2deff9c", 1, x + 24 + j * 17, y, x + j * 17, y + 48);
      for (let j = 0; j <= 3; j++)
        line(
          "#c2deff9c",
          1,
          x + 24 - 8 * j,
          y + j * 16,
          x + 126 - 8 * j,
          y + j * 16,
        );
    }
  for (let i = 0; i < 38; i++)
    tree(
      rand() * 367,
      735,
      57 + rand() * 150,
      tone(0x070f22, 0x153849, 0x211a39),
    );
  // Soft atmospheric veil local to the menu
  c.setTransform(w / 1280, 0, 0, h / 720, 0, 0);
  const base = dark ? "#0c1424" : "#f8fbff";
  function mist(y: number, rx: number, ry: number, alpha: number) {
    c.save();
    c.translate(640, y);
    c.scale(rx, ry);
    const veil = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    veil.addColorStop(0, base);
    veil.addColorStop(0.38, base + "ed");
    veil.addColorStop(0.7, base + "70");
    veil.addColorStop(1, base + "00");
    c.globalAlpha = alpha;
    rect(veil, -1, -1, 2, 2);
    c.restore();
  }
  const phone = w < 600;
  mist(367, phone ? 705 : 355, phone ? 277 : 325, 0.95);
  mist(163, phone ? 990 : 538, phone ? 106 : 214, 0.98);
  if (phone) mist(428, 550, 98, 0.94);
  mist(674, phone ? 1360 : 498, phone ? 158 : 122, 1);
}
export function Valley({ dark }: { dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !window.matchMedia) return;
    const c = canvas.getContext("2d");
    if (!c) return;
    let id = 0,
      seek: number | undefined;
    const start = performance.now(),
      reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    function render() {
      if (!canvas || !c) return;
      cancelAnimationFrame(id);
      if (canvas.width !== window.innerWidth) canvas.width = window.innerWidth;
      if (canvas.height !== window.innerHeight)
        canvas.height = window.innerHeight;
      paint(
        c,
        seek ?? (reduce.matches ? 7 : (performance.now() - start) / 1000),
        dark,
      );
      if (!reduce.matches && seek === undefined)
        id = requestAnimationFrame(render);
    }
    function preview(event: Event) {
      seek = (event as CustomEvent<number>).detail;
      render();
    }
    window.addEventListener("home-preview", preview);
    window.addEventListener("resize", render);
    reduce.addEventListener("change", render);
    render();
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("home-preview", preview);
      window.removeEventListener("resize", render);
      reduce.removeEventListener("change", render);
    };
  }, [dark]);
  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: -1 }}
    />
  );
}
