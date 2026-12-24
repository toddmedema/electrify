import path from "path";
import { expect, test, type Locator } from "./fixtures";
import { openPane, openFleet } from "./layout";

const theme = "dark";

const REVIEW_VIEWPORTS = new Set([
  "mobile-360px",
  "mobile-390px",
  "tablet-768px",
  "desktop-chromium",
]);

const expectInsightSpacing = async (insights: Locator) => {
  await expect(insights.locator(".insightsTrack").first()).toBeVisible();
  const spacing = await insights.evaluate((element) => {
    const preset = element.querySelector(".insightsPreset")!;
    const presetRow = element.querySelector(".insightsHeader")!;
    const date = element.querySelector(".insightsViewportDate")!;
    const timeRow = element.querySelector(".insightsViewportToolbar")!;
    const rail = element.querySelector(".insightEventRail")!;
    const chip = rail.querySelector(".insightEventChip")!;
    const chartTitle = element.querySelector(".insightsTrackHeader h3")!;
    const panelTitle = element
      .closest(".gameToolPanel")!
      .querySelector(".gameToolHeader h2")!;
    const layers = element.querySelector(".insightsLayerControls")!;
    const layerLabel = document.createRange();
    layerLabel.selectNodeContents(layers.firstChild!);
    const panLaterIcon = element.querySelector(
      '.insightsViewportButtons [aria-label="Pan later"] path',
    )!;
    const paneLeft = element.getBoundingClientRect().left;
    const insets = (row: Element, content: Element) => {
      const rowBox = row.getBoundingClientRect();
      const contentBox = content.getBoundingClientRect();
      const style = getComputedStyle(row);
      return {
        top: contentBox.top - rowBox.top - parseFloat(style.borderTopWidth),
        bottom:
          rowBox.bottom -
          contentBox.bottom -
          parseFloat(style.borderBottomWidth),
      };
    };
    return {
      left: Object.fromEntries(
        Object.entries({ preset, date, chip, chartTitle, panelTitle }).map(
          ([name, node]) => [
            name,
            node.getBoundingClientRect().left - paneLeft,
          ],
        ),
      ),
      preset: insets(presetRow, preset),
      chip: insets(rail, chip),
      timeToEvents:
        rail.getBoundingClientRect().top -
        timeRow.getBoundingClientRect().bottom,
      chartHeadingClearance:
        chartTitle.getBoundingClientRect().top -
        rail.getBoundingClientRect().bottom,
      trailingControlAlignment: Math.abs(
        layerLabel.getBoundingClientRect().right -
          panLaterIcon.getBoundingClientRect().right,
      ),
    };
  });
  for (const [name, inset] of Object.entries(spacing.left)) {
    expect(inset, `${name} shares the 16px content guide`).toBeCloseTo(16, 0);
  }
  for (const [name, { top, bottom }] of Object.entries({
    preset: spacing.preset,
    chip: spacing.chip,
  })) {
    expect(top, `${name} has 8px above`).toBeCloseTo(8, 0);
    expect(bottom, `${name} has 8px below`).toBeCloseTo(8, 0);
  }
  expect(spacing.timeToEvents, "events follow the time controls").toBeCloseTo(
    0,
    0,
  );
  expect(
    spacing.chartHeadingClearance,
    "chart title clears the rail divider",
  ).toBeGreaterThanOrEqual(8);
  expect(
    spacing.trailingControlAlignment,
    "Pan later visually aligns with Charts",
  ).toBeLessThanOrEqual(4);
};

