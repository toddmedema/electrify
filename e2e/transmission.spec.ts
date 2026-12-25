import { expectFleetRowColumns } from "./fleet-row-columns";
import type { Locator } from "@playwright/test";
import { reviewScreenshot } from "./review-screenshot";
import { expect, test } from "./fixtures";
import {
  expectSectionHeadings,
  openAvailableInterties,
  openBuild,
  openPane,
  openFleet,
} from "./layout";

async function cardInsets(card: Locator) {
  return card.evaluate((element) => {
    const panel = element.closest(".gameToolPanel")!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return [
      Math.round(rect.left - panel.left),
      Math.round(panel.right - rect.right),
    ];
  });
}

async function expectIntertieHeadingGap(projects: Locator) {
  const [headingBox, northBox, southBox] = await Promise.all([
    projects
      .getByRole("heading", { name: "Available Interties" })
      .boundingBox(),
    projects.getByTestId("transmission-project-california-north").boundingBox(),
    projects.getByTestId("transmission-project-california-south").boundingBox(),
  ]);
  const headingGap = northBox!.y - headingBox!.y - headingBox!.height;
  const cardGap = southBox!.y - northBox!.y - northBox!.height;
  expect(headingGap).toBeGreaterThanOrEqual(0);
  expect(headingGap).toBeLessThanOrEqual(cardGap + 1);
}

test("Agreements keeps the Interties heading aligned and restores Inspect on keyboard reopen @phone @minimum-phone", async ({
  page,
}) => {
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const pane = page.getByRole("region", { name: "Agreements", exact: true });
  await openPane(
    pane,
    page.getByRole("button", { name: "Agreements", exact: true }),
  );
  const heading = pane
    .locator(".transmissionFleet .facilitySectionLabel")
    .and(pane.getByRole("heading", { name: /^Interties/ }));
  await expect(heading).toBeVisible();
  await expectSectionHeadings(heading, "Interties");

  const inspect = pane
    .locator('[data-corridor-id="california-north"]')
    .getByRole("button", { name: /^Inspect / });
  await inspect.focus();
  await page.keyboard.press("Escape");
  await expect(pane).toBeHidden();
  await page.keyboard.press("t");
  await expect(inspect).toBeFocused();
});

test("Available Interties clears its heading at full desktop height", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game" }).click();
  await expectIntertieHeadingGap(await openAvailableInterties(page));
});

for (const motion of [undefined, "reduce", "no-preference"] as const) {
  const remaining = motion ? 1 : 0;
  const target = remaining
    ? `one of two interties (${motion})`
    : "its last intertie";
  test(`Agreements keeps keyboard focus after cancelling ${target} @phone @minimum-phone`, async ({
    page,
  }) => {
    if (motion) await page.emulateMedia({ reducedMotion: motion });
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game" }).click();
    const projects = await openAvailableInterties(page);
    await projects
      .getByRole("button", {
        name: "Review purchase of Pacific Northwest intertie",
      })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Take loan" }).click();
    await expect(dialog).toHaveCount(0);
    const pane = page.getByRole("region", { name: "Agreements", exact: true });
    if (remaining) {
      await openAvailableInterties(page);
      await projects
        .getByTestId("transmission-project-california-south")
        .getByRole("button", { name: /Review purchase/ })
        .click();
      await dialog.getByRole("button", { name: "Take loan" }).click();
      await expect(dialog).toHaveCount(0);
    }
    const lines = pane.locator(".transmissionLine");
    await expect(lines).toHaveCount(remaining + 1);
    const line = pane.locator(
      '.transmissionLine[data-corridor-id="california-north"]',
    );
    await line.getByRole("button", { name: /^Inspect/ }).press("Enter");
    const cancel = line.getByRole("button", { name: /^Cancel construction/ });
    await cancel.press("Enter");
    await dialog.getByRole("button", { name: "Never mind" }).press("Enter");
    await expect(cancel).toBeFocused();
    await cancel.press("Enter");
    await dialog
      .getByRole("button", { name: "Cancel construction" })
      .press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(line).toHaveCount(0);
    await expect(lines).toHaveCount(remaining);
    await expect
      .poll(() =>
        pane.evaluate((element) => {
          const active = document.activeElement;
          return element.contains(active) ? "inside" : active?.tagName;
        }),
      )
      .toBe("inside");
    const focused = pane.getByRole("button").and(page.locator(":focus"));
    await expect(focused).toBeVisible();
    await expect(focused).toBeEnabled();
  });
}

