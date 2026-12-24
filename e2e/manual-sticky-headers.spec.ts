import path from "node:path";
import { expect, test } from "./fixtures";
import { selectManualText } from "./manual-selection";

test("manual wraps an unbroken search in its empty state", async ({ page }) => {
  await openManual(page);
  const query = "w".repeat(160);
  await page.getByRole("textbox", { name: "Search the manual" }).fill(query);
  const message = page.locator("#manual").getByRole("status");
  await expect(message).toContainText(query);
  expect(
    await message.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test("manual text can be selected", async ({ page }) => {
  await openManual(page);
  await page
    .getByRole("button", { name: /how to play/i })
    .first()
    .click();
  const paragraph = page.locator("#manual-how-to-play-content p").first();
  await expect(paragraph).toBeVisible();
  await selectManualText(page, paragraph);
  await selectManualText(
    page,
    page.locator("#manual-how-to-play-header .MuiTypography-root").first(),
  );
});

async function openManual(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Manual" }).click();
  await expect(page.getByRole("heading", { name: "Manual" })).toBeVisible();
}

for (const theme of ["dark"] as const) {
  test(`the Symbol guide groups readable symbols in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      (mode) => localStorage.setItem("theme", mode),
      theme,
    );
    await openManual(page);
    await page
      .getByRole("button", { name: "Symbol guide", exact: true })
      .click();
    const guide = page.getByRole("region", { name: "Symbol guide" });
    await expect(guide.getByRole("list")).toHaveCount(4);
    await expect(guide.getByRole("listitem")).toHaveCount(22);
    const grid = guide.getByRole("heading", { name: "Grid", exact: true });
    const controls = guide.getByRole("heading", {
      name: "Controls & progress",
    });
    const narrow = page.viewportSize()!.width <= 390;
    const [gridBox, controlsBox] = await Promise.all([
      grid.boundingBox(),
      controls.boundingBox(),
    ]);
    if (narrow) expect(controlsBox!.y).toBeGreaterThan(gridBox!.y);
    else expect(controlsBox!.y).toBeCloseTo(gridBox!.y);

    const supply = guide.getByRole("listitem").filter({ hasText: /^Supply$/ });
    const demand = guide.getByRole("listitem").filter({ hasText: /^Demand$/ });
    expect((await demand.boundingBox())!.x).toBeGreaterThan(
      (await supply.boundingBox())!.x,
    );
    expect((await demand.boundingBox())!.y).toBeCloseTo(
      (await supply.boundingBox())!.y,
    );
    expect(
      await guide.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    if (process.env.REVIEW_SCREENSHOT_DIR) {
      // Keep the phone width when framing the whole scrollable guide.
      const viewport = page.viewportSize()!;
      if (narrow)
        await page.setViewportSize({ width: viewport.width, height: 1040 });
      await page
        .locator(".manual-entry")
        .filter({ has: guide })
        .screenshot({
          animations: "disabled",
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `symbol-guide-${testInfo.project.name}-${theme}.png`,
          ),
        });
    }
  });
}

test("manual navigation references keep the dock glyph beside the bold name", async ({
  page,
}) => {
  await openManual(page);
  await page
    .getByRole("textbox", { name: "Search the manual" })
    .fill("Set it in Programs");
  const pricing = page.getByRole("region", { name: "Pricing", exact: true });
  const programs = pricing.locator("strong").filter({ hasText: /^Programs$/ });
  await expect(programs).toBeVisible();
  await expect(programs.locator('[aria-hidden="true"] > svg')).toHaveAttribute(
    "data-concept",
    "customers",
  );
});

test("manual entry titles keep their height when toggled", async ({ page }) => {
  await openManual(page);
  const title = page.getByRole("button", { name: "Customer programs" });
  const measureTitle = () =>
    title.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      dividerWidth: getComputedStyle(element).borderBottomWidth,
    }));

  await expect(title).toHaveAttribute("aria-expanded", "false");
  const collapsed = await measureTitle();
  await title.click();
  await expect(title).toHaveAttribute("aria-expanded", "true");
  await expect.poll(measureTitle).toEqual({
    height: collapsed.height,
    dividerWidth: "0px",
  });

  await title.click();
  await expect(title).toHaveAttribute("aria-expanded", "false");
  await expect.poll(measureTitle).toEqual(collapsed);
});

// Resolve the scroller before measuring how its headings stack.
// Playwright can't pass functions as evaluate arguments, hence the string body.
const GEOMETRY_JS = `(() => {
  const list = document.querySelector("#manual");
  let scroller = null;
  for (let n = list; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) {
      scroller = n;
      break;
    }
  }
  if (!scroller) scroller = document.scrollingElement;
  const sr = scroller.getBoundingClientRect();
  const group = [...list.querySelectorAll(".manual-group")].find(
    (g) => g.textContent === "Gameplay",
  );
  const summary = document.querySelector("#manual-customer-programs-header");
  return {
    scrollerTop: sr.top,
    groupTop: group.getBoundingClientRect().top,
    groupBottom: group.getBoundingClientRect().bottom,
    summaryTop: summary ? summary.getBoundingClientRect().top : null,
    summaryBg: summary ? getComputedStyle(summary).backgroundColor : null,
  };
})()`;

// What GEOMETRY_JS measures, so the evaluate results are typed rather than unknown
interface ManualGeometry {
  scrollerTop: number;
  groupTop: number;
  groupBottom: number;
  summaryTop: number | null;
  summaryBg: string | null;
}

// Move the first element matching `selector` `above` pixels above its scroller's top edge,
// so a sticky header at its top is in its pinned state rather than resting at its natural
// one. The scroller lookup mirrors the short-window fallback in app.scss.
async function pin(
  page: import("@playwright/test").Page,
  selector: string,
  above: number,
) {
  await page.evaluate(
    ([sel, dist]) => {
      const list = document.querySelector("#manual");
      if (!list) throw new Error("Manual list not found");
      let scroller: Element | null = null;
      for (
        let n: Element | null = list;
        n && n !== document.body;
        n = n.parentElement
      ) {
        const cs = getComputedStyle(n);
        if (
          /(auto|scroll)/.test(cs.overflowY) &&
          n.scrollHeight > n.clientHeight + 1
        ) {
          scroller = n;
          break;
        }
      }
      if (!scroller) scroller = document.scrollingElement ?? document.body;
      const target = list.querySelector(sel)!;
      const delta =
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top;
      (scroller as HTMLElement).scrollTop += delta + dist;
    },
    [selector, above] as const,
  );
}

// The Accordion expands with a JS-driven transition (MUI Collapse), and under test-runner
// load its first frame can land well after the click. Wait until the entry's height has
// stopped moving so a measurement sees the settled, fully-expanded card.
async function waitForEntrySettled(
  page: import("@playwright/test").Page,
  selector: string,
) {
  let last = -1;
  for (let i = 0; i < 60; i++) {
    const height = await page.evaluate(
      (sel) =>
        Math.round(document.querySelector(sel)!.getBoundingClientRect().height),
      selector,
    );
    // A collapsed entry is exactly 50px, so a settled one must be taller than that
    if (height > 60 && height === last) {
      return;
    }
    last = height;
    await page.waitForTimeout(50);
  }
}

test("group headers pin flush with the top of the manual, with no gap", async ({
  page,
}) => {
  await openManual(page);

  // Scroll the first group header well past its natural position so it is pinned
  await pin(page, ".manual-group", 100);

  const { scrollerTop, groupTop } =
    await page.evaluate<ManualGeometry>(GEOMETRY_JS);
  // The header must sit exactly at the scroller's top edge: any offset is the gap content
  // scrolls through between it and the chrome above
  expect(Math.abs(groupTop - scrollerTop)).toBeLessThanOrEqual(1);
});

test("an open entry's title pins directly below the group header", async ({
  page,
}) => {
  await openManual(page);

  // "Customer programs" is long enough to scroll through with its title pinned
  await page.locator("#manual-customer-programs-header").click();
  await expect(
    page.locator("#manual-customer-programs-header"),
  ).toHaveAttribute("aria-expanded", "true");
  await waitForEntrySettled(
    page,
    ".manual-entry:has(#manual-customer-programs-header)",
  );

  await pin(page, "#manual-customer-programs-header", 150);

  const { groupBottom, summaryTop, summaryBg } =
    await page.evaluate<ManualGeometry>(GEOMETRY_JS);
  expect(summaryTop).not.toBeNull();
  // The title rests on the group header's bottom edge: no gap above it, no overlap
  expect(Math.abs(summaryTop! - groupBottom)).toBeLessThanOrEqual(1);
  // Opaque, so the entry's content scrolling behind it stays hidden
  const alpha = summaryBg!.includes("rgba")
    ? parseFloat(summaryBg!.split(",")[3])
    : 1;
  expect(alpha).toBe(1);
});

test("a deep-linked entry lands below the pinned group header", async ({
  page,
}) => {
  await openManual(page);

  // Open the pinned overview, then follow one of its inline links. The target is a grouped
  // entry, so it must land under the group header rather than with its title hidden behind it
  await page
    .getByRole("button", { name: /how to play/i })
    .first()
    .click();
  await waitForEntrySettled(page, ".manual-pinned");
  await page
    .locator(".manual-pinned")
    .getByRole("link", { name: "forecasts" })
    .click();

  const entryHeader = page.locator("#manual-insights-data-layers-header");
  await expect(entryHeader).toHaveAttribute("aria-expanded", "true");
  await waitForEntrySettled(
    page,
    ".manual-entry:has(#manual-insights-data-layers-header)",
  );

  const { scrollerTop, groupBottom } =
    await page.evaluate<ManualGeometry>(GEOMETRY_JS);
  // The focused entry's title sits at the group header's bottom edge (its pinned position)
  const summaryTop = await entryHeader.evaluate(
    (el) => el.getBoundingClientRect().top,
  );
  expect(Math.abs(summaryTop - groupBottom)).toBeLessThanOrEqual(1);
  // ...and never above the scroller's top edge, where it would be clipped or hidden
  expect(summaryTop).toBeGreaterThanOrEqual(scrollerTop - 1);
});

// Navigation must finish after both the old entry's collapse and the target's expansion.
// Measuring the card itself avoids a sticky heading masking a missed scroll target.
for (const shortWindow of [false, true]) {
  test(`inline links align the entry after expansion, collapse and search${shortWindow ? " in a short window" : ""}`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({
      reducedMotion: "no-preference",
      colorScheme: shortWindow ? "dark" : "light",
    });
    if (shortWindow) {
      await page.setViewportSize({
        width: Math.min(page.viewportSize()!.width, 768),
        height: 500,
      });
    }
    await openManual(page);
    const howToPlay = page.locator("#manual-how-to-play-header");
    await howToPlay.click();
    await waitForEntrySettled(page, ".manual-pinned");
    await page
      .locator(".manual-pinned")
      .getByRole("link", { name: "forecasts", exact: true })
      .click();

    async function expectEntryAtTop(id: string) {
      const heading = page.locator(`#manual-${id}-header`);
      await expect(heading).toHaveAttribute("aria-expanded", "true");
      await expect(heading).toBeFocused();
      await expect(
        page.locator(
          "#manual .MuiCollapse-root:not(.MuiCollapse-entered):not(.MuiCollapse-hidden)",
        ),
      ).toHaveCount(0);
      await expect
        .poll(() =>
          heading.evaluate((element) => {
            const entry = element.closest(".manual-entry")!;
            let scroller = entry.parentElement!;
            while (!/(auto|scroll)/.test(getComputedStyle(scroller).overflowY))
              scroller = scroller.parentElement!;
            const offset =
              entry.getBoundingClientRect().top -
              scroller.getBoundingClientRect().top;
            const remaining =
              scroller.scrollHeight -
              scroller.clientHeight -
              scroller.scrollTop;
            // Near the end of the list, the browser may reach its scroll limit before
            // the title can align with the group label. It must still be fully below it.
            return {
              offset,
              remaining,
              aligned:
                offset >= 31 && (Math.abs(offset - 32) <= 1 || remaining <= 1),
            };
          }),
        )
        .toMatchObject({ aligned: true });
    }

    await expectEntryAtTop("insights-data-layers");
    await page
      .locator("#manual-insights-data-layers-content")
      .getByRole("link", {
        name: "MWh",
        exact: true,
      })
      .click();
    await expectEntryAtTop("power-and-energy");
    await page
      .locator("#manual-power-and-energy-content")
      .getByRole("link", { name: "Insights", exact: true })
      .click();
    await expectEntryAtTop("insights-data-layers");
    await page
      .getByRole("textbox", { name: "Search the manual" })
      .fill("round-trip");
    await page.getByRole("link", { name: "power rating", exact: true }).click();
    await expectEntryAtTop("power-and-energy");
    if (process.env.REVIEW_SCREENSHOT_DIR && !shortWindow) {
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `manual-link-${testInfo.project.name}.png`,
        ),
      });
    }
  });
}
