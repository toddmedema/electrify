import { expect, test } from "./fixtures";

test("biomass ground stays inside the circular badge", async ({ page }) => {
  await page.goto("/images/biomass.svg");
  const spill = await page.evaluate(async () => {
    const image = new Image();
    image.src = window.location.href;
    await image.decode();
    const canvas = new OffscreenCanvas(500, 500);
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0, 500, 500);
    const pixels = context.getImageData(0, 0, 500, 500).data;
    // Allow a pixel of antialiasing at the rim.
    for (let y = 0; y < 500; y++)
      for (let x = 0; x < 500; x++)
        if (
          pixels[(500 * y + x) * 4 + 3] &&
          Math.hypot(x - 249.5, y - 249.5) > 251
        )
          return { x, y };
    return null;
  });
  expect(spill).toBeNull();
});