test("California players can build and understand an intertie @phone @minimum-phone", async ({
  page,
}, testInfo) => {
  test.skip(
    !new Set(["desktop-chromium", "mobile-390px", "mobile-360px"]).has(
      testInfo.project.name,
    ),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game" }).click();

  await expect(page.getByRole("group", { name: "game speed" })).toBeVisible();
  const facilities = page.locator(".facilities:visible");
  await openFleet(page);
  const build = await openBuild(page);
  await expect(build.getByRole("tab", { name: "Interties" })).toHaveCount(0);
  const buildInsets = await cardInsets(build.locator(".buildOption").first());
  const projects = await openAvailableInterties(page);
  await expect(
    projects.getByRole("heading", { name: "Share power with nearby grids" }),
  ).toHaveCount(0);
  await expect(
    projects.getByRole("heading", { name: "Connection projects" }),
  ).toHaveCount(0);
  await expect(
    projects.getByRole("heading", { name: "Pacific Northwest", exact: true }),
  ).toBeVisible();
  await expect(projects.getByLabel("Buying")).toHaveCount(0);
  await expect(projects.getByRole("slider")).toHaveCount(0);
  await expect(projects.getByLabel(/Sort interties/i)).toHaveCount(0);
  await expect(projects.getByText("Total cost").first()).toBeVisible();
  const northernProject = projects.getByTestId(
    "transmission-project-california-north",
  );
  expect(await cardInsets(northernProject)).toEqual(buildInsets);
  await expectIntertieHeadingGap(projects);
  await northernProject
    .getByRole("button", { name: "Show Pacific Northwest details" })
    .click();
  await expect(
    northernProject.getByText("Down payment", { exact: true }),
  ).toHaveCount(0);
  await expect(northernProject.locator(".intertieAvailability")).toBeVisible();
  const availability = northernProject.getByRole("group", {
    name: "Typical monthly import availability",
  });
  const summary = (await availability.textContent())!;
  const availabilityChart = availability.getByRole("img");
  await availabilityChart.hover({ position: { x: 1, y: 12 } });
  await expect(availability).toContainText(/Jan: .*% · .*MW/);
  await availability.focus();
  await availability.press("End");
  await expect(availability).toContainText(/Dec: .*% · .*MW/);
  await page.mouse.move(0, 0);
  await availability.evaluate((element: HTMLElement) => element.blur());
  await expect(availability).toHaveText(summary);
  if (testInfo.project.name === "mobile-360px") {
    const firstBuild = projects
      .getByRole("button", {
        name: "Review purchase of Pacific Northwest intertie",
      })
      .first();
    const box = await firstBuild.boundingBox();
    expect(box).not.toBeNull();
    await firstBuild.scrollIntoViewIfNeeded();
    await expect(firstBuild).toBeInViewport();
  }

  await projects
    .getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
    })
    .first()
    .click();
  const review = page.getByRole("dialog");
  await expect(review).toContainText("$11.5M now + ");
  await expect(review.getByText(/^\$11\.5M now \+ /)).toContainText("/mo");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Take loan" })
    .click();
  await expect(
    page.getByText("Intertie approved. Online in 17 months."),
  ).toBeVisible();
  await expect(projects).toBeVisible();
  await expect(northernProject).toHaveCount(0);
  await expect(
    projects.getByRole("button", { name: "Build an intertie" }),
  ).toHaveAttribute("aria-expanded", "false");
  const agreements = page.getByRole("region", {
    name: "Agreements",
    exact: true,
  });
  const project = agreements.locator(".transmissionLine");
  await expect(project).toContainText("Building 0% · 18 months left");
  await expect(
    project.getByRole("button", { name: "Compare offers" }),
  ).toHaveCount(0);
  const construction = await project.locator(".facilityText").innerText();
  for (const name of ["Buying", "Selling"]) {
    const field = agreements.getByRole("combobox", { name, exact: true });
    const lines = await field.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    });
    expect(lines, name).toBe(1);
  }
  await project.getByRole("button", { name: /^Inspect/ }).click();
  await expect(
    project.getByRole("button", { name: /^Cancel construction/ }),
  ).toBeVisible();
  await openFleet(page);
  await expect(
    facilities.getByRole("heading", { name: /^Interties/ }),
  ).toBeVisible();
  await expect(
    facilities.getByText(/Building \d+% · \d+ months? left/),
  ).toBeVisible();
  await expect(facilities.locator(".tradingControls")).toHaveCount(1);
  const line = facilities.locator(".transmissionLine").first();
  await expect(line.locator(".facilityText")).toHaveText(construction, {
    useInnerText: true,
  });
  await expect(line.getByRole("button", { name: /^Reorder/ })).toHaveCount(0);
  const inspectLine = line.getByRole("button", { name: /^Inspect/ });
  await inspectLine.click();
  await expect(inspectLine).toHaveAttribute("aria-expanded", "true");
  const grip = facilities.getByRole("button", { name: /^Reorder/ }).first();
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(facilities.locator(".facilityRow.dragging")).toHaveCount(1);
  await expect(inspectLine).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(facilities.locator(".facilityRow.dragging")).toHaveCount(0);
  await expect(inspectLine).toHaveAttribute("aria-expanded", "false");
  expect(
    await line.evaluate((element) => {
      const row = element
        .querySelector(".facilityDisclosure")!
        .getBoundingClientRect();
      const chevron = element
        .querySelector(".facilityChevron")!
        .getBoundingClientRect();
      return Math.abs(
        row.y + row.height / 2 - (chevron.y + chevron.height / 2),
      );
    }),
  ).toBeLessThanOrEqual(1);
  const buying = facilities.getByRole("combobox", {
    name: "Buying",
    exact: true,
  });
  const selling = facilities.getByRole("combobox", {
    name: "Selling",
    exact: true,
  });
  await expect(buying).toContainText("Shortages only");
  await expect(selling).toContainText("Surplus only");
  await buying.scrollIntoViewIfNeeded();
  const controls = await facilities
    .locator(".tradingRuleFields")
    .evaluate((fields) => {
      const [buying, selling] = Array.from(
        fields.querySelectorAll(".MuiInputBase-root"),
      ).map((element) => element.getBoundingClientRect());
      return {
        yOffset: Math.abs(buying.y - selling.y),
        sellingIsRight: selling.x > buying.x,
      };
    });
  expect(controls.yOffset).toBeLessThanOrEqual(1);
  expect(controls.sellingIsRight).toBe(true);
  await buying.click();
  const buyingOptions = page.getByRole("option");
  await expect(buyingOptions).toHaveText([
    "None",
    "Shortages only",
    "Shortages + Charging",
  ]);
  expect(
    (await buyingOptions.allTextContents()).every(
      (text) => text.trim().split(/\s+/).length <= 3,
    ),
  ).toBe(true);
  await page
    .getByRole("option", { name: "Shortages + Charging", exact: true })
    .click();
  await expect(buying).toContainText("Shortages + Charging");
  await expect(selling).toContainText("Surplus only");
  await selling.click();
  const sellingOptions = page.getByRole("option");
  await expect(sellingOptions).toHaveText([
    "None",
    "Surplus only",
    "All profitable",
  ]);
  expect(
    (await sellingOptions.allTextContents()).every(
      (text) => text.trim().split(/\s+/).length <= 3,
    ),
  ).toBe(true);
  await page
    .getByRole("option", { name: "All profitable", exact: true })
    .click();
  await expect(buying).toContainText("Shortages + Charging");
  await expect(selling).toContainText("All profitable");
  for (const select of [buying, selling]) {
    expect(
      await select.evaluate(
        (element) =>
          element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1,
      ),
    ).toBe(true);
  }
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await page.mouse.move(0, 0);
    await expect(page.locator(".MuiSnackbar-root")).toHaveCount(0);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  }
  await reviewScreenshot(facilities, {
    path: testInfo.outputPath("intertie-trading-rules.png"),
    animations: "disabled",
  });
  await expect(
    facilities.getByText("Northern intertie", { exact: true }),
  ).toHaveCount(1);
  expect(
    await facilities.evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    ),
  ).toBeLessThanOrEqual(1);
});

