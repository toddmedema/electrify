import { expect, test } from "./fixtures";
import { expectCenteredButtonIcons, openPane, openFleet } from "./layout";
import { reviewScreenshot } from "./review-screenshot";
import { editSavedGame, waitForSavedGame } from "./save-fixture";

const theme = "dark";

test.describe(() => {
  test(`event selection and history filters in ${theme}`, async ({
    page,
  }, testInfo) => {
    if (testInfo.project.name === "desktop-chromium") {
      await page.setViewportSize({ width: 1680, height: 1000 });
    }
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=106");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await openPane(
      page.locator(".insights:visible"),
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    const upcoming = page
      .getByRole("region", { name: "Upcoming scenario events" })
      .getByRole("button")
      .first();
    await expect(upcoming).toBeVisible();
    await upcoming.click();
    await expect(page.locator(".insightEventChip.active")).toBeVisible();
    await expect(page.locator(".insightEventDetails")).toBeVisible();
    await page.keyboard.press("Escape");
    await openPane(
      page.locator(".eventLog"),
      page.getByRole("button", { name: "Events", exact: true }),
    );
    const filter = page.getByRole("button", {
      name: "Filter event history, All events",
    });
    await expectCenteredButtonIcons(filter);
    await filter.click();
    await page.getByRole("menuitemcheckbox", { name: "Blackouts" }).click();
    await page
      .getByRole("menuitemcheckbox", { name: "Market & finance" })
      .click();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "World events" }),
    ).toBeChecked();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "Projects" }),
    ).toBeChecked();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "Blackouts" }),
    ).not.toBeChecked();
    await page.getByRole("menuitem", { name: "Done" }).click();
    const filterButton = page.getByRole("button", {
      name: "Filter event history, World events, Projects",
    });
    await expect(filterButton).toBeVisible();
    await page.mouse.move(0, 0);
    await filterButton.blur();
    await expect(filterButton).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await openFleet(page);
    const history = page
      .locator(".eventLog:not([inert] *)")
      .getByRole("region", { name: "Event history", exact: true });
    await openPane(
      history,
      page.getByRole("button", { name: "Events", exact: true }),
    );
    await expect(
      history.getByRole("button", {
        name: "Filter event history, World events, Projects",
      }),
    ).toBeVisible();
  });
});

test("Carbon Fee Events explains the law without giving the live result early @phone @minimum-phone", async ({
  page,
}, info) => {
  await page.addInitScript(
    (theme) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("audioEnabled", "false");
    },
    info.project.use.hasTouch ? "dark" : "light",
  );
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const log = page.locator(".eventLog");
  await openPane(
    log,
    page.getByRole("button", { name: "Events", exact: true }),
  );
  const upcoming = log.getByRole("region", {
    name: "Upcoming events",
    exact: true,
  });
  const context = upcoming.getByText(
    "A new state law ties the fee to emissions, which are higher for coal. Coal and gas will cost more to run.",
    { exact: true },
  );
  await expect(context).toBeVisible();
  await expect(upcoming).not.toContainText("is now in force");
  await context.scrollIntoViewIfNeeded();
  await reviewScreenshot(page, {
    path: info.outputPath("carbon-fee-event-details.png"),
    animations: "disabled",
  });
});

test("Valley Events warns about the final inherited supply cutoff @phone", async ({
  page,
}) => {
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openPane(
    page.locator(".eventLog"),
    page.getByRole("button", { name: "Events", exact: true }),
  );
  const upcoming = page.getByRole("region", {
    name: "Upcoming events",
    exact: true,
  });
  await expect(upcoming.getByText("Expected Jan 2025")).toBeVisible();
  await expect(
    upcoming.getByText("Québec hydro will end.", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".eventLog")
      .getByText(/will remain available for market purchases/),
  ).toHaveCount(0);
});

