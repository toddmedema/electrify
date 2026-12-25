import { CURRENCIES } from "../src/data/Currencies";
import { formatMoneyConcise, formatPurchasePrice } from "../src/helpers/Format";
import { reviewScreenshot } from "./review-screenshot";
import { expectDialogToFit } from "./dialog-layout";
import { expect, Locator, test } from "./fixtures";
import {
  openAvailableInterties,
  openBuild,
  reviewBuildProject,
} from "./layout";

async function expectTextToFit(elements: Locator) {
  await expect(elements.first()).toBeVisible();
  const overflow = await elements.evaluateAll((nodes) =>
    nodes.flatMap((el) => {
      const box = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      const range = document.createRange();
      // A range over the whole element includes decorative boxes, such as the rotated dial marks.
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (text.nextNode()) {
        const node = text.currentNode;
        if (node.parentElement?.closest(".srOnly")) continue;
        range.selectNodeContents(node);
        const outside = Array.from(range.getClientRects()).some(
          (rect) =>
            rect.width > 0 &&
            rect.height > 0 &&
            (rect.left < box.left + parseFloat(css.paddingLeft) - 1 ||
              rect.right > box.right - parseFloat(css.paddingRight) + 1 ||
              rect.top < box.top + parseFloat(css.paddingTop) - 1 ||
              rect.bottom > box.bottom - parseFloat(css.paddingBottom) + 1),
        );
        if (outside) return [el.textContent];
      }
      return [];
    }),
  );
  expect(
    overflow,
    "text must fit its box, including every wrapped line",
  ).toEqual([]);
}

