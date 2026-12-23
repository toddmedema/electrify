import { expect, test } from "./fixtures";
import { editSavedGame, readSavedGame, waitForSavedGame } from "./save-fixture";
import { openAvailableInterties } from "./layout";
import { expectDialogToFit } from "./dialog-layout";
import { reviewScreenshot } from "./review-screenshot";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../src/helpers/DateTime";

test("regional intertie offers three tradeoffs and signing survives a restart @minimum-phone", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openAvailableInterties(page);
  const trade = page.getByRole("region", { name: "Trade", exact: true });
  await expect(
    trade.getByText("Build or resume an intertie to see offers."),
  ).toBeVisible();
  await trade
    .getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
    })
    .click();
  const purchase = page.getByRole("dialog");
  await purchase.getByRole("button", { name: "Pay cash" }).click();
  await waitForSavedGame(
    page,
    (game) =>
      !!game.transmission?.lines.some(
        (line) => line.corridorId === "california-north",
      ),
    "Intertie purchase saved",
  );
  await editSavedGame(page, ({ game }) => {
    const line = game.transmission!.lines.find(
      (line) => line.corridorId === "california-north",
    )!;
    line.yearsToBuildLeft = 0;
    line.constructionKgco2eEmitted = line.constructionKgco2eTotal;
    const minute = 18 * MINUTES_PER_MONTH;
    const shift = minute - game.date.minute;
    game.date = getDateFromMinute(minute, game.startingYear);
    game.objectiveProgress = undefined;
    for (const tick of game.timeline) tick.minute += shift;
    game.speed = "PAUSED";
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await openAvailableInterties(page);
  const offers = trade.getByRole("region", { name: "Offers", exact: true });
  await expect(
    offers.getByRole("article", { name: /Seasonal surplus/ }),
  ).toContainText("Interruptible");
  await expect(
    offers.getByRole("article", { name: /Firm supply/ }),
  ).toContainText("Minimum energy");
  await offers
    .getByRole("button", { name: /Review .*Firm supply trade/ })
    .click();
  const firmReview = page.getByRole("dialog");
  await expect(firmReview).toContainText(
    "Pay for at least 10% of available energy",
  );
  await expect(firmReview).toContainText("Covers shortages before spot power");
  await firmReview.getByRole("button", { name: "Back", exact: true }).click();
  await expect(firmReview).toBeHidden();
  const long = offers.getByRole("article", { name: /Long-term supply/ });
  await expect(long).toContainText("Minimum energy");
  const review = offers.getByRole("button", {
    name: /Review .*Long-term supply trade/,
  });
  await review.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Pay for at least 70% of available energy",
  );
  await expect(dialog).toContainText("Used before dispatchable plants");
  await expectDialogToFit(dialog);
  await reviewScreenshot(dialog, {
    path: testInfo.outputPath("regional-long-term-contract.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Accept trade" }).click();
  await waitForSavedGame(
    page,
    (game) =>
      !!game.transmission?.acceptedAgreements?.some(
        (receipt) => receipt.blockId === "regional:california-north:takeOrPay",
      ),
    "Signed contract saved",
  );
  expect(
    (await readSavedGame(page))!.transmission!.acceptedAgreements,
  ).toHaveLength(1);
  await expect(
    trade
      .getByRole("region", { name: "Active", exact: true })
      .getByRole("article", { name: /Long-term supply/ }),
  ).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await openAvailableInterties(page);
  await expect(
    trade
      .getByRole("region", { name: "Active", exact: true })
      .getByRole("article", { name: /Long-term supply/ }),
  ).toBeVisible();
});
