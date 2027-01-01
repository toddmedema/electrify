import { useLayoutEffect, useRef } from "react";
import { buildProgress, BUILD_SECONDS } from "./ValleyBuild";
import { drawCity } from "./ValleyCity";
import { drawClouds } from "./ValleyClouds";
import {
  paintValley,
  sizeValley,
  type ValleyFrame,
  type Channel,
} from "./ValleyTerrain";
export { valleyForeground } from "./ValleyTerrain";

const tau = Math.PI * 2;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
// A single east-west tracker follows the sun's horizontal position.
// Ease into the flat overnight position during twilight.
export function solarTilt(phase: number) {
  const daylight = clamp(1 + 3 * Math.sin(phase));
  return -0.43 * Math.cos(phase) * daylight * daylight * (3 - 2 * daylight);
}

// One sweep per document. Returning to the menu catches up to the same clock.
let openedAt: number | undefined;
let skipConstruction = false;

function wind(
  { c, t, windOffset, tone, shape, orb, steel }: ValleyFrame,
  age: number,
) {
  function turbine(origin: number, y: number, r: number, delay: number) {
    const progress = buildProgress(age, delay, 1.2);
    if (!progress) return;
    // Once the hub leaves the frame, carry its blades off the edge quickly.
    const hub = origin + windOffset;
    const x = hub < 0 ? 2 * hub : hub;
    if (x + r < 0) return;
    const hubY = y - r * 1.46 * progress;
    const white = tone(0x9badce, 0xfffcf0, 0xffd5ad);
    shape(white, x - 5, y, x - 1.8, hubY, x + 1.8, hubY, x + 5, y);
    // Raise the mast, then extend the blades without flattening their sweep.
    const blades = buildProgress(age, delay + 1, 0.8);
    if (!blades) return;
    c.save();
    c.translate(x, hubY);
    c.scale(blades, blades);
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
  turbine(309, 451, 56, 0.6);
  turbine(206, 431, 88, 1.6);
  turbine(53, 454, 120, 2.6);
}

function rail(
  {
    c,
    t,
    right,
    width,
    steel,
    shape,
    line,
    rect,
    tone,
    light,
    lamp,
    glow,
  }: ValleyFrame,
  age: number,
) {
  const progress = buildProgress(age, 5, 4);
  if (!progress) return;
  if (progress < 1) {
    c.save();
    c.beginPath();
    c.rect(0, 0, right * progress, 720);
    c.clip();
  }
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
  if (progress < 1) {
    c.restore();
    return;
  }
  // Enter from offscreen when the last span closes. The still noon view
  // keeps the train on the finished bridge.
  const trainX = t < 9 ? right * 0.6 : (((t - 9) * 142) % (width + 780)) - 80;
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
}

function dam(
  { c, t, w, tone, gradient, steel, lamp, shape, rect, orb }: ValleyFrame,
  age: number,
  { damWidth, damHeight, foam, water, deep }: Channel,
) {
  const progress = buildProgress(age, 9, 2.5);
  if (!progress) return;
  if (progress < 1) {
    c.save();
    c.beginPath();
    c.rect(-300, 94 - 112 * progress, 600, 112 * progress);
    c.clip();
  }
  const { sin } = Math;
  const concrete = tone(0x374769, 0x91adb5, 0x837a8b);
  const edge = tone(0x7685a5, 0xf6edcf, 0xffc49b);
  const shade = tone(0x182847, 0x496981, 0x484464);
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
      // Open each gate after the concrete reaches its full height.
      const flow = buildProgress(age, 11.5 + i * 0.23, 0.85);
      if (flow < 1) {
        c.save();
        c.beginPath();
        c.rect(x - 12, 19, 56, 76 * flow);
        c.clip();
      }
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
      if (flow < 1) c.restore();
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

  if (progress < 1) c.restore();
}

function solar(
  {
    c,
    phase,
    tone,
    racks,
    shape,
    rect,
    line,
    steel,
    gradient,
    pine,
  }: ValleyFrame,
  age: number,
) {
  const { sin, cos } = Math;
  // Project the rotating east-west axis while keeping the depth axis fixed.
  const tilt = solarTilt(phase);
  const glass = tone(0x223465, 0x16519b, 0x463962);
  const reflection = tone(0x495a94, 0x92defe, 0xffa489);
  const rim = tone(0x7c8fb3, 0xebfbff, 0xffe0b9);
  const post = tone(0x516683, 0x67899e, 0xd59780);
  for (const [index, { x, footY, scale }] of racks.entries()) {
    const progress = buildProgress(age, 13 + index * 0.42, 1.6);
    if (!progress) continue;
    c.save();
    c.translate(x, footY);
    c.scale(scale, scale * progress);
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
}
const infrastructure = { city: drawCity, wind, rail, dam, solar };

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
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof CanvasRenderingContext2D === "undefined") return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;

    const refresh = () => {
      cancelAnimationFrame(frame);
      // The inline canvas already owns the first frame. Start the clock only
      // when this menu is visible, including when saved games took a while.
      if (document.getElementById("appStartup")) return;
      const now = performance.now();
      openedAt ??= now;
      const start = openedAt;
      skipConstruction ||= reduce.matches;
      if (!sizeValley(canvas)) return;
      const drawFrame = createValleyFrame((seconds) =>
        paintValley(
          context,
          reduce.matches ? 7.5 : seconds,
          drawClouds,
          infrastructure,
          skipConstruction ? BUILD_SECONDS : seconds,
        ),
      );
      const animateValley = (now: number) => {
        drawFrame(Math.max(0, now - start));
        if (!reduce.matches) frame = requestAnimationFrame(animateValley);
      };
      animateValley(now);
    };
    document.addEventListener("electrify-ready", refresh, { once: true });
    window.addEventListener("resize", refresh);
    reduce.addEventListener("change", refresh);
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("electrify-ready", refresh);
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
