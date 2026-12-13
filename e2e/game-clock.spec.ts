import { expect, test } from "./fixtures";
import { reviewScreenshot } from "./review-screenshot";

test("the analog clock shows the game time and leaves every speed reachable @minimum-phone", async ({
  page,
}, info) => {
  await page.addInitScript(
    (theme) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("audioEnabled", "false");
    },
    info.project.use.hasTouch ? "dark" : "light",
  );
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const bar = page.locator("#topbar:visible");
  const clock = bar.getByRole("group", { name: "Game clock" });
  const dial = clock.locator(".gameClockFace");
  const speeds = bar.locator("#speedChangeButtons");
  await expect(dial).toBeVisible();
  await expect(clock).toHaveAttribute("data-clock-light", "night");
  await expect(clock).toContainText("12 AM");
  await expect(clock.locator(".gameClockDate")).toBeVisible();

  const [face, readout, controls] = await Promise.all([
    dial.boundingBox(),
    clock.locator(".gameClockReadout").boundingBox(),
    speeds.boundingBox(),
  ]);
  if (info.project.use.hasTouch) {
    for (const button of await speeds.getByRole("button").all()) {
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  }
  expect(face!.height).toBeGreaterThanOrEqual(40);
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(56.5);
  expect(readout!.x + readout!.width).toBeLessThanOrEqual(controls!.x);
  expect(controls!.x + controls!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await reviewScreenshot(bar, {
    path: info.outputPath("analog-game-clock.png"),
    animations: "disabled",
  });

  const fast = speeds.getByRole("button", { name: "fast speed", exact: true });
  if (info.project.use.hasTouch) await fast.click();
  else await page.keyboard.press("3");
  await expect(fast).toHaveAttribute("aria-pressed", "true");
  await expect(clock).toHaveAttribute("data-clock-light", "day");
  const pause = speeds.getByRole("button", { name: "pause", exact: true });
  if (info.project.use.hasTouch) await pause.click();
  else await page.keyboard.press("0");
  await expect(pause).toHaveAttribute("aria-pressed", "true");

  const visibleMonth = await clock.locator(".gameClockDate").innerText();
  await bar.getByRole("button", { name: "menu", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Game menu" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const preference = page.getByRole("group", { name: "Clock type" });
  const analog = preference.getByRole("button", {
    name: "Analog",
    exact: true,
  });
  const digitalButton = preference.getByRole("button", {
    name: "Digital",
    exact: true,
  });
  await expect(analog).toHaveAttribute("aria-pressed", "true");
  await digitalButton.click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(clock).toBeVisible();
  await expect(dial).toHaveCount(0);
  await expect(clock).toContainText(visibleMonth);
  const digitalTime = clock.locator(".gameDigitalTime");
  await expect(digitalTime).toHaveText(/^\d{1,2}(?::\d{2})? [AP]M$/);
  await expect(digitalTime).toBeInViewport();
  const [digital, digitalControls] = await Promise.all([
    digitalTime.boundingBox(),
    speeds.boundingBox(),
  ]);
  expect(digital!.x + digital!.width).toBeLessThanOrEqual(digitalControls!.x);
  expect(digitalControls!.x + digitalControls!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  expect(await page.evaluate(() => localStorage.getItem("clockType"))).toBe(
    "digital",
  );
});
