// Coordinates in a 600 × 450 repeat. Keep the formations out of the corners
// and offset the breaks between rows so the repeat doesn't read as a grid.
type Formation = [x: number, y: number, width: number, depth: number];
const fair: Formation[] = [
  [107, 98, 58, 23],
  [196, 76, 34, 16],
  [406, 104, 98, 32],
  [161, 214, 88, 27],
  [278, 181, 49, 21],
  [503, 189, 44, 17],
  [354, 272, 84, 30],
  [458, 251, 24, 12],
  [132, 335, 69, 26],
  [213, 312, 30, 14],
  [434, 373, 67, 23],
];
const banks: Formation[] = [
  [138, 119, 109, 80],
  [271, 159, 126, 78],
  [444, 106, 100, 60],
  [104, 295, 73, 51],
  [239, 341, 112, 67],
  [383, 287, 143, 102],
  [507, 336, 63, 55],
];
const front: Formation[] = [
  [126, 133, 91, 53],
  [216, 89, 57, 32],
  [109, 332, 78, 58],
  [207, 280, 134, 79],
  [319, 230, 112, 75],
  [393, 167, 86, 69],
  [482, 117, 85, 51],
  [423, 339, 119, 56],
];

type Cloud = "broken" | "banks" | "rain" | "snow";

// Leave a clear gutter even when the map scales the repeat down.
function ellipse(cx: number, cy: number, rx: number, ry: number) {
  const x = Math.round(cx);
  const y = Math.round(cy);
  const width = Math.min(Math.round(rx), x - 10, 590 - x);
  const height = Math.min(Math.round(ry), y - 10, 440 - y);
  if (width < 1 || height < 1) return "";
  return `<ellipse cx="${x}" cy="${y}" rx="${width}" ry="${height}"/>`;
}

// Build each image once. Broad shadows link the lobes together, with finer
// fragments on their sunlit edge. No blur filters or per-frame drawing.
function texture(kind: Cloud, formations: Formation[]) {
  const rain = kind === "rain";
  const snow = kind === "snow";
  const broken = kind === "broken";
  const shade = rain ? "#173152" : snow ? "#6799bf" : "#415e79";
  const light = snow ? "#ddf6ff" : "#fff";
  let seed = 411;
  const scatter = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let shadows = "";
  let tops = "";
  for (const [x, y, w, h] of formations) {
    shadows += ellipse(x, y + h * 0.22, w, h);
    for (let i = 0; i < 15; i++) {
      const u = scatter() * 1.6 - 0.8;
      const cx = x + u * w;
      const cy = y + h * ((scatter() - 0.5) * 0.75 - u * (rain ? 0.55 : 0.3));
      const rx = w * (0.13 + scatter() * 0.25) * (snow ? 1.55 : 1);
      const ry = h * (0.24 + scatter() * 0.37) * (snow ? 0.39 : 1);
      shadows += ellipse(cx, cy + h * 0.17, rx, ry);
      const crest = cy - h * (rain ? 0.38 : 0.1);
      tops += ellipse(cx, crest, rx, ry);
      tops += ellipse(cx + rx * 0.59, crest - ry * 0.62, rx * 0.47, ry * 0.57);
    }
  }
  const gradient = (id: string, color: string, opacity: number) =>
    `<radialGradient id="${id}"><stop stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 450">
    ${gradient("shade", shade, rain ? 0.95 : 0.56)}
    ${gradient("top", light, rain ? 0.56 : broken ? 1 : 0.73)}
    <g fill="url(#shade)">${shadows}</g>
    <g fill="url(#top)">${tops}</g>
  </svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export const cloudTextures = {
  broken: texture("broken", fair),
  banks: texture("banks", banks),
  rain: texture("rain", front),
  snow: texture("snow", banks),
};