test.describe(() => {
  test(`insights controls share the chart surface in ${theme}`, async ({
    page,
  }) => {
    await page.addInitScript((mode) => {
      window.localStorage.clear();
      window.localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=103");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Start game" }).click();

    const insights = page.locator(".insights:visible");
    await openPane(
      insights,
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    const chart = insights.locator(".uplot").first();
    await expect(chart).toBeVisible();
    const visibleBackground = (element: Element) => {
      let painted: Element | null = element;
      while (
        painted &&
        /^rgba\(.*,\s*0\)$|^transparent$/.test(
          getComputedStyle(painted).backgroundColor,
        )
      ) {
        painted = painted.parentElement;
      }
      return getComputedStyle(painted ?? document.body).backgroundColor;
    };
    const chartSurface = await chart.evaluate(visibleBackground);

    for (const selector of [
      ".insightsHeader",
      ".insightsViewportToolbar",
      ".insightEventRail",
    ]) {
      const surface = await insights
        .locator(selector)
        .evaluate(visibleBackground);
      expect(surface, `${selector} stays flush with the charts`).toBe(
        chartSurface,
      );
    }

    await insights.getByRole("button", { name: /^Charts \(/ }).click();
    await expect(insights.locator(".insightsLayerPanel")).toBeVisible();
    await expect(insights.locator(".insightsLayerPanel")).toHaveCSS(
      "background-color",
      chartSurface,
    );
  });

  test(`fit full timeline restores the scenario horizon in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const insights = page.locator(".insights:visible");
    await openPane(
      insights,
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    await expect(insights.locator(".uplot").first()).toBeVisible();
    const dateRange = insights.getByLabel(/Displayed date range:/);
    const fit = insights.getByRole("button", { name: "Fit full timeline" });
    await expect(dateRange).toHaveAttribute(
      "aria-label",
      "Displayed date range: 2020–31",
    );
    await expect(fit).toBeDisabled();
    await insights.getByRole("button", { name: "Zoom in" }).click();
    await expect(fit).toBeEnabled();
    await fit.click();
    await expect(dateRange).toHaveAttribute(
      "aria-label",
      "Displayed date range: 2020–31",
    );
    await expect(fit).toBeDisabled();
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `fit-timeline-${info.project.name}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
  });

  test(`upcoming scenario events stay usable across insight viewports in ${theme}`, async ({
    page,
  }, testInfo) => {
    test.skip(
      !new Set(["desktop-chromium", "mobile-390px", "mobile-360px"]).has(
        testInfo.project.name,
      ),
    );
    await page.addInitScript((mode) => {
      window.localStorage.clear();
      window.localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=103");
    await page.getByRole("button", { name: "Start game" }).click();

    const insights = page.locator(".insights:visible");
    await openPane(
      insights,
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    await expect(insights).toBeVisible();

    const eventRail = insights.getByRole("region", {
      name: "Upcoming scenario events",
    });
    await expect(
      insights.getByRole("button", { name: "Fit full timeline" }),
    ).toBeDisabled();
    const events = eventRail.getByRole("button");
    const expectedEvents = [
      "Expected Jan 2010: Gas prices falling",
      "Decision · Jan 2013: Reserve winter gas?",
      "Expected Jan 2014: Winter freeze approaching",
      "Expected Apr 2014: Gas output recovering",
      "Expected Mar 2016: Gas boom ending",
    ];
    await expect(events).toHaveCount(expectedEvents.length);
    for (const [index, name] of expectedEvents.entries()) {
      await expect(events.nth(index)).toHaveAccessibleName(name);
    }
    await expect(eventRail).toContainText("Gas prices falling");
    const eventButton = eventRail.getByRole("button", {
      name: /Gas prices falling/,
    });
    await expect(eventButton).toBeVisible();
    await expect(eventButton.locator(".insightEventTitle")).toBeVisible();
    await expect(eventButton.locator(".insightEventDate")).toBeVisible();
    const [titleBox, dateBox] = await Promise.all([
      eventButton.locator(".insightEventTitle").boundingBox(),
      eventButton.locator(".insightEventDate").boundingBox(),
    ]);
    expect(titleBox).not.toBeNull();
    expect(dateBox).not.toBeNull();
    expect(titleBox!.y + titleBox!.height).toBeLessThanOrEqual(dateBox!.y);
    expect(
      await eventButton
        .locator(".insightEventTitle")
        .evaluate((element) =>
          Math.max(0, element.scrollWidth - element.clientWidth),
        ),
    ).toBeLessThanOrEqual(1);
    await expect(eventButton).toHaveAttribute("aria-expanded", "false");

    await expectInsightSpacing(insights);

    const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
    if (reviewDir) {
      await eventRail.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(
          reviewDir,
          `upcoming-events-${testInfo.project.name}-${theme}.png`,
        ),
        animations: "disabled",
        fullPage: true,
      });
      if (testInfo.project.name === "desktop-chromium") {
        await page
          .locator(".gameToolPanel")
          .filter({ has: insights })
          .screenshot({
            path: path.join(
              reviewDir,
              `insights-panel-${testInfo.project.name}-${theme}.png`,
            ),
            animations: "disabled",
          });
      }
    }

    await eventButton.click();
    await expect(eventButton).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("dialog")).toContainText(
      "A regional shale glut will lower local gas prices.",
    );
    await eventButton.click();
    await expect(eventButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await eventButton.click();

    const charts = insights.locator(".accessibleChart [role=img]");
    const fullMin = Number(
      await charts.first().getAttribute("data-viewport-min"),
    );
    const fullMax = Number(
      await charts.first().getAttribute("data-viewport-max"),
    );
    await page.getByRole("button", { name: "Zoom to event" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(async () => {
        const min = Number(
          await charts.first().getAttribute("data-viewport-min"),
        );
        const max = Number(
          await charts.first().getAttribute("data-viewport-max"),
        );
        return max - min;
      })
      .toBeLessThan(fullMax - fullMin);
    const zoomedMin = Number(
      await charts.first().getAttribute("data-viewport-min"),
    );
    const zoomedMax = Number(
      await charts.first().getAttribute("data-viewport-max"),
    );
    expect(zoomedMax - zoomedMin).toBeLessThan(fullMax - fullMin);
    const chartRanges = await charts.evaluateAll((elements) =>
      elements.map((element) => [
        element.getAttribute("data-viewport-min"),
        element.getAttribute("data-viewport-max"),
      ]),
    );
    expect(new Set(chartRanges.map((range) => range.join(":"))).size).toBe(1);

    const viewportToolbar = insights.getByRole("region", {
      name: "Chart time navigation",
    });
    await expect(viewportToolbar).toContainText(/20\d{2}/);
    await expect(
      viewportToolbar.getByRole("combobox", { name: "Time horizon" }),
    ).toHaveCount(0);
    const viewportControls = await viewportToolbar.getByRole("button").all();
    const viewportControlBoxes = await Promise.all(
      viewportControls.map((control) => control.boundingBox()),
    );
    expect(viewportControlBoxes.every(Boolean)).toBe(true);
    const viewportControlCenters = viewportControlBoxes.map(
      (box) => box!.y + box!.height / 2,
    );
    expect(
      Math.max(...viewportControlCenters) - Math.min(...viewportControlCenters),
    ).toBeLessThanOrEqual(1);
    const toolbarBox = await viewportToolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.height).toBeLessThanOrEqual(53);
    const toolbarOverflow = await viewportToolbar.evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    );
    expect(toolbarOverflow).toBeLessThanOrEqual(1);
    const icons = viewportToolbar
      .locator(".insightsViewportButtons")
      .getByRole("button");
    await expect(icons).toHaveCount(5);
    await expect(
      viewportToolbar.getByLabel(/Displayed date range/),
    ).toBeInViewport({ ratio: 1 });
    const viewportButtonBoxes = viewportControlBoxes;
    expect(
      viewportButtonBoxes.every((box) =>
        testInfo.project.name.startsWith("mobile-")
          ? box!.height >= 44
          : box!.height >= 40,
      ),
    ).toBe(true);
    if (testInfo.project.name.startsWith("mobile-")) {
      for (const icon of await icons.all())
        expect((await icon.boundingBox())!.width).toBeCloseTo(44, 0);
    }
    await expect(
      viewportToolbar.locator(".insightsViewportDate"),
    ).toBeVisible();

    const pageOverflow = await insights.evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    );
    expect(pageOverflow).toBeLessThanOrEqual(1);
    if (testInfo.project.name.startsWith("mobile-")) {
      const eventBox = await eventButton.boundingBox();
      expect(eventBox).not.toBeNull();
      expect(eventBox!.height).toBeGreaterThanOrEqual(44);
      await expect(eventRail.locator(".insightEventList")).toHaveCSS(
        "overflow-x",
        "auto",
      );
    }
  });
});

test("insights header controls stay aligned in one compact row", async ({
  page,
}, testInfo) => {
  test.skip(!REVIEW_VIEWPORTS.has(testInfo.project.name));
  await page.addInitScript(() => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "insightsPresetLibrary",
      JSON.stringify({
        defaults: {},
        custom: [
          {
            id: "responsive",
            name: "Very long preset name for narrow screens",
            layers: [
              "supplyDemand",
              "cash",
              "profit",
              "customers",
              "emissions",
            ],
          },
        ],
      }),
    );
    window.localStorage.setItem("insightsActivePreset", "saved:responsive");
    window.localStorage.setItem(
      "insightsLayers",
      JSON.stringify([
        "supplyDemand",
        "cash",
        "profit",
        "customers",
        "emissions",
      ]),
    );
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();

  const insights = page.locator(".insights");
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  await expect(insights).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const expectChartHeaderSpacing = async () => {
    // Tracks render once the opening forecast has been calculated.
    await expect(insights.locator(".insightsTrack").first()).toBeVisible();
    const insets = await insights
      .locator(".insightsTrack")
      .evaluateAll((tracks) =>
        tracks.map((track) => {
          const header = track.querySelector(".insightsTrackHeader")!;
          const headerBox = header.getBoundingClientRect();
          const titleBox = header
            .querySelector(".MuiTypography-h6")!
            .getBoundingClientRect();
          const actions = header.querySelector(".insightsTrackActions");
          const contentBoxes = [
            titleBox,
            ...(actions ? [actions.getBoundingClientRect()] : []),
          ];
          return {
            layer: track.getAttribute("data-layer"),
            top:
              Math.min(...contentBoxes.map((box) => box.top)) - headerBox.top,
            bottom:
              headerBox.bottom -
              Math.max(...contentBoxes.map((box) => box.bottom)),
          };
        }),
      );
    expect(insets.length).toBeGreaterThan(1);
    insets.forEach(({ layer, top, bottom }) => {
      expect(top, `${layer} header top inset`).toBeGreaterThanOrEqual(8);
      expect(bottom, `${layer} header bottom inset`).toBeGreaterThanOrEqual(8);
    });
  };
  await expectChartHeaderSpacing();

  const [supplyPlot, cashPlot] = await Promise.all([
    insights
      .locator('.insightsTrack[data-layer="supplyDemand"] .u-over')
      .boundingBox(),
    insights.locator('.insightsTrack[data-layer="cash"] .u-over').boundingBox(),
  ]);
  expect(supplyPlot).not.toBeNull();
  expect(cashPlot).not.toBeNull();
  expect(supplyPlot!.x + supplyPlot!.width).toBeCloseTo(
    cashPlot!.x + cashPlot!.width,
    0,
  );

  const controls = [
    page.locator(".insightsPreset"),
    page.getByRole("button", { name: "Preset actions" }),
    page.getByRole("button", { name: /^Charts \(/ }),
  ];
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toHaveCount(0);
  const compact = await insights.evaluate((element) =>
    element.classList.contains("insightsCompact"),
  );
  const boxes = await Promise.all(
    controls.map((control) => control.boundingBox()),
  );
  expect(boxes.every(Boolean)).toBe(true);
  const minimumControlHeight = testInfo.project.use.hasTouch ? 44 : 40;
  expect(boxes.every((box) => box!.height >= minimumControlHeight)).toBe(true);
  expect(new Set(boxes.map((box) => box!.y)).size).toBe(1);

  const headerOverflow = await page
    .locator(".insightsHeader")
    .evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    );
  expect(headerOverflow).toBeLessThanOrEqual(1);

  if (!compact) {
    const [group, layerButton] = await Promise.all([
      page.locator(".insightsPresetControls").boundingBox(),
      page.locator("#insightsLayersButton").boundingBox(),
    ]);
    expect(layerButton!.x - group!.x - group!.width).toBeCloseTo(8, 0);
    await expect(page.locator(".insightsHeaderControls")).toHaveCSS(
      "justify-content",
      "flex-end",
    );
  }

  if (compact) {
    const header = await page.locator(".insightsHeader").boundingBox();
    expect(header).not.toBeNull();
    // The controls keep an 8px inset above and below, plus the row's divider.
    expect(header!.height).toBeGreaterThanOrEqual(minimumControlHeight + 16);
    expect(header!.height).toBeLessThanOrEqual(minimumControlHeight + 18);

    // Rate and program levers live in the Programs tool, not under the Insights header.
    if (testInfo.project.name === "mobile-360px") {
      const trackHeader = page.locator(
        '.insightsTrack[data-layer="supplyDemand"] .insightsTrackHeader',
      );
      const trackHeaderBox = await trackHeader.boundingBox();
      expect(trackHeaderBox).not.toBeNull();
      await expect(trackHeader.locator(".insightsTrackActions")).toHaveCount(0);
      // One row: the title and its expand and help controls at their touch height, with the
      // header's 8px inset above and below. A second row would make it about 104.
      expect(trackHeaderBox!.height).toBeLessThanOrEqual(
        minimumControlHeight + 16,
      );
    }
  }

  const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
  if (reviewDir) {
    const notification = page.getByRole("button", {
      name: "Dismiss notification",
    });
    if (await notification.count()) {
      await notification.click({ timeout: 2_000 }).catch(() => undefined);
    }
    await page
      .getByText(/^Walkthrough closed/)
      .waitFor({ state: "hidden", timeout: 10_000 })
      .catch(() => undefined);
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(
        reviewDir,
        `compact-rate-controls-${testInfo.project.name}.png`,
      ),
      fullPage: true,
    });
  }

  const presetName = page.locator(".insightsPresetName");
  await expect(presetName).toHaveCSS("text-overflow", "ellipsis");
  if (testInfo.project.name === "mobile-360px") {
    await expect(page.getByRole("button", { name: "Save" })).not.toBeVisible();
    const dateRange = page.getByLabel(/Displayed date range:/);
    await expect(dateRange).toHaveAttribute(
      "aria-label",
      "Displayed date range: 2020–31",
    );
    await expect(dateRange).toHaveCSS("font-size", "14px");
    await expect(
      page.getByRole("button", { name: "Fit full timeline" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Fit full timeline" }).click();
    await expect(dateRange).toHaveAttribute(
      "aria-label",
      "Displayed date range: 2020–31",
    );
    expect(
      await dateRange.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await expect(
      page.getByRole("combobox", { name: "Time horizon" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Preset actions" }).click();
    await expect(
      page.getByRole("menuitem", { name: "Save changes" }),
    ).toBeVisible();
    expect(
      await presetName.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
  }

  await page.getByRole("button", { name: /^Charts \(/ }).click();
  await expect(
    insights.getByRole("button", { name: "Move Cash up", exact: true }),
  ).toBeVisible();
  await expectChartHeaderSpacing();
});

test("the compact dock's Build action stays touch-sized and clear of the chart", async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("mobile-"));
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();

  const facilities = page.locator(".facilities");
  await openFleet(page);
  const chart = facilities.locator("#chartSupplyDemand");
  await expect(chart).toBeVisible();
  const chartBox = (await chart.boundingBox())!;
  const buildBox = (await page.locator("#buildNav").boundingBox())!;
  expect(buildBox.height).toBeGreaterThanOrEqual(44);
  expect(buildBox.y).toBeGreaterThanOrEqual(chartBox.y + chartBox.height - 0.5);
});

test("expanded finance and economic rates remain readable", async ({
  page,
}, testInfo) => {
  test.skip(
    !["desktop-chromium", "mobile-390px", "mobile-360px"].includes(
      testInfo.project.name,
    ),
  );
  await page.emulateMedia({
    colorScheme: testInfo.project.name.startsWith("mobile") ? "dark" : "light",
  });
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem(
      "insightsLayers",
      JSON.stringify(["financeDetails", "inflationInterest"]),
    );
  });
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game" }).click();
  const insights = page.locator(".insights:visible");
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  const comparison = insights.getByRole("table", {
    name: "Yearly profit comparison",
  });
  await comparison
    .getByRole("button", { name: "Expenses", exact: true })
    .click();
  await expect(
    comparison.getByRole("rowheader", {
      name: "Operations & maintenance",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    comparison.getByRole("rowheader", { name: "Fuel", exact: true }),
  ).toHaveCSS("font-weight", "400");
  await expect(
    comparison.getByRole("rowheader", { name: "Net profit", exact: true }),
  ).toHaveCSS("font-weight", "700");
  const rowHeights = await comparison
    .locator("tbody tr")
    .evaluateAll((rows) =>
      rows.map((row) => row.getBoundingClientRect().height),
    );
  expect(rowHeights).toEqual(rowHeights.map(() => rowHeights[0]));

  await expect(
    insights.locator("#chartInsightsInflationInterestPlotinflationRate"),
  ).toHaveCount(1);
  await expect(
    insights.locator("#chartInsightsInflationInterestPlotinterestRate"),
  ).toHaveCount(1);
  expect(
    await insights.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  const reviewDir = process.env.REVIEW_SCREENSHOT_DIR;
  if (reviewDir) {
    await insights
      .getByText("Finance details", { exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(reviewDir, `finance-${testInfo.project.name}.png`),
    });
    if (testInfo.project.name === "desktop-chromium") {
      await insights
        .getByText("Inflation & Interest", { exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(reviewDir, "economic-rates-desktop.png"),
      });
    }
  }
  await insights.getByRole("button", { name: /Charts/ }).click();
  await expect(
    insights.getByRole("checkbox", {
      name: "Inflation & Interest",
      exact: true,
    }),
  ).toBeChecked();
});

test("chart headings fit beside Expand at maximum interface scale @phone @minimum-phone", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("interfaceScale", "2"));
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const insights = page.getByRole("region", { name: "Insights", exact: true });
  await openPane(
    insights,
    page.getByRole("button", { name: "Insights", exact: true }),
  );
  const titles = insights.locator(".insightsTrackHeader h3");
  await expect(titles.filter({ hasText: "Emissions" })).toBeVisible();
  expect(
    await titles.evaluateAll((nodes) =>
      nodes
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.textContent),
    ),
  ).toEqual([]);
});
