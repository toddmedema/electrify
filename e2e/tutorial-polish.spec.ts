import { expect, test } from "./fixtures";
import {
  openTutorialFleet,
  startTutorialMission,
  tutorialCoal,
} from "./tutorial-fixture";
import { reviewScreenshot } from "./review-screenshot";

for (const theme of ["light"] as const) {
  test(`tutorial explanation uses the available width in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await startTutorialMission(page, 0, theme);
    await openTutorialFleet(page);
    const content = page.locator(".tutorialHudContent");
    const prompt = content.locator(".tutorialPrompt");
    await expect(prompt).toBeVisible();
    const hud = page.locator(".tutorialHud");
    const chart = page.locator("#chartSupplyDemand");
    const fleet = page.locator("#tool-FLEET");
    await expect(hud).toHaveAttribute("data-placement", "left");
    await expect
      .poll(async () => {
        const [box, target, panel] = await Promise.all([
          hud.boundingBox(),
          chart.boundingBox(),
          fleet.boundingBox(),
        ]);
        if (!box || !target || !panel) return false;
        const gap = panel.x - box.x - box.width;
        return (
          gap > 0 &&
          gap <= 24 &&
          box.y < target.y + target.height &&
          box.y + box.height > target.y
        );
      })
      .toBe(true);
    const availableWidth = (await content.boundingBox())!.width;
    expect((await prompt.boundingBox())!.width).toBeGreaterThanOrEqual(
      availableWidth - 1,
    );
    await reviewScreenshot(page, {
      path: testInfo.outputPath(`tutorial-wide-${theme}.png`),
      animations: "disabled",
    });
  });
}

test("the Coal readout prompt leaves the facility inspector clear", async ({
  page,
}, info) => {
  test.skip(
    Boolean(info.project.use.hasTouch),
    "The phone HUD is in the header.",
  );
  await startTutorialMission(page, 0);
  const coal = tutorialCoal(page);
  await expect(coal).toHaveClass(/tutorialTarget/);
  await coal.click();
  const hud = page.locator(".tutorialHud");
  const inspector = page.getByRole("dialog", { name: "Coal", exact: true });
  await expect(hud).toContainText("Read the plant’s output");
  await expect(hud).toHaveAttribute("data-placement", "left");
  await expect
    .poll(async () => {
      const [card, prompt] = await Promise.all([
        inspector.boundingBox(),
        hud.boundingBox(),
      ]);
      return Boolean(card && prompt && prompt.x + prompt.width < card.x);
    })
    .toBe(true);
  await inspector.getByRole("button", { name: "Details", exact: true }).click();
  await expect(
    inspector.getByRole("button", { name: "Details", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await reviewScreenshot(page, {
    path: info.outputPath("tutorial-inspector-clearance.png"),
    animations: "disabled",
  });
});

for (const pointer of ["coarse", "fine"]) {
  test.describe(`wide ${pointer} tutorial`, () => {
    test.use({
      hasTouch: pointer === "coarse",
      viewport: { width: 700, height: 800 },
    });

    for (const scale of [1, 1.5, 2]) {
      test(`centers the step heading with both navigation controls at ${scale}x with a ${pointer} pointer`, async ({
        page,
      }) => {
        await page.addInitScript(
          (value) => localStorage.setItem("interfaceScale", String(value)),
          scale,
        );
        await startTutorialMission(page, 0);
        expect(
          await page.evaluate(
            (type) => matchMedia(`(pointer: ${type})`).matches,
            pointer,
          ),
        ).toBe(true);
        await expect(page.locator("html")).toHaveAttribute(
          "data-interface-scale",
          String(scale),
        );
        await expect(page.locator(".tutorialHud")).not.toHaveClass(
          /tutorialHud-desktop/,
        );
        const coal = tutorialCoal(page);
        await expect(coal).toHaveClass(/tutorialTarget/);
        await coal.click();
        const hud = page.locator(".tutorialHud");
        await expect(hud).toContainText("Read the plant’s output");
        const heading = (await hud.getByRole("heading").first().boundingBox())!;
        for (const name of ["Back", "Next"]) {
          const button = (await hud
            .getByRole("button", { name, exact: true })
            .boundingBox())!;
          expect(
            Math.abs(
              heading.y + heading.height / 2 - (button.y + button.height / 2),
            ),
          ).toBeLessThanOrEqual(1);
        }
      });
    }
  });
}
