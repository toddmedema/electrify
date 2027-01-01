export const BUILD_SECONDS = 20;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
export function buildProgress(age: number, start: number, seconds: number) {
  const u = clamp((age - start) / seconds);
  return u * u * (3 - 2 * u);
}
