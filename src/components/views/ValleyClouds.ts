type CloudLayer = {
  c: CanvasRenderingContext2D;
  clouds: readonly { offset: number; y: number; alpha: number }[];
  t: number;
  right: number;
  period: number;
  tone: (night: number, day: number, dusk: number) => string;
};

// Cache the contours on first paint, when the browser canvas API is available.
function cloudShapes() {
  return [
    {
      // Rising cumulus with a narrow, wind-swept tail.
      body: new Path2D(`M0 0 Q12 -6 29 -6 Q36 -18 54 -15
        C58 -27 72 -29 80 -25 C93 -48 128 -43 134 -22
        Q154 -27 166 -13 Q183 -15 196 -8 Q212 -3 246 -1
        C212 3 168 2 144 4 Q108 7 86 4 Q43 6 0 0Z`),
      shade: new Path2D(`M29 1 Q43 -4 62 -3 Q80 -15 101 -8
        Q114 -19 137 -10 Q151 -13 163 -6 Q174 -7 206 0
        Q169 1 144 4 Q108 7 86 4 Q58 5 29 1Z`),
    },
    {
      // Lower, broken bank of cloud with two uneven crowns.
      body: new Path2D(`M0 0 Q26 -2 43 -9 Q53 -13 68 -11
        C79 -24 98 -22 107 -13 Q115 -16 125 -13
        C130 -24 143 -25 151 -21 C162 -33 187 -27 191 -14
        Q211 -15 219 -6 Q234 -5 246 0 Q222 4 196 3
        Q161 7 126 3 Q89 6 63 2 Q29 3 0 0Z`),
      shade: new Path2D(`M52 0 Q73 -5 94 -4 Q110 -9 125 -4
        Q146 -12 161 -6 Q179 -15 202 -5 L222 1
        Q208 3 196 3 Q161 7 126 3 Q89 6 63 2Z`),
    },
  ];
}

let shapes: ReturnType<typeof cloudShapes> | undefined;

export function drawClouds({ c, clouds, t, right, period, tone }: CloudLayer) {
  const contours = (shapes ??= cloudShapes());
  const light = tone(0x384a83, 0xffffff, 0xffbc9c);
  const shadow = tone(0x192e5b, 0x8dbad5, 0xba7795);
  for (const [i, { offset, y, alpha }] of clouds.entries()) {
    const x = ((offset + t * (5 + (i % 5))) % period) - 320;
    const scale = 0.58 + (i % 5) * 0.13;
    const width = 246 * scale;
    if (x > right || x + width < 0) continue;
    const { body, shade } = contours[i % contours.length];
    const flip = i % 4 >= 2;
    c.save();
    c.translate(flip ? x + width : x, y);
    c.scale(flip ? -scale : scale, 0.55 + alpha * 0.8);
    c.globalAlpha = alpha;
    c.fillStyle = light;
    c.fill(body);
    c.globalAlpha = alpha * 0.52;
    c.fillStyle = shadow;
    c.fill(shade);
    c.restore();
  }
}
