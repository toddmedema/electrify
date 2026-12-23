import { expectFleetRowColumns } from "./fleet-row-columns";
import { expect, test, type Page } from "./fixtures";
import { openFleet } from "./layout";

for (const theme of ["dark"] as const) {
  test(`compact facility grips and icons share a drag target in ${theme}`, async ({
    page,
  }, testInfo) => {
    // Keep the target in the middle of the desktop scroller's usable area.
    if (!testInfo.project.use.hasTouch) {
      await page.setViewportSize({ width: 1280, height: 1000 });
    }
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const pane = page.locator(".facilities:visible");
    await openFleet(page);
    await page
      .getByRole("group", { name: "game speed" })
      .getByRole("button", { name: "pause", exact: true })
      .click();
    await expect(page.getByText("Loading", { exact: true })).toBeHidden();

    const rows = pane.locator(".facilityRow");
    const row = rows.first();
    const originalId = await row.getAttribute("data-rfd-draggable-id");
    const handle = row.locator(".facilityDragHandle");
    const icon = handle.locator(".MuiAvatar-root");
    await handle.scrollIntoViewIfNeeded();
    const layout = await handle.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const grip = element
        .querySelector(":scope > svg")!
        .getBoundingClientRect();
      const icon = element
        .querySelector(".MuiAvatar-root")!
        .getBoundingClientRect();
      return {
        width: bounds.width,
        height: bounds.height,
        leadingSpace: grip.left - bounds.left,
        iconGap: icon.left - grip.right,
      };
    });
    expect(layout.width).toBeGreaterThanOrEqual(44);
    expect(layout.width).toBeLessThanOrEqual(72);
    expect(layout.height).toBeGreaterThanOrEqual(44);
    expect(layout.leadingSpace).toBeLessThanOrEqual(4);
    expect(layout.iconGap).toBeLessThanOrEqual(4);

    // A tap on the icon belongs to reordering; the name still opens details.
    await icon.click();
    await expect(row.locator(".facilityDisclosure")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await row.locator(".facilityName").click();
    await expect(row.locator(".facilityDetails")).toBeVisible();

    const start = (await icon.boundingBox())!;
    const x = start.x + start.width / 2;
    const fromY = start.y + start.height / 2;
    // Drag-and-drop fixes the source height when it measures the list. Hiding the
    // details after that measurement would leave a full-height row under the pointer.
    const dropY = async () => {
      await expect(row).toHaveClass(/dragging/);
      await expect(row.locator(".facilityDisclosure")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      const compact = (await rows.nth(1).boundingBox())!;
      expect((await row.boundingBox())!.height).toBeCloseTo(compact.height, 0);
      return compact.y + compact.height / 2 + 6;
    };
    if (testInfo.project.use.hasTouch) {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y: fromY }],
      });
      const toY = await dropY();
      for (let step = 1; step <= 10; step++) {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x, y: fromY + ((toY - fromY) * step) / 10 }],
        });
      }
      await session.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await session.detach();
    } else {
      await page.mouse.move(x, fromY);
      await page.mouse.down();
      await page.mouse.move(x, fromY + 8, { steps: 2 });
      const toY = await dropY();
      await page.mouse.move(x, toY, { steps: 10 });
      await page.mouse.up();
    }
    await expect(rows.nth(1)).toHaveAttribute(
      "data-rfd-draggable-id",
      originalId!,
    );
    await expect(rows.nth(1).locator(".facilityDisclosure")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      await pane.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    // Restore the order with the keyboard, also checking the shared target retains focus.
    await rows.nth(1).locator(".facilityDragHandle").focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Space");
    await expect(rows.first()).toHaveAttribute(
      "data-rfd-draggable-id",
      originalId!,
    );
    await expect(rows.first().locator(".facilityDragHandle")).toBeFocused();
    await expect(rows.first().locator(".facilityDragHandle")).toHaveCSS(
      "outline-offset",
      "-2px",
    );

    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await rows.first().locator(".facilityDragHandle").blur();
      await pane.locator(".facilitiesBody").evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: `${process.env.REVIEW_SCREENSHOT_DIR}/facility-drag-${testInfo.project.name}-${theme}.png`,
        animations: "disabled",
      });
    }
  });
}

async function openPausedValleyFleet(page: Page) {
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const fleet = await openFleet(page);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  // Exercise drag geometry without the browser compensating for shifted rows.
  await page.addStyleTag({
    content: ".facilitiesBody { overflow-anchor: none; }",
  });
  return fleet;
}

