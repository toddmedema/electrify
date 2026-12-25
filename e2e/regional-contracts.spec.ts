import { expect, test } from "./fixtures";
import { editSavedGame, readSavedGame, waitForSavedGame } from "./save-fixture";
import { openAgreements, openAvailableInterties } from "./layout";
import { expectDialogToFit } from "./dialog-layout";
import { reviewScreenshot } from "./review-screenshot";
import { TRANSITION_GRANT_KEY } from "../src/data/CarbonTransition";
import { runMonths } from "../src/testing/RunMonths";
import { loadSimData } from "../src/testing/SimData";

test("regional intertie offers three tradeoffs and signing survives a restart @minimum-phone", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const trade = await openAgreements(page);
  await expect(trade.getByText(/compare offers when it opens/)).toBeVisible();
  await expect(trade.locator(".transmissionProject")).toHaveCount(0);
  await openAvailableInterties(page);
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
  // Run the real 18 months of construction: the loader rejects a save whose clock jumped
  // past its month history and dated events.
  await editSavedGame(page, ({ game }) => {
    loadSimData(game.location);
    // The first free response declines the grant without committing the plant
    // to retirement or adding cash to the intertie budget.
    runMonths(game, 18 - game.date.monthsElapsed);
    expect(game.date.monthsElapsed).toBe(18);
    expect(
      game.worldEvents.occurrences.find(
        (event) => event.key === TRANSITION_GRANT_KEY,
      )?.attributes.choice,
    ).toBe("flexible");
    game.speed = "PAUSED";
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await openAgreements(page);
  const line = trade.locator(".transmissionLine");
  await expect(
    line.getByText("Pacific Northwest", { exact: true }),
  ).toBeVisible();
  await line.getByRole("button", { name: "Compare offers" }).click();
  const offers = page.getByRole("dialog", { name: /Compare offers/ });
  await expect(offers).toHaveAccessibleName(
    /Pacific Northwest.*Northern intertie/,
  );
  await expectDialogToFit(offers);
  await expect(
    offers.getByRole("article", { name: /Seasonal surplus/ }),
  ).toContainText("Interruptible");
  await expect(
    offers.getByRole("article", { name: /Firm supply/ }),
  ).toContainText("10% of supply");
  await offers
    .getByRole("button", { name: /Review .*Firm supply agreement/ })
    .click();
  const firmReview = page.getByRole("dialog", { name: /Review .*Firm supply/ });
  await expect(firmReview).toContainText(
    "Pay for at least 10% of available energy",
  );
  await expect(firmReview).toContainText("Covers shortages before spot power");
  await firmReview.getByRole("button", { name: "Back", exact: true }).click();
  await expect(firmReview).toBeHidden();
  const long = offers.getByRole("article", { name: /Long-term supply/ });
  await expect(long).toContainText("70% of supply");
  const review = offers.getByRole("button", {
    name: /Review .*Long-term supply agreement/,
  });
  await review.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Pay for at least 70% of available energy",
  );
  await expect(dialog).toContainText("Used before dispatchable plants");
  await expect(
    dialog.getByText(/One agreement at a time per intertie/),
  ).toBeInViewport({ ratio: 1 });
  await expectDialogToFit(dialog);
  await reviewScreenshot(dialog, {
    path: testInfo.outputPath("regional-long-term-contract.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Accept agreement" }).click();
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
      .getByRole("region", { name: "Signed agreements", exact: true })
      .getByRole("article", { name: /Long-term supply/ }),
  ).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await openAgreements(page);
  await expect(
    trade
      .getByRole("region", { name: "Signed agreements", exact: true })
      .getByRole("article", { name: /Long-term supply/ }),
  ).toBeVisible();
});