test("island grids do not offer interties or power exchange", async ({
  page,
}, testInfo) => {
  test.skip(
    !new Set(["desktop-chromium", "mobile-390px", "mobile-360px"]).has(
      testInfo.project.name,
    ),
  );
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/?scenario=105");
  await page.getByRole("button", { name: "Start game" }).click();

  await expect(page.getByRole("group", { name: "game speed" })).toBeVisible();
  const facilities = page.locator(".facilities:visible");
  await openFleet(page);
  await expect(facilities.getByRole("tab", { name: "Interties" })).toHaveCount(
    0,
  );

  const insights = page.locator(".insights:visible");
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  await insights.getByRole("button", { name: /Charts \(/ }).click();
  await expect(
    insights.getByRole("checkbox", { name: "Agreements" }),
  ).toHaveCount(0);
  await expect(
    insights.getByRole("heading", { name: "Agreements" }),
  ).toHaveCount(0);
});

test("unified facility rows support keyboard inspection and dispatch reordering", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const facilities = await openFleet(page);
  const rows = facilities.locator(".facilityRow");
  await expect(rows).toHaveCount(2);
  const originalFirstId = await rows
    .first()
    .getAttribute("data-rfd-draggable-id");
  await expect(rows.first().locator(".facilityDisclosure")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await facilities.locator("#chartSupplyDemand").getByRole("img").focus();
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press("Tab");
    if (
      await rows
        .first()
        .locator(".facilityDisclosure")
        .evaluate((row) => row === document.activeElement)
    )
      break;
  }
  await expect(rows.first().locator(".facilityDisclosure")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows.first().locator(".facilityDisclosure")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(rows.first().locator(".facilityDisclosure")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.keyboard.press("Enter");
  await rows.first().locator(".facilityDragHandle").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(rows.last()).toHaveAttribute(
    "data-rfd-draggable-id",
    originalFirstId!,
  );
  await expect(rows.last().locator(".facilityDragHandle")).toBeFocused();
  // Reordering generators does not create an owned intertie section.
  await expect(facilities.locator(".transmissionFleet")).toHaveCount(0);
});

for (const theme of ["light"] as const) {
  test(`owned intertie details and construction align in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const facilities = page.locator(".facilities:visible");
    await openFleet(page);
    await openAvailableInterties(page);
    await page
      .getByTestId("transmission-project-california-south")
      .getByRole("button", { name: /Review purchase/ })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Take loan" })
      .click();
    await openFleet(page);
    const line = facilities.locator(".transmissionLine").first();
    await expectFleetRowColumns(facilities, line);
    const buying = facilities.getByRole("combobox", {
      name: "Buying",
      exact: true,
    });
    await buying.scrollIntoViewIfNeeded();
    const controls = await facilities
      .locator(".tradingRuleFields")
      .evaluate((fields) => {
        const [buyingFrame, sellingFrame] = Array.from(
          fields.querySelectorAll(".MuiInputBase-root"),
        ).map((element) => element.getBoundingClientRect());
        return {
          yOffset: Math.abs(buyingFrame.y - sellingFrame.y),
          sellingIsRight: sellingFrame.x > buyingFrame.x,
        };
      });
    expect(controls.yOffset).toBeLessThanOrEqual(1);
    expect(controls.sellingIsRight).toBe(true);
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.mouse.move(0, 0);
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await expect(page.locator(".MuiSnackbar-root")).toHaveCount(0);
    }
    await reviewScreenshot(facilities.locator(".transmissionFleet"), {
      path: testInfo.outputPath(`intertie-controls-${theme}.png`),
      animations: "disabled",
    });
    await line.getByRole("button", { name: /^Inspect/ }).click();
    await expect(line).toContainText(/Building \d+% · \d+ months? left/);
    await expect(line.locator(".constructionProgress")).toBeVisible();
    await expect(line.locator(".transmissionMetrics")).toContainText(
      "Import capacity",
    );
    await expect(line.locator(".transmissionMetrics")).toContainText(
      "Emissions",
    );
    await expect(line).not.toContainText(
      "Power can flow when construction finishes",
    );
    await expect(line.locator(".MuiChip-root")).toHaveCount(0);
    const [metricsBox, summaryBox] = await Promise.all([
      line.locator(".transmissionMetrics").boundingBox(),
      line.locator(".transmissionArchetype .MuiTypography-root").boundingBox(),
    ]);
    expect(summaryBox!.x).toBeCloseTo(metricsBox!.x, 0);
    expect(
      await line.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    // The icon and its construction badge dim together, as a plant's avatar does
    expect(
      await line
        .locator(".transmissionIcon")
        .evaluate((el) => Number(getComputedStyle(el).opacity)),
    ).toBeLessThan(1);
    await expect(
      line.locator('.transmissionIcon [data-concept="construction"]'),
    ).toBeAttached();
    await line.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath(`intertie-${theme}.png`),
    });
  });

  test(`intertie review stays at the top right in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await expect(page.getByRole("group", { name: "game speed" })).toBeVisible();
    await openFleet(page);
    await openAvailableInterties(page);
    // Corridor cards are build cards now, so the heading and Review button come from
    // MUI's CardHeader exactly as they do on the generator and storage cards.
    for (const card of await page.locator(".transmissionProject").all()) {
      const heading = card.locator(".MuiCardHeader-root");
      const review = heading.getByRole("button", {
        name: /Review purchase of/,
      });
      await expect(review.locator("svg")).toBeVisible();
      // h6, matching the dialog's own "Build..." title: a card list is what heading
      // navigation is for, and h3 under an h6 was a backwards jump.
      const title = heading.getByRole("heading", { level: 6 });
      const titleBox = (await title.boundingBox())!;
      const buttonBox = (await review.boundingBox())!;
      const headerBox = (await heading.boundingBox())!;
      const contextBox = (await card
        .locator(".buildOptionContext")
        .first()
        .boundingBox())!;
      expect(buttonBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
      expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(contextBox.y);
      expect(buttonBox.height).toBeGreaterThanOrEqual(
        testInfo.project.use.hasTouch ? 44 : 40,
      );
      expect(
        await card.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await expect(card.locator(".buildOptionContext").first()).toContainText(
        /corridor/,
      );
      // The metric grid carries the decision; the archetype and outlook wait behind details
      await expect(
        card.getByText("Import capacity", { exact: true }),
      ).toBeVisible();
      await expect(card.getByText("Emissions", { exact: true })).toBeVisible();
      await expect(
        card.getByRole("img", { name: /^Typical year of import room/ }),
      ).toHaveCount(0);
      await card.getByRole("button", { name: /^Show .* details$/ }).click();
      await expect(
        card.getByRole("img", { name: /^Typical year of import room/ }),
      ).toBeVisible();
    }
  });
}
