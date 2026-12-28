import path from "path";
import { expect, test } from "./fixtures";
import { unlockAllDifficulties } from "./difficulty-fixture";
import { expectDialogToFit } from "./dialog-layout";
import { openPane } from "./layout";

for (const theme of ["light"] as const) {
  for (const scenario of [
    { id: 113, name: "Load Shedding" },
    { id: 110, name: "Sudden Nuclear Shutdown" },
    { id: 111, name: "Wildfire Emergency" },
    { id: 100, name: "Carbon Fee" },
  ]) {
    test(`${scenario.name} victory requirements stay readable in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.addInitScript((mode) => {
        localStorage.clear();
        localStorage.setItem("theme", mode);
        localStorage.setItem("audioEnabled", "false");
      }, theme);
      if (scenario.id === 113) await unlockAllDifficulties(page);
      await page.goto(`/?scenario=${scenario.id}`);
      await expect(page.locator("#appStartup")).toHaveCount(0);
      await page
        .getByRole("heading", { name: scenario.name, exact: true })
        .evaluate(async (heading) => {
          await Promise.all(
            heading
              .getAnimations({ subtree: true })
              .map((animation) => animation.finished),
          );
        });
      if (scenario.id === 113) {
        const easy = page.getByRole("button", { name: "Easy", exact: true });
        await easy.click();
        await expect(easy).toHaveAttribute("aria-pressed", "true");
      }
      const reliabilityTitle = "Keep the power flowing";
      const reliabilityDetail = `Don't leave more than ${scenario.id === 113 ? 5 : 10}% of demand unserved in each of 3 consecutive months.`;
      const reliabilityRule = `${reliabilityTitle}. ${reliabilityDetail}`;
      await expect(page.locator("#menuCard")).toHaveCount(0);
      {
        // One description under the title, one warning, and goals behind a labelled button
        const dossier = page.locator(".scenarioDossier");
        // The selected difficulty explains the outage limit. The briefing adds its title.
        await expect(
          page
            .getByRole("region", { name: scenario.name, exact: true })
            .getByText(reliabilityDetail),
        ).toBeVisible();
        await expect(dossier.getByText("Your goal")).toHaveCount(0);
        await expect(dossier.getByRole("note")).toContainText("Watch out");
        const goals = dossier.getByRole("button", {
          name: "Goals and scoring",
          exact: true,
        });
        const coarse = await page.evaluate(
          () => matchMedia("(pointer: coarse)").matches,
        );
        expect((await goals.boundingBox())!.height).toBeGreaterThanOrEqual(
          coarse ? 44 : 40,
        );
        await expect(goals).toBeInViewport();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
      }
      if (process.env.REVIEW_SCREENSHOT_DIR && scenario.id === 111) {
        await page.locator(".scenarioDossier").screenshot({
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `scenario-selection-${testInfo.project.name}.png`,
          ),
        });
      }
      {
        await page
          .getByRole("button", { name: "Goals and scoring", exact: true })
          .click();
        const briefing = page.getByRole("dialog");
        await expect(briefing.locator("..")).toHaveCSS("opacity", "1");
        const requirements = briefing.getByRole("region", {
          name: "Requirements",
        });
        const scoring = briefing.getByRole("region", { name: "Scoring" });
        await expect(requirements).toBeVisible();
        await expect(
          scoring.getByText("Service", { exact: true }),
        ).toBeVisible();
        await expect(scoring).toContainText("Financial performance");
        await expect(scoring).toContainText("Environmental impact");
        await expect(requirements).not.toContainText("points");
        if (scenario.id === 100) {
          await expect(requirements).toContainText(
            "Keep ≥80% of customer baseline",
          );
        }
        await expect(requirements).toContainText(reliabilityRule);
        await expect(briefing).not.toContainText("build or upgrade the grid");
        await expectDialogToFit(briefing);
        if (process.env.REVIEW_SCREENSHOT_DIR && scenario.id === 100) {
          await briefing
            .locator(".MuiDialogContent-root")
            .evaluate((content) => {
              content.scrollTop = 0;
            });
          await page.mouse.move(0, 0);
          await briefing.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOT_DIR,
              `requirements-${testInfo.project.name}-${theme}.png`,
            ),
          });
        }
        await briefing
          .getByRole("button", { name: "Close", exact: true })
          .click();
      }
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      const dialog = page.getByRole("region", {
        name: "Scenario",
        exact: true,
      });
      await openPane(
        dialog,
        page
          .locator("#appbar:visible")
          .getByRole("button", { name: "Scenario", exact: true }),
      );
      await dialog.evaluate(async (panel) => {
        await Promise.all(
          panel.getAnimations().map((animation) => animation.finished),
        );
      });
      await expect(dialog).toContainText(scenario.name);
      await expectDialogToFit(dialog);
      const rules = dialog.locator(".missionRequirements dt");
      const rows = await rules.evaluateAll((terms) =>
        terms.map((term) => {
          const descriptions: string[] = [];
          let next = term.nextElementSibling;
          while (next?.tagName === "DD") {
            descriptions.push(next.textContent || "");
            next = next.nextElementSibling;
          }
          return descriptions;
        }),
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const descriptions of rows) {
        expect(descriptions).toHaveLength(1);
        expect(descriptions.join("").trim()).not.toBe("");
      }
      if (scenario.id === 100) {
        await expect(dialog).toContainText(
          "Keep ≥80% of customer baseline by Dec 2031",
        );
        await expect(dialog).not.toContainText("Invest in the grid");
      }
      const reliability = rules.filter({ hasText: reliabilityTitle });
      await expect(reliability).toHaveText(reliabilityTitle);
      await expect(reliability.locator("+ dd")).toHaveText(reliabilityDetail);
      const ring = reliability.locator('svg[aria-hidden="true"]');
      await expect(ring).toBeVisible();
      const box = (await ring.boundingBox())!;
      expect(box.width).toBe(20);
      expect(box.x + box.width).toBeLessThan(
        (await reliability.getByText(reliabilityTitle).boundingBox())!.x,
      );
      await expect(
        dialog.getByRole("region", { name: "Goals" }),
      ).not.toContainText(
        /Not started|Recorded:|months completed|Delivered customer electricity divided/,
      );
      if (scenario.id === 113) {
        await expect(
          dialog.getByRole("status", { name: "Scenario forecast" }),
        ).toHaveAttribute("data-status", "loss");
      }
      const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
      if (reviewDir && scenario.id === 111) {
        await expect(
          dialog.getByRole("status", { name: "Scenario forecast" }),
        ).toHaveAttribute("data-status", /^(win|loss|unknown)$/);
        await dialog
          .getByRole("region", { name: "Goals" })
          .scrollIntoViewIfNeeded();
        await dialog.screenshot({
          path: path.join(
            reviewDir,
            `scenario-details-${testInfo.project.name}.png`,
          ),
        });
      }
    });
  }
}