test("the full-screen chart names its numbered events and each badge names itself on hover", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/?scenario=106");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openPane(
    page.locator(".insights:visible"),
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  const paneEvent = page
    .getByRole("region", { name: "Upcoming scenario events" })
    .getByRole("button")
    .first();
  await expect(paneEvent).toBeVisible();
  const title = (
    await paneEvent.locator(".insightEventTitle").innerText()
  ).trim();

  await page
    .getByRole("button", { name: "Expand Supply & Demand chart" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Supply & Demand" });
  const rail = dialog.getByRole("region", { name: "Upcoming scenario events" });
  await expect(rail).toContainText(title);
  // Opening an event inside the chart keeps its details in the chart.
  await rail.getByRole("button").first().click();
  await expect(dialog.locator(".insightEventDetails")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.locator(".insightEventDetails")).toBeHidden();
  await expect(dialog).toBeVisible();

  // The badges are canvas pixels in the row above the plot: sweep it for the first one.
  const plot = (await dialog.locator(".u-over").first().boundingBox())!;
  const tooltip = dialog.locator(".chartEventTooltip").first();
  let named = "";
  for (let x = plot.x; x < plot.x + plot.width && !named; x += 3) {
    await page.mouse.move(x, plot.y - 12);
    if (
      (await tooltip.evaluate((el) => getComputedStyle(el).display)) === "block"
    )
      named = await tooltip.innerText();
  }
  expect(named).toContain(title);
  const tip = (await tooltip.boundingBox())!;
  const chart = (await dialog.locator(".uplot").first().boundingBox())!;
  expect(tip.y + tip.height <= chart.y || tip.y >= chart.y + chart.height).toBe(
    true,
  );
  // Moving down onto the data takes the badge's name away.
  await page.mouse.move(plot.x + plot.width / 2, plot.y + plot.height / 2);
  await expect(tooltip).toBeHidden();
});

test("fast-forward groups repeat blackouts and keeps their history inspectable", async ({
  page,
}, info) => {
  await page.addInitScript(
    (theme) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("audioEnabled", "false");
    },
    info.project.use.hasTouch ? "dark" : "light",
  );
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await waitForSavedGame(page, () => true, "Carbon Fee opening is saved");
  await editSavedGame(page, (save) => {
    // The fleet can still serve quieter hours, so the real dispatch produces repeat episodes.
    for (const facility of save.game.facilities) facility.peakW *= 0.78;
    // Give Event history enough earlier entries to scroll past its summary on desktop.
    save.game.eventLog = Array.from({ length: 24 }, (_, index) => ({
      id: 24 - index,
      kind: "BUILD",
      label: "Jan 2020",
      message: "Built a generator.",
    }));
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "fast speed", exact: true }).click();

  const toast = page
    .locator(".gameNotification")
    .getByText("Blackouts during fast-forward", { exact: true });
  await expect(toast).toBeVisible();
  await toast.click();
  const history = page.getByRole("region", { name: "Event history" });
  const summary = history.getByRole("region", {
    name: "Blackouts during fast-forward",
  });
  await expect(summary).toBeFocused();

  const summaryHeading = summary.getByRole("heading", {
    name: "Latest fast-forward blackouts",
  });
  const historyHeading = history.getByRole("heading", {
    name: "Event history",
  });
  const summaryClearance = () =>
    summaryHeading.or(historyHeading.locator("..")).evaluateAll((elements) => {
      const header = elements.find((element) => element.matches("header"));
      const target = elements.find((element) => element !== header);
      if (
        elements.length !== 2 ||
        !target?.getClientRects().length ||
        !header?.getClientRects().length
      ) {
        throw new Error("Both history headings must be rendered");
      }
      const targetTop = target.getBoundingClientRect().top;
      const headerBottom = header.getBoundingClientRect().bottom;
      return targetTop - headerBottom;
    });
  await test.step("blackout summary clears the sticky history heading", async () => {
    expect(await summaryClearance()).toBeGreaterThanOrEqual(0);
    await info.attach(
      "repair-proof:blackout summary clears the sticky history heading",
      {
        body: "passed",
        contentType: "text/plain",
      },
    );
  });
  const warning = summary.getByText(/^First shortage/);
  const firstShortage = (await warning.innerText()).split(" · ")[0];
  await expect(
    summary.getByText(/^(?:[2-9]|[1-9]\d+) blackouts ·/),
  ).toBeVisible();
  await expect(warning).toContainText(firstShortage);
  await expect(summary.getByText(/peak shortage/)).toBeVisible();
  await expect(warning).toContainText("Power restored");
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect(summary).toBeVisible();
  await reviewScreenshot(summary, {
    path: info.outputPath("fast-forward-blackouts.png"),
  });
  await expect(history).toBeVisible();
  await expect
    .poll(() => history.locator(".kind-BLACKOUT").count())
    .toBeGreaterThanOrEqual(2);
  await expect(history.locator(".kind-BLACKOUT_OVER").first()).toBeVisible();
});

test.describe("Missing story asset", () => {
  test.use({ serviceWorkers: "block" });
  test("Carbon Fee remains playable without the optional story catalogue", async ({
    page,
  }) => {
    let requested = false;
    await page.route("**/ScenarioEventDetails.*json", (route) => {
      requested = true;
      return route.fulfill({ status: 503 });
    });
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const log = page.locator(".eventLog");
    await openPane(
      log,
      page.getByRole("button", { name: "Events", exact: true }),
    );
    expect(requested).toBe(true);
    await expect(
      log.getByText("Coal and gas will cost more to run.", { exact: true }),
    ).toBeVisible();
  });
});
