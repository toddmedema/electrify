import { expect, Locator, Page, test } from "./fixtures";
import { openCustomSetup } from "./layout";

async function activateFocusedNeighbor(
  page: Page,
  search: Locator,
  previousLabel: string,
  previousSelection: string,
  key: " " | "Enter",
) {
  const focusedMarker = page.locator(":focus");
  await expect(focusedMarker).not.toHaveAttribute("aria-label", previousLabel);
  const focusedCluster = await focusedMarker.evaluate((element) =>
    element.classList.contains("cluster"),
  );
  await focusedMarker.press(key);
  if (focusedCluster) {
    await expect(page.getByRole("button", { name: "Zoom out" })).toBeEnabled();
    await expect(page.locator('.worldMapMarker[tabindex="0"]')).toBeFocused();
    await expect(search).toHaveValue(previousSelection);
  } else {
    await expect(focusedMarker).toHaveAttribute("aria-pressed", "true");
    await expect(search).not.toHaveValue(previousSelection);
  }
}

async function mapBackgroundPoint(map: Locator) {
  await map.scrollIntoViewIfNeeded();
  const point = await map.evaluate((element) => {
    const box = element.getBoundingClientRect();
    // Touch adjustment snaps a finger onto a nearby tappable marker, so take the background
    // point with the most room around it, not merely one that is off every marker.
    const avoid = Array.from(
      element.querySelectorAll(".worldMapControls, .worldMapMarker"),
    ).map((candidate) => candidate.getBoundingClientRect());
    let best: { x: number; y: number; room: number } | null = null;
    for (let row = 1; row < 12; row++) {
      for (let column = 1; column < 12; column++) {
        const x = Math.round(box.x + (box.width * column) / 12);
        const y = Math.round(box.y + (box.height * row) / 12);
        const target = document.elementFromPoint(x, y);
        if (!target || !element.contains(target)) continue;
        const room = Math.min(
          Infinity,
          ...avoid.map((rect) =>
            Math.hypot(
              Math.max(rect.left - x, 0, x - rect.right),
              Math.max(rect.top - y, 0, y - rect.bottom),
            ),
          ),
        );
        if (room > 0 && (!best || room > best.room)) best = { x, y, room };
      }
    }
    return best && { x: best.x, y: best.y };
  });
  expect(
    point,
    "map must expose a background target for dragging",
  ).not.toBeNull();
  return point!;
}