for (const theme of ["dark"] as const) {
  test.describe(theme, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((mode) => {
        localStorage.clear();
        localStorage.setItem("theme", mode);
        localStorage.setItem("audioEnabled", "false");
      }, theme);
      await page.goto("/?scenario=100");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      await page.getByRole("button", { name: "pause", exact: true }).click();
      await openBuild(page);
      await expect(page.locator("main.base_main")).toHaveCount(1);
    });

    test(`Build keeps its title and shared cash and speed controls readable in ${theme}`, async ({
      page,
    }, info) => {
      const build = page.getByRole("region", { name: "Build", exact: true });
      const header = build.locator(".gameToolHeader");
      const title = header.getByRole("heading", { name: "Build", exact: true });
      const close = header.getByRole("button", {
        name: "Close Build",
        exact: true,
      });
      const hud = page.locator("#topbar");
      const status = hud.locator(".gameStatus");
      const speeds = hud.getByRole("group", {
        name: "game speed",
        exact: true,
      });
      const cash = status.locator(".gameStatusValue").first();
      await expect(speeds).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(close).toBeVisible();
      // Measure the whole layout in one frame and wait for the opening transition
      // and responsive styles to settle. Keep the original clearance requirements.
      await expect(async () => {
        const { boxes, headerHeight } = await header.evaluate((element) => {
          const controls = [
            element.querySelector("h2"),
            element.querySelector('button[aria-label="Close Build"]'),
            document.querySelector("#topbar"),
            document.querySelector("#topbar .gameStatus"),
            document.querySelector(
              '#topbar [role="group"][aria-label="game speed"]',
            ),
          ];
          const boxes = controls.map((control) => {
            if (!control)
              throw new Error("Build header or HUD control is missing");
            const { x, y, width, height } = control.getBoundingClientRect();
            return { x, y, width, height };
          });
          return { boxes, headerHeight: element.clientHeight };
        });
        const [heading, dismiss, hudBar, statusBox, clock] = boxes;
        expect(
          boxes.every(({ width, height }) => width > 0 && height > 0),
        ).toBe(true);
        // The tool header has a separator below its 56px control area.
        expect(headerHeight).toBeLessThanOrEqual(56);
        expect(hudBar.height).toBeLessThanOrEqual(56);
        expect(
          Math.abs(
            heading.y + heading.height / 2 - dismiss.y - dismiss.height / 2,
          ),
        ).toBeLessThanOrEqual(1);
        expect(heading.x + heading.width + 8).toBeLessThanOrEqual(dismiss.x);
        expect(statusBox.x + statusBox.width).toBeLessThanOrEqual(clock.x + 1);
        expect(clock.x + clock.width).toBeLessThanOrEqual(
          hudBar.x + hudBar.width,
        );
      }).toPass({ timeout: 12_000 });
      await expectTextToFit(title);
      await expectTextToFit(status.locator(".gameStatusValue"));
      await expect(hud).toBeInViewport();
      await expect(header).toBeInViewport();
      if (info.project.use.hasTouch) {
        for (const button of [
          ...(await speeds.getByRole("button").all()),
          close,
        ]) {
          const box = (await button.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
      }
      await reviewScreenshot(page, {
        path: info.outputPath(`build-header-${theme}.png`),
        animations: "disabled",
      });
      // Stress the same layout with the formatter's wider negative-balance text.
      // This probe changes only text, keeping the real header, styles and controls.
      await cash.evaluate((el) => {
        el.textContent = "$-9.99M";
      });
      await expectTextToFit(status.locator(".gameStatusValue"));
      const cashBox = (await cash.boundingBox())!;
      const clock = (await speeds.boundingBox())!;
      expect(cashBox.x + cashBox.width + 4).toBeLessThanOrEqual(clock.x);
    });

    for (const [category, name] of [
      ["Generators", "Solar"],
      ["Generators", "Natural Gas CC"],
      ["Storage", "Pumped Hydro"],
      ["Interties", "Pacific Northwest intertie"],
    ]) {
      test(`${name} purchase explanations and long titles wrap in ${theme}`, async ({
        page,
      }, info) => {
        if (category !== "Interties") {
          await page.getByRole("tab", { name: category, exact: true }).click();
          const build = page.getByRole("region", {
            name: "Build",
            exact: true,
          });
          const project = await reviewBuildProject(build, name);
          await expectDialogToFit(project);
          const heading = project.getByRole("heading", { level: 2 });
          const close = project.getByRole("button", {
            name: "Close project",
            exact: true,
          });
          await expect(heading).toContainText(name);
          await expectTextToFit(heading);
          const [titleBox, closeBox] = await Promise.all([
            heading.boundingBox(),
            close.boundingBox(),
          ]);
          expect(titleBox!.x + titleBox!.width + 7).toBeLessThanOrEqual(
            closeBox!.x,
          );
          const details = project.locator(".projectCandidateScroll");
          expect(
            await details.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await expect(details.locator(".projectOutput")).toHaveCount(0);
          await expectTextToFit(
            details.locator(
              ".buildPaymentComparison th, .buildPaymentComparison td",
            ),
          );
          for (const button of await project
            .locator(".projectCandidateActions button")
            .all()) {
            await expect(button).toBeInViewport({ ratio: 1 });
          }
          if (name === "Solar") {
            await expect(
              project.getByRole("checkbox", { name: /^Solar trackers/ }),
            ).toBeVisible();
            await reviewScreenshot(page, {
              path: info.outputPath(`solar-purchase-${theme}.png`),
              animations: "disabled",
            });
            const payments = project.getByRole("table", {
              name: "Cash and loan comparison",
            });
            // Exercise long currency prefixes and large denominations in the real phone layout.
            const total = payments.getByRole("row", { name: /^Total/ });
            const monthly = payments
              .getByRole("row", { name: /^Monthly payment/ })
              .getByRole("cell")
              .last();
            const setAmount = (cell: Element, text: string) => {
              cell.textContent = text;
            };
            for (const currency of [
              CURRENCIES.VND,
              CURRENCIES.NZD,
              CURRENCIES.MYR,
            ]) {
              await total
                .getByRole("cell")
                .first()
                .evaluate(
                  setAmount,
                  formatPurchasePrice(98_700_000_000, currency),
                );
              await monthly.evaluate(
                setAmount,
                formatMoneyConcise(8_760_000, currency),
              );
              await expectTextToFit(payments.getByRole("cell"));
            }
            const due = payments.getByRole("rowheader", { name: "Due now" });
            await expect(due).not.toHaveCSS(
              "color",
              await total
                .getByRole("rowheader")
                .evaluate((cell) => getComputedStyle(cell).color),
            );
            await expect(due).toHaveCSS("font-weight", "400");
            await expect(total.getByRole("rowheader")).toHaveCSS(
              "font-weight",
              "700",
            );
          }
          await close.click();
          await expect(project).toHaveCount(0);
          return;
        }
        const available = await openAvailableInterties(page);
        await available
          .getByRole("button", {
            name: `Review purchase of ${name}`,
            exact: true,
          })
          .click();
        const dialog = page.getByRole("dialog", { name: /^Build / });
        await expect(dialog).toBeVisible();
        await expect(
          page.locator(".MuiDialog-root").filter({ has: dialog }),
        ).toHaveCSS("opacity", "1");
        await expectDialogToFit(dialog);
        const content = dialog.locator(".MuiDialogContent-root");
        expect(
          await content.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await expectTextToFit(
          dialog.locator(
            ".resilienceBuildOptionDetail, .closableDialogTitleText, .decisionImpactFact strong",
          ),
        );
        const [title, close] = await Promise.all([
          dialog.locator(".closableDialogTitleText").boundingBox(),
          dialog
            .getByRole("button", { name: "close", exact: true })
            .boundingBox(),
        ]);
        expect(title!.x + title!.width + 7).toBeLessThanOrEqual(close!.x);
        const lineHeight = await dialog
          .locator(".closableDialogTitleText")
          .evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
        expect(
          Math.abs(title!.y + lineHeight / 2 - (close!.y + close!.height / 2)),
        ).toBeLessThanOrEqual(1);
        await dialog
          .getByRole("button", { name: "close", exact: true })
          .click();
        await expect(dialog).toHaveCount(0);
      });
    }

    test(`generator detail labels and values fit their columns in ${theme}`, async ({
      page,
    }, info) => {
      const details = page.getByRole("button", { name: /^Show .* details$/ });
      // The Build shell appears before its worker-backed quotes and disclosures.
      await expect(details.first()).toBeVisible();
      while (await details.count()) await details.first().click();
      await expect(
        page.locator(".MuiCollapse-root:not(.MuiCollapse-entered)"),
      ).toHaveCount(0);
      await expectTextToFit(
        page.locator(".buildDetailLabel, .buildDetailValue"),
      );
      const gas = page.locator(".buildOption").filter({
        has: page.getByRole("button", {
          name: "Select site for Natural Gas CC",
          exact: true,
        }),
      });
      await gas
        .getByRole("rowheader", { name: "Startup cost", exact: true })
        .scrollIntoViewIfNeeded();
      await reviewScreenshot(page, {
        path: info.outputPath(`generator-details-${theme}.png`),
        animations: "disabled",
      });
    });
  });
}

test("maximum scale keeps menu titles, sign-in and setup values readable", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "2"));
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const checkWidths = async (selector: string) => {
    await expect(page.locator(".screenPage")).toHaveCount(1);
    const items = page.locator(selector);
    await expect(items.first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect
      .soft(
        await items.evaluateAll((elements) =>
          elements
            .filter((element) => {
              const rect = element.getBoundingClientRect();
              return (
                rect.left < -1 ||
                rect.right > window.innerWidth + 1 ||
                element.scrollWidth > element.clientWidth + 1
              );
            })
            .map((element) => element.textContent),
        ),
      )
      .toEqual([]);
  };
  await checkWidths('[aria-label="Sign in"] button');
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await checkWidths(".screenHeaderTitle, .missionSectionHeader button");
  await page.getByRole("button", { name: "All challenges" }).click();
  const tags = page.locator(".missionThemeTag .MuiChip-label");
  await expect(tags.first()).toBeVisible();
  expect
    .soft(
      await tags.evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            node.getBoundingClientRect().height <=
            node.parentElement!.clientHeight + 1,
        ),
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "View Custom Game details" }).click();
  await expect(page.locator("#ownership")).toBeVisible();
  await checkWidths(
    ".screenHeaderTitle, .screenHeaderStart, #gameSetupTable td:visible, #gameSetupTable [role=combobox]:visible",
  );
});
