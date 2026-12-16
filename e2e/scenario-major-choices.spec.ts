import { expect, test } from "./fixtures";
import { readSavedGame } from "./save-fixture";

for (const scenario of [106, 107]) {
  for (const theme of ["light", "dark"]) {
    test(`scenario ${scenario} requires a clear, persistent choice in ${theme}`, async ({
      page,
    }, testInfo) => {
      // The data-center choice comes due 48 game months in, about a minute at fast speed
      test.setTimeout(180000);
      await page.addInitScript((mode) => {
        if (!sessionStorage.getItem("choice-test-started")) {
          localStorage.clear();
          localStorage.setItem("theme", mode);
          sessionStorage.setItem("choice-test-started", "true");
        }
      }, theme);
      await page.goto(`/?scenario=${scenario}`);
      await page.getByRole("button", { name: "Beginner", exact: true }).click();
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      const fast = page
        .locator("#appbar:visible")
        .getByRole("button", { name: "fast speed" })
        .first();
      await fast.click();
      const dialog = page.getByRole("dialog", {
        name:
          scenario === 106
            ? "Negotiate the data-center connection"
            : "Prepare for the deep freeze",
      });
      // Critical weather/news can pause the clock before the required story choice.
      // Resume those pauses, but leave every modal for the assertions below to inspect.
      await expect
        .poll(
          async () => {
            if (await dialog.isVisible()) return true;
            if (
              (await page.getByRole("dialog").count()) === 0 &&
              (await fast.getAttribute("aria-pressed")) === "false"
            ) {
              // Resume without taking focus if the choice opens during the poll.
              await page.keyboard.press("3");
            }
            return dialog.isVisible();
          },
          { timeout: 120000, intervals: [1000] },
        )
        .toBe(true);
      await expect(dialog).toContainText("Paused");
      await expect(dialog.getByRole("button")).toHaveCount(2);
      if (scenario === 106) {
        await expect(dialog).toContainText(
          "Receive $15M to connect all 100 MW in January 2026.",
        );
        await expect(dialog).toContainText("2026");
        await expect(dialog).toContainText("2028");
      } else {
        await expect(
          dialog.getByRole("button", {
            name: /^Retrofit remaining plants \(\$/,
          }),
        ).toBeVisible();
        await expect(dialog).toContainText("90% of capacity available");
        await expect(dialog).toContainText(
          "Already protected plants and work in progress are excluded.",
        );
      }
      await expect(dialog).toContainText(
        scenario === 106 ? "Forgo funding" : "Keep construction budget",
      );
      const dateDisplay = page
        .locator("#appbar:visible .gameStatus .weak.gameStatusValue")
        .first();
      const paused = await dateDisplay.innerText();
      await page.keyboard.press("Escape");
      await page.keyboard.press("3");
      const responses = dialog.getByRole("button");
      await expect(responses.first()).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(responses.last()).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(responses.first()).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      // The blackout notice can put two controls between the choice and the dock.
      const blackouts = page.getByRole("region", {
        name: "Blackouts during fast-forward",
        exact: true,
      });
      for (
        let tab = 0;
        tab < 2 && (await blackouts.locator("button:focus").count()) > 0;
        tab++
      ) {
        await page.keyboard.press("Shift+Tab");
      }
      const scenarioTool = page
        .locator("#appbar:visible")
        .getByRole("button", { name: "Scenario", exact: true });
      const dock = page.getByRole("navigation", { name: "Game actions" });
      for (const action of (await dock.getByRole("button").all()).reverse()) {
        await expect(action).toBeFocused();
        await page.keyboard.press("Shift+Tab");
      }
      // Map and header controls vary by scenario. Stop if focus leaves the workspace.
      for (
        let tab = 0;
        tab < 32 &&
        !(await scenarioTool.evaluate(
          (button) => button === document.activeElement,
        ));
        tab++
      ) {
        await expect(
          page.locator(".gameStage :focus, #appbar :focus"),
        ).toHaveCount(1);
        await page.keyboard.press("Shift+Tab");
      }
      await expect(scenarioTool).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(scenarioTool).toHaveAttribute("aria-expanded", "true");
      await page.mouse.click(1, 1);
      await page.waitForTimeout(400);
      await expect(dialog).toBeVisible();
      expect(await dateDisplay.innerText()).toBe(paused);
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      for (const button of await dialog.getByRole("button").all()) {
        await expect(button).toBeEnabled();
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(
          page.viewportSize()!.width,
        );
      }
      await page.screenshot({
        path: testInfo.outputPath(`scenario-${scenario}-${theme}.png`),
      });
      const chosen = dialog.getByRole("button").nth(theme === "light" ? 0 : 1);
      await chosen.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).not.toBeVisible();
      // Await the real asynchronous save flush and verify the accepted receipt before leaving.
      const decisionKey =
        scenario === 106
          ? "story:106:data-center-boom:connection"
          : "story:107:texas-deep-freeze:winterization";
      const optionId =
        scenario === 106
          ? theme === "light"
            ? "fast-track"
            : "phased"
          : theme === "light"
            ? "winterize"
            : "standard";
      await expect
        .poll(
          async () =>
            (await readSavedGame(page))?.worldEvents.occurrences.find(
              (event) => event.key === decisionKey,
            )?.attributes.choice,
        )
        .toBe(optionId);
      await page.goto("/");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.locator("#appbar:visible").first()).toBeVisible();
      await expect(dialog).not.toBeVisible();
      await fast.click();
      await expect.poll(async () => dateDisplay.innerText()).not.toBe(paused);
      await expect(dialog).not.toBeVisible();
    });
  }
}