test("world map location picker works with pointer, touch, search, and keyboard", async ({
  page,
}, testInfo) => {
  await openCustomSetup(page);

  const search = page.getByRole("combobox", { name: "Search playable cities" });
  const map = page.getByRole("group", { name: "Playable locations map" });
  const selectedSanFrancisco = page.getByRole("button", {
    name: "Select San Francisco, CA, United States",
  });
  await expect(search).toHaveValue("San Francisco, CA");
  await expect(map).toBeVisible();
  await expect(selectedSanFrancisco).toHaveAttribute("aria-pressed", "true");

  const pointerTarget = map
    .locator(".worldMapMarker:not(.cluster)[aria-pressed='false']")
    .first();

  // At the narrowest widths a 44px touch target can't fit every city at world zoom, so all
  // unselected cities are clustered and a player taps a cluster to zoom in before picking. Do
  // the same when no marker is tappable yet. Markers are computed in the same render as the map
  // transform, so once the transform changes the markers shown are those of the new zoom level.
  const land = map.locator(".worldMapLand > g");
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  while ((await pointerTarget.count()) === 0) {
    expect(
      await zoomIn.isEnabled(),
      "a standalone city marker appears before the map reaches its closest zoom",
    ).toBe(true);
    const transform = await land.getAttribute("transform");
    await map.locator(".worldMapMarker.cluster").first().click();
    await expect(land).not.toHaveAttribute("transform", transform!);
  }

  const pointerTargetLabel = await pointerTarget.getAttribute("aria-label");
  expect(pointerTargetLabel).not.toBeNull();
  await pointerTarget.click();
  await expect(
    page.getByRole("button", { name: pointerTargetLabel! }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(search).not.toHaveValue("San Francisco, CA");
  await search.fill("San Francisco");
  await page.getByRole("option", { name: "San Francisco, CA" }).click();
  await expect(search).toHaveValue("San Francisco, CA");
  await expect(search).not.toBeFocused();

  const tabbableMapControls = await map
    .locator(".worldMapMarker")
    .evaluateAll(
      (controls) => controls.filter((control) => control.tabIndex === 0).length,
    );
  expect(tabbableMapControls).toBe(1);

  const startingSelection = await search.inputValue();
  await map.locator(".worldMapMarker.cluster").first().click();
  await expect(search).toHaveValue(startingSelection);
  await expect(page.getByRole("button", { name: "Zoom out" })).toBeEnabled();
  await page.getByRole("button", { name: "Show world" }).click();

  await selectedSanFrancisco.focus();
  await selectedSanFrancisco.press("ArrowLeft");
  await activateFocusedNeighbor(
    page,
    search,
    "Select San Francisco, CA, United States",
    startingSelection,
    "Enter",
  );
  await expect(page.locator(".locationPickerCount")).toHaveText(
    /\d+ available cities/,
  );
  if (testInfo.project.use.hasTouch) await search.tap();
  else await search.click();
  await expect(search).toBeFocused();
  await search.fill("Paris");
  await expect(search).toHaveValue("Paris");
  await page.getByRole("option", { name: "Paris, France" }).click();
  await expect(search).toHaveValue("Paris, France");
  await expect(
    page.getByRole("button", { name: "Select Paris, France" }),
  ).toHaveAttribute("aria-pressed", "true");

  const overflow = await page
    .locator(".base_main:not([inert]) > .screenPage > .scrollable")
    .evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    );
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(map).toHaveCSS("touch-action", "none");

  const mapBox = await map.boundingBox();
  const searchBox = await search.boundingBox();
  expect(mapBox).not.toBeNull();
  expect(searchBox).not.toBeNull();
  if (testInfo.project.name.startsWith("mobile")) {
    expect(searchBox!.y).toBeLessThan(mapBox!.y);
  }
  if (
    testInfo.project.name.startsWith("mobile") ||
    testInfo.project.name.startsWith("tablet")
  ) {
    const target = await map.locator(".worldMapMarker").first().boundingBox();
    expect(target).not.toBeNull();
    expect(target!.width).toBeGreaterThanOrEqual(44);
    expect(target!.height).toBeGreaterThanOrEqual(44);
  } else if (testInfo.project.name.startsWith("desktop")) {
    expect(Math.abs(searchBox!.y - mapBox!.y)).toBeLessThan(12);
    expect(searchBox!.x).toBeGreaterThan(mapBox!.x);
  }
});

test("a city marker still selects after the map has zoomed", async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"));
  await openCustomSetup(page);

  const search = page.getByRole("combobox", { name: "Search playable cities" });
  await expect(page.locator(".locationPickerCount")).toHaveText(
    /\d{3} available cities/,
  );
  const map = page.getByRole("group", { name: "Playable locations map" });
  const startingSelection = await search.inputValue();
  await map.locator(".worldMapMarker.cluster").first().click();
  await expect(page.getByRole("button", { name: "Zoom out" })).toBeEnabled();
  const zoomedMarker = map
    .locator(".worldMapMarker.marker:not(.selected)")
    .first();
  const zoomedMarkerLabel = await zoomedMarker.getAttribute("aria-label");
  expect(zoomedMarkerLabel).not.toBeNull();
  await zoomedMarker.click();

  await expect(
    page.getByRole("button", { name: zoomedMarkerLabel! }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(search).not.toHaveValue(startingSelection);
});

test("custom setup uses side-by-side settings and facilities only in two-pane layouts", async ({
  page,
}, testInfo) => {
  await openCustomSetup(page);
  await page
    .getByRole("checkbox", { name: "Custom starting facilities" })
    .check();
  // Measure the settled setup, not its translated position during the outgoing card transition.
  await expect(
    page.getByRole("region", { name: "Available games" }),
  ).toHaveCount(0);

  const settings = page.getByRole("region", { name: "Game setup" });
  const facilities = page.getByRole("region", { name: "Facilities" });
  const outlook = page.getByRole("region", { name: "Year 1 outlook" });

  // The Year 1 outlook settles in a worker after mount; while it is still calculating, its
  // height changes and shifts the rows below. Measure only once both are still.
  // The forecast gets the same allowance as the outlook recalculation test below.
  await expect(outlook).not.toHaveAttribute("aria-busy", "true", {
    timeout: 20000,
  });

  const row = facilities.locator(".build-list-item").first();
  const contentBox = await row.locator(".MuiCardHeader-content").boundingBox();
  const removeBox = await row
    .getByRole("button", { name: /^Remove / })
    .boundingBox();
  expect(contentBox).not.toBeNull();
  expect(removeBox).not.toBeNull();
  expect(removeBox!.x).toBeGreaterThanOrEqual(
    contentBox!.x + contentBox!.width,
  );
  expect(
    Math.abs(
      removeBox!.y +
        removeBox!.height / 2 -
        (contentBox!.y + contentBox!.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  expect(removeBox!.height).toBeGreaterThanOrEqual(44);
  const settingsBox = await settings.boundingBox();
  const facilitiesBox = await facilities.boundingBox();
  const outlookBox = await outlook.boundingBox();
  expect(settingsBox).not.toBeNull();
  expect(facilitiesBox).not.toBeNull();
  expect(outlookBox).not.toBeNull();
  expect(outlookBox!.x).toBeGreaterThanOrEqual(facilitiesBox!.x);
  expect(outlookBox!.x + outlookBox!.width).toBeLessThanOrEqual(
    facilitiesBox!.x + facilitiesBox!.width,
  );

  // Unfolded foldables get the two-pane layout too (see $pane_media in app.scss).
  if (
    testInfo.project.name.startsWith("desktop") ||
    testInfo.project.name === "foldable-unfolded"
  ) {
    expect(Math.abs(settingsBox!.y - facilitiesBox!.y)).toBeLessThanOrEqual(1);
    expect(settingsBox!.x + settingsBox!.width).toBeLessThan(facilitiesBox!.x);
  } else {
    expect(facilitiesBox!.y).toBeGreaterThanOrEqual(
      settingsBox!.y + settingsBox!.height,
    );
  }

  const overflow = await page
    .locator(".scrollable")
    .evaluate((element) =>
      Math.max(0, element.scrollWidth - element.clientWidth),
    );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("Year 1 outlook recalculates from the selected facilities", async ({
  page,
}) => {
  await openCustomSetup(page);
  await page
    .getByRole("checkbox", { name: "Custom starting facilities" })
    .check();

  const outlook = page.getByRole("region", { name: "Year 1 outlook" });
  await expect(outlook).toContainText(/Demand covered|Deficit forecast/, {
    timeout: 20000,
  });

  await expect(outlook).toContainText("Demand covered");
  const startingPlants = page
    .getByRole("region", { name: "Facilities", exact: true })
    .locator(".startingFacility:not([inert])")
    .getByRole("button", { name: /^Remove / });
  const startingCount = await startingPlants.count();
  expect(startingCount).toBeGreaterThan(1);
  for (let count = startingCount; count > 0; count--) {
    await startingPlants.first().click();
    await expect(startingPlants).toHaveCount(count - 1);
  }
  await expect(outlook).toContainText("Calculating Year 1 outlook…");
  await expect(outlook).toContainText("0%", { timeout: 20000 });
  await expect(outlook).toContainText("Deficit forecast");

  await page.getByRole("combobox", { name: "Facility type" }).click();
  await page.getByRole("option", { name: "Natural Gas Peaker" }).click();
  await page.getByRole("combobox", { name: "Facility size" }).click();
  await page.getByRole("option", { name: "2GW" }).click();
  await page.getByRole("button", { name: "Add facility" }).click();
  await expect(outlook).toContainText("Calculating Year 1 outlook…");
  await expect(outlook).toContainText("Demand covered", { timeout: 20000 });
  await expect
    .poll(async () =>
      Number(
        (
          await outlook
            .locator(".customSetupOutlookMetrics strong")
            .first()
            .innerText()
        ).replace("%", ""),
      ),
    )
    .toBeGreaterThan(300);
  const icon = page
    .getByRole("region", { name: "Facilities", exact: true })
    .locator(".MuiCardHeader-avatar img");
  await expect(icon).toHaveAttribute("src", "/images/natural gas peaker.svg");
  await expect
    .poll(() => icon.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(outlook).toContainText("No forecast shortfall");
});

test("keyboard navigation retains one map stop and honors activation and zoom bounds", async ({
  page,
}) => {
  await openCustomSetup(page);

  const search = page.getByRole("combobox", { name: "Search playable cities" });
  const map = page.getByRole("group", { name: "Playable locations map" });
  const sanFrancisco = page.getByRole("button", {
    name: "Select San Francisco, CA, United States",
  });
  await expect(page.locator(".locationPickerCount")).toHaveText(
    /\d{3} available cities/,
  );
  await sanFrancisco.focus();
  await sanFrancisco.press("ArrowLeft");
  await activateFocusedNeighbor(
    page,
    search,
    "Select San Francisco, CA, United States",
    "San Francisco, CA",
    " ",
  );

  await search.fill("San Francisco");
  await page.getByRole("option", { name: "San Francisco, CA" }).click();
  await page.getByRole("button", { name: "Show world" }).click();
  await sanFrancisco.focus();
  await sanFrancisco.press("ArrowLeft");
  await activateFocusedNeighbor(
    page,
    search,
    "Select San Francisco, CA, United States",
    "San Francisco, CA",
    "Enter",
  );

  await page.getByRole("button", { name: "Show world" }).click();
  const cluster = map.locator(".worldMapMarker.cluster").first();
  await cluster.focus();
  await cluster.press("Enter");
  await expect(page.getByRole("button", { name: "Zoom out" })).toBeEnabled();
  await expect(page.locator(":focus")).toHaveClass(/worldMapMarker/);

  await page.locator(":focus").press("Home");
  await expect(page.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  await expect(page.locator(":focus")).toHaveClass(/worldMapMarker/);
  await expect(map.locator(".worldMapMarker[tabindex='0']")).toHaveCount(1);

  await page.locator(":focus").press("Tab");
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeFocused();

  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  const zoomOut = page.getByRole("button", { name: "Zoom out" });
  await zoomIn.click();
  await zoomIn.click();
  await zoomIn.click();
  await expect(zoomIn).toBeEnabled();
  await zoomIn.click();
  await expect(map.locator(".worldMapLand > g")).toHaveAttribute(
    "transform",
    /scale\(16\)/,
  );
  await expect(zoomIn).toBeDisabled();
  await zoomOut.click();
  await zoomOut.click();
  await zoomOut.click();
  await zoomOut.click();
  await expect(zoomOut).toBeDisabled();
});

test("pointer, touch, pinch, and wheel interactions stay within the map", async ({
  page,
}, testInfo) => {
  await openCustomSetup(page);

  const map = page.getByRole("group", { name: "Playable locations map" });
  const search = page.getByRole("combobox", { name: "Search playable cities" });
  const startingSelection = await search.inputValue();
  const cluster = map.locator(".worldMapMarker.cluster").first();
  await cluster.click();
  await expect(map).toHaveClass(/zoomed/);
  await expect(map).toHaveCSS("touch-action", "none");
  const land = map.locator(".worldMapLand > g");
  const startingTransform = await land.getAttribute("transform");
  const mapBox = await map.boundingBox();
  expect(mapBox).not.toBeNull();
  // Cluster positions vary by viewport and loaded catalogue. Starting over a marker
  // selects it instead of panning, so hit-test an actual background point.

  if (testInfo.project.name.startsWith("desktop")) {
    const panStart = await mapBackgroundPoint(map);
    await page.mouse.move(panStart.x, panStart.y);
    await page.mouse.down();
    await page.mouse.move(panStart.x - 80, panStart.y - 30);
    await page.mouse.up();
    await expect
      .poll(() => land.getAttribute("transform"))
      .not.toBe(startingTransform);
    await expect(search).toHaveValue(startingSelection);
    const scroller = page.locator(".scrollable");
    const before = await scroller.evaluate((element) => element.scrollTop);

    await page.getByRole("button", { name: "Show world" }).click();
    const worldTransform = await land.getAttribute("transform");
    await page.mouse.move(
      mapBox!.x + mapBox!.width / 2,
      mapBox!.y + mapBox!.height / 2,
    );
    await page.mouse.wheel(0, -100);
    await expect
      .poll(() => land.getAttribute("transform"))
      .not.toBe(worldTransform);
    await expect(page.getByRole("button", { name: "Zoom out" })).toBeEnabled();
    await expect
      .poll(() => scroller.evaluate((element) => element.scrollTop))
      .toBe(before);
    return;
  }

  await map.scrollIntoViewIfNeeded();
  const touchMapBox = await map.boundingBox();
  expect(touchMapBox).not.toBeNull();
  const panStart = await mapBackgroundPoint(map);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [panStart],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: panStart.x - 20, y: panStart.y - 20 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect
    .poll(() => land.getAttribute("transform"))
    .not.toBe(startingTransform);
  await expect(search).toHaveValue(startingSelection);

  await page.getByRole("button", { name: "Show world" }).click();
  const beforePinch = await land.getAttribute("transform");
  const pinchY = Math.round(touchMapBox!.y + touchMapBox!.height - 20);
  const pinchLeftX = Math.round(touchMapBox!.x + 25);
  const pinchRightX = Math.round(touchMapBox!.x + 75);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: pinchLeftX, y: pinchY },
      { x: pinchRightX, y: pinchY },
    ],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: pinchLeftX - 20, y: pinchY },
      { x: pinchRightX + 20, y: pinchY },
    ],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect.poll(() => land.getAttribute("transform")).not.toBe(beforePinch);

  await page.getByRole("button", { name: "Show world" }).click();
  await expect(map).toHaveCSS("touch-action", "none");
  await map.scrollIntoViewIfNeeded();
  const worldMapBox = await map.boundingBox();
  expect(worldMapBox).not.toBeNull();
  const scroller = page.locator(".scrollable");
  const before = await scroller.evaluate((element) => element.scrollTop);
  const x = Math.round(worldMapBox!.x + worldMapBox!.width / 2);
  const startY = Math.round(worldMapBox!.y + worldMapBox!.height - 20);
  const endY = Math.round(worldMapBox!.y + 20);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y: startY }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x, y: endY }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollTop))
    .toBe(before);
});

test("moving to another place sizes a starting fleet that is viable there", async ({
  page,
}) => {
  await openCustomSetup(page);
  await page
    .getByRole("checkbox", { name: "Custom starting facilities" })
    .check();

  const play = page
    .locator("#topbar")
    .getByRole("button", { name: "Start", exact: true });
  // San Francisco's blend includes the geothermal plant its region has.
  await expect(play).toBeEnabled({ timeout: 30000 });
  const geothermal = page.getByRole("button", { name: "Remove Geothermal" });
  await expect(geothermal).toHaveCount(1);

  // Paris has no geothermal resource: its fleet is made again from its own grid rather than
  // carrying plants it cannot build, and Play waits for that fleet.
  const search = page.getByRole("combobox", { name: "Search playable cities" });
  await search.fill("Paris");
  await page.getByRole("option", { name: "Paris, France" }).click();
  await expect(play).toBeDisabled();

  await expect(play).toBeEnabled({ timeout: 30000 });
  await expect(geothermal).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Remove / }).first(),
  ).toBeVisible();
});

