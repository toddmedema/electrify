import { expect, test } from "./fixtures";
import { openAvailableInterties, returnToTerritoryMap } from "./layout";
import { editSavedGame } from "./save-fixture";
import { getDateFromMinute } from "../src/helpers/DateTime";

test("the analog clock hands move clockwise through midnight and honor reduced motion", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-chromium");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("clockType", "analog");
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const clock = page.getByRole("group", { name: "Game clock" });
  await expect(clock).toBeVisible();
  await editSavedGame(page, ({ game }) => {
    game.date = getDateFromMinute(1425, game.startingYear);
    game.speed = "PAUSED";
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(clock).toHaveAttribute("data-game-minute", "1425");
  const hands = clock.locator(".gameClockMinuteHand, .gameClockHourHand");
  const sample = hands.evaluateAll((elements) =>
    Promise.all(
      elements.map(
        (element) =>
          new Promise<{
            from: number;
            to: number;
            minute: number;
            property: string;
          }>((resolve) => {
            const degrees = (transform: string) => {
              const angle = /rotate\((-?[0-9.]+)deg\)/.exec(transform);
              if (!angle) throw new Error("Clock hand angle missing");
              return Number(angle[1]);
            };
            const hand = element as HTMLElement;
            const from = degrees(hand.style.transform);
            const clock = hand.closest("[data-game-minute]")!;
            element.addEventListener(
              "transitionstart",
              (event) => {
                resolve({
                  from,
                  to: degrees(hand.style.transform),
                  minute: Number(clock.getAttribute("data-game-minute")),
                  property: (event as TransitionEvent).propertyName,
                });
              },
              { once: true },
            );
          }),
      ),
    ),
  );
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  const moves = await sample;
  for (const [index, move] of moves.entries()) {
    expect(move.minute).toBeGreaterThanOrEqual(1440);
    expect(move.to - move.from).toBe(
      (move.minute - 1425) * (index === 0 ? 0.5 : 6),
    );
  }
  expect(moves.map(({ property }) => property)).toEqual([
    "transform",
    "transform",
  ]);
  for (const hand of await hands.all())
    await expect(hand).toHaveCSS("transition-duration", "0.16s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const hand of await hands.all())
    await expect(hand).toHaveCSS("transition-duration", "0s");
});

test("a tapped city gives more of the mobile inspector to its demand chart", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch || page.viewportSize()!.width > 400);
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const map = await returnToTerritoryMap(page);
  await map.locator('[data-map-target="champlain:city"]').tap();
  const inspector = page.getByRole("dialog", {
    name: "Burlington",
    exact: true,
  });
  const chart = inspector.getByRole("region", { name: "City demand by use" });
  await expect(chart.getByRole("img")).toBeVisible();
  const geometry = await inspector.evaluate((element) => {
    const card = element as HTMLElement;
    const height = card.getBoundingClientRect().height;
    // Compare against the ordinary tile cap at this exact viewport.
    card.style.maxHeight =
      "max(var(--tile-inspector-min-height, 96px), var(--tile-inspector-height))";
    const ordinaryHeight = card.getBoundingClientRect().height;
    card.style.removeProperty("max-height");
    const body = card.querySelector(".tileWorkspaceBody")!;
    const graphic = body.querySelector('[role="img"]')!.getBoundingClientRect();
    return {
      ratio: height / ordinaryHeight,
      overflow: body.scrollHeight - body.clientHeight,
      visibleChartHeight:
        Math.min(graphic.bottom, body.getBoundingClientRect().bottom) -
        graphic.top,
    };
  });
  expect(geometry.ratio).toBeGreaterThanOrEqual(1.45);
  // The card follows its content, so a tall phone shows all of it without scrolling.
  if (page.viewportSize()!.height > 720)
    expect(geometry.overflow).toBeLessThanOrEqual(1);
  expect(geometry.visibleChartHeight).toBeGreaterThan(80);
  await expect(
    inspector.getByRole("button", { name: "Close tile" }),
  ).toBeInViewport({ ratio: 1 });
});

test("Trade help explains where to build and manage interties", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "mobile-390px");
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const available = await openAvailableInterties(page);
  const help = available.getByRole("button", {
    name: "How power trading works",
    exact: true,
  });
  await help.tap();
  const popover = page.getByRole("dialog", { name: "Manual help" });
  await expect(
    popover.getByRole("heading", { name: "Trade", exact: true }),
  ).toBeVisible();
  const directions = popover.getByText(
    /scroll to Available Interties to compare costs and capacities/,
  );
  await expect(directions.locator(".gameNavigationLabel")).toHaveText("Trade");
  await expect(directions).toContainText("Manage approved interties in Fleet.");
  await popover.getByRole("button", { name: "close", exact: true }).tap();
  await expect(popover).toHaveCount(0);
  await expect(help).toBeFocused();
});
