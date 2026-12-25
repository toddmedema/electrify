import path from "path";
import { expect, test } from "./fixtures";
import { openAvailableInterties, openBuild } from "./layout";

for (const theme of ["dark"] as const) {
  test(`simulation assumptions support decisions in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(page.getByRole("group", { name: "game speed" })).toBeVisible();
    const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
    const build = await openBuild(page);
    const first = build.locator(".buildOption").first();
    await first.getByRole("button", { name: /Show .* details/ }).click();
    await expect(first).toContainText("Accounting lifetime");
    await expect(first.getByRole("row", { name: /Fixed cost/ })).toContainText(
      "/yr",
    );
    const available = await openAvailableInterties(page);
    const trade = available.locator(".transmissionProject").first();
    await trade.getByRole("button", { name: /Review purchase of/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Loan option");
    await expect(dialog).not.toContainText("Payments start now");
    await expect(dialog).toContainText("Estimated upkeep");
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(
      dialog.getByRole("button", { name: "Take loan", exact: true }),
    ).toBeInViewport();
    if (reviewDir && testInfo.project.name === "mobile-390px") {
      // Finish the view transition before capturing the review frame.
      await page.waitForTimeout(400);
      await page.screenshot({
        path: path.join(reviewDir, "mobile-loan-review-dark.png"),
      });
    }
    await dialog.getByRole("button", { name: "close", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    // The neighbour's emissions are a metric on the corridor card now, beside its cost and
    // build time, rather than a separate disclosure below the list.
    await expect(trade.getByText("Emissions", { exact: true })).toBeVisible();
    await expect(trade.getByText(/^[\d,]+\s*\S+\/MWh$/)).toBeVisible();
    await trade.getByRole("button", { name: /^Show .* details$/ }).click();
    await expect(trade.getByRole("link")).toHaveCount(0);
    expect(
      await available.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page
      .getByRole("button", { name: "How power trading works", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Agreements", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        /select Build an intertie to compare costs and capacities/,
      ),
    ).toBeVisible();
    const sources = page.locator(".manual-sources a");
    await expect(sources.first()).toBeVisible();
    for (const citation of await sources.all()) {
      await expect(citation).toHaveAttribute("href", /^https:/);
      await expect(citation).toHaveAttribute("target", "_blank");
    }
  });
}