test("location constraints keep Play valid only where the starting fleet is viable", async ({
  page,
}) => {
  await openCustomSetup(page);
  await page
    .getByRole("checkbox", { name: "Custom starting facilities" })
    .check();

  const play = page
    .locator("#topbar")
    .getByRole("button", { name: "Start", exact: true });
  await expect(play).toBeEnabled({ timeout: 30000 });
  await page.getByRole("combobox", { name: "Facility type" }).click();
  await page.getByRole("option", { name: "Geothermal" }).click();
  await page.getByRole("button", { name: "Add facility" }).click();
  await expect(play).toBeEnabled();

  const search = page.getByRole("combobox", { name: "Search playable cities" });
  await search.fill("Paris");
  await page.getByRole("option", { name: "Paris, France" }).click();
  await expect(play).toBeDisabled();

  await search.fill("San Francisco");
  await page.getByRole("option", { name: "San Francisco, CA" }).click();
  await expect(play).toBeEnabled();

  await search.fill("Paris");
  await page.getByRole("option", { name: "Paris, France" }).click();
  await expect(play).toBeDisabled();
  await page.getByRole("button", { name: "Use regional fleet" }).click();
  await expect(play).toBeEnabled({ timeout: 30000 });
  await expect(
    page.getByRole("button", { name: "Remove Nuclear" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove Geothermal" }),
  ).toHaveCount(0);
});

test("dark theme and reduced motion keep the map legible and still", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await openCustomSetup(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const map = page.getByRole("group", { name: "Playable locations map" });
  const marker = map.locator(".worldMapMarker").first();
  await expect(map).toBeVisible();
  await expect(marker).toBeVisible();
  await expect(marker).toHaveCSS("transition-duration", "0s");
  const colors = await map.evaluate((element) => {
    const land = element.querySelector<SVGPathElement>(
      ".worldMapContinents path",
    );
    const mapStyle = getComputedStyle(element);
    const landStyle = land && getComputedStyle(land);
    return {
      background: mapStyle.backgroundColor,
      land: landStyle?.fill || "",
      border: mapStyle.borderColor,
    };
  });
  expect(colors.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(colors.land).not.toBe(colors.background);
  expect(colors.border).not.toBe(colors.background);
});