for (const scale of ["1", "1.5"]) {
  test(`agreement icons and labels align with plants at scale ${scale}`, async ({
    page,
  }) => {
    await page.addInitScript(
      (size) => localStorage.setItem("interfaceScale", size),
      scale,
    );
    const fleet = await openPausedValleyFleet(page);
    await expectFleetRowColumns(
      fleet,
      fleet.locator(".fleetAgreementRow").first(),
    );
  });
}

for (const section of ["facility", "Agreements"] as const) {
  test(`a ${section} row below expanded details stays aligned with its grab point`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fleet = await openPausedValleyFleet(page);

    const facilities = fleet.locator(".facilityRow");
    const isTrade = section === "Agreements";
    const expanded = isTrade ? facilities.last() : facilities.first();
    await expanded.locator(".facilityDisclosure").click();
    await expect(expanded.locator(".facilityDetails")).toBeVisible();
    const row = isTrade
      ? fleet.locator(".fleetAgreementRow").first()
      : facilities.nth(1);
    const handle = row.locator(
      isTrade ? ".fleetAgreementDragHandle" : ".facilityDragHandle",
    );
    await handle.evaluate((element) =>
      element.scrollIntoView({ block: "nearest", behavior: "instant" }),
    );
    const before = (await handle.boundingBox())!;
    const x = before.x + before.width / 2;
    const y = before.y + before.height / 2;
    const movement = -24;
    const expectAligned = async (offset: number) => {
      await expect
        .poll(async () =>
          Math.abs((await handle.boundingBox())!.y - before.y - offset),
        )
        .toBeLessThan(2);
    };
    if (testInfo.project.use.hasTouch) {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      await expect(row).toHaveClass(/dragging/);
      await expectAligned(0);
      for (const fraction of [0.5, 1]) {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x, y: y + movement * fraction }],
        });
      }
      await expectAligned(movement);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
      await session.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 8);
      await expect(row).toHaveClass(/dragging/);
      await expectAligned(0);
      await page.mouse.move(x, y - 8 + movement);
      await expectAligned(movement);
      await page.keyboard.press("Escape");
      await page.mouse.up();
    }
    await expect(row).not.toHaveClass(/dragging/);
    await expect(expanded.locator(".facilityDetails")).toBeVisible();
  });
}

test("a second Fleet drag stays aligned while the previous row settles", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const fleet = await openPausedValleyFleet(page);
  const rows = fleet.locator(".facilityRow");
  const details = rows.first().locator(".facilityDetails");
  await rows.first().locator(".facilityDisclosure").click();
  await expect(details).toBeVisible();

  const first = rows.nth(1);
  const second = rows.nth(2);
  const firstHandle = first.locator(".facilityDragHandle");
  const secondHandle = second.locator(".facilityDragHandle");
  await secondHandle.evaluate((element) =>
    element.scrollIntoView({ block: "nearest", behavior: "instant" }),
  );
  await expect(firstHandle).toBeInViewport({ ratio: 0.95 });
  await expect(secondHandle).toBeInViewport({ ratio: 0.95 });
  const beforeFirst = (await firstHandle.boundingBox())!;
  const x = beforeFirst.x + beforeFirst.width / 2;
  const y = beforeFirst.y + beforeFirst.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 8);
  await expect(first).toHaveClass(/dragging/);
  // The sideward motion leaves the dispatch order unchanged but produces a visible drop.
  await page.mouse.move(x + 60, y - 8);
  await expect
    .poll(async () => (await firstHandle.boundingBox())!.x - beforeFirst.x)
    .toBeGreaterThan(40);
  const beforeSecond = (await secondHandle.boundingBox())!;
  const nextX = beforeSecond.x + beforeSecond.width / 2;
  const nextY = beforeSecond.y + beforeSecond.height / 2;
  await page.mouse.up();
  await page.mouse.move(nextX, nextY);
  await page.mouse.down();
  await page.mouse.move(nextX, nextY - 8);
  await expect(second).toHaveClass(/dragging/);
  await expect
    .poll(async () =>
      Math.abs((await secondHandle.boundingBox())!.y - beforeSecond.y),
    )
    .toBeLessThan(2);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(second).not.toHaveClass(/dragging/);
  await expect(details).toBeVisible();
});
