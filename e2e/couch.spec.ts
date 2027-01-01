import type { DesktopInputAction } from "../src/Desktop";
import { enableMapFallback, expect, test } from "./fixtures";
import { errors } from "@playwright/test";
import type {
  BrowserContext,
  Frame,
  Locator,
  Page,
  TestInfo,
} from "@playwright/test";
import { contrastRatio } from "./contrast";
import { expectBuildChartFocusClearance } from "./build-chart-focus";
import { createHash } from "node:crypto";
import path from "node:path";
import { TICK_MINUTES } from "../src/Constants";
import {
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "../src/helpers/DateTime";
import { peerCorridorId } from "../src/data/Multiplayer";
import { wToSliderTick } from "../src/helpers/BuildSizing";
import {
  createCouchFixture,
  readCouchClock,
  readCouchRoomView,
} from "./couch-fixture";
import type { CouchFixture } from "./couch-fixture";
import type { World } from "../src/multiplayer/Types";
import {
  panToTerritoryMapTile,
  selectTerritoryMapTile,
  closeTileSurface,
} from "./layout";
import {
  multiplayerTerritoryTiles,
  multiplayerClaimQuotes,
  borderCapacityChanges,
  multiplayerTerritoryTile,
} from "../src/helpers/MultiplayerTerritory";
import {
  claimToPeerBorder,
  solarConnectionPlot,
  solarConnectionTarget,
  territorialMap,
} from "./territorial-multiplayer";
import { reviewScreenshot } from "./review-screenshot";

const localSetup = (page: Page) => page.locator(".couchSetupRoster");
const coOpTitle = (page: Page) =>
  page.getByRole("heading", { name: "Co-op game", exact: true });
const logoGrids = (setup: Locator) =>
  setup.getByRole("group", { name: /^P[12] logo$/ });
const startCoop = (page: Page) =>
  page
    .locator("main.base_main:not([inert])")
    .getByRole("button", { name: "Start", exact: true });

async function holdToJoin<Actor extends Page | Frame>(
  couch: CouchFixture<Actor>,
  ...controllerIds: string[]
) {
  await couch.input(
    Object.fromEntries(controllerIds.map((id) => [id, ["confirm"]])),
    controllerIds,
  );
}

async function findWithController<Actor extends Page | Frame>(
  couch: CouchFixture<Actor>,
  page: Page,
  destination: Locator,
  direction: "up" | "down" = "down",
  controller = "101",
) {
  await expect(page.locator("#appStartup")).toHaveCount(0);
  for (let step = 0; step < 20; step++) {
    if (await destination.evaluate((el) => document.activeElement === el))
      return;
    await couch.input({ [controller]: [direction] });
  }
  const focused = await page.evaluate(() =>
    document.activeElement?.outerHTML.slice(0, 450),
  );
  await expect(destination, `Last focused control: ${focused}`).toBeFocused();
}

test("TV controller opens Play online without highlighting Play behind it", async ({
  context,
  page,
}) => {
  const couch = await createCouchFixture(context, page, { steamOnline: false });
  await page.goto("/");
  const online = page.getByRole("button", { name: "Play online", exact: true });
  await expect(online).toBeVisible();
  await findWithController(couch, page, online);
  await expect(online).toHaveCSS("outline-style", "solid");
  await expect(online).toHaveCSS("outline-offset", "4px");
  await expect(online).toHaveCSS("outline-color", "rgb(255, 249, 235)");
  await expect(online).toHaveCSS("background-color", "rgb(28, 35, 44)");
  await couch.input({ "101": ["confirm"] });
  const lobby = page.getByRole("dialog", { name: "Play online" });
  await expect(
    lobby.getByRole("button", { name: "Host a game" }),
  ).toBeDisabled();
  await expect(lobby.getByRole("button", { name: "Local Co-op" })).toHaveCount(
    0,
  );
  // The default stays amber, but never gains a second selection ring.
  const play = page.locator("#menuCard [data-main-action]");
  await expect(play).toHaveCSS("background-color", "rgb(255, 198, 97)");
  await expect(play).toHaveCSS("outline-style", "none");
  await couch.input({ "101": ["back"] });
  await expect(online).toBeFocused();
});

test(
  "TV home leaves Local Co-op hidden without Steam Input",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    await createCouchFixture(context, page, { steamInputAvailable: false });
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Play online", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Local Co-op", exact: true }),
    ).toHaveCount(0);
  },
);

test("TV controllers join, pick separate logos and start in a different region", async ({
  context,
  page,
}, info) => {
  test.skip(!["tv-1080-dark", "tv-1080-light"].includes(info.project.name));
  let openingWorld: World | undefined;
  const couch = await createCouchFixture(context, page, {
    nativeBindings: true,
    onCheckpoint: (world) => {
      openingWorld ??= world;
    },
  });
  await page.addInitScript(() => {
    Math.random = () => 0.25;
  });
  await page.goto("/");
  const local = page.getByRole("button", { name: "Local Co-op", exact: true });
  await expect(local).toBeVisible();
  const online = page.getByRole("button", { name: "Play online", exact: true });
  await expect(local.locator("xpath=following-sibling::*[1]")).toHaveText(
    "Play online",
  );
  const backgrounds = await page
    .locator("#menuCard")
    .evaluate((menu) => [
      getComputedStyle(menu).backgroundColor,
      getComputedStyle(menu.closest("main")!).backgroundColor,
      getComputedStyle(menu.closest(".appFrame")!).backgroundColor,
    ]);
  if (info.project.name.endsWith("dark"))
    expect(new Set(backgrounds).size).toBe(1);
  await findWithController(couch, page, local);
  await couch.input({ "101": ["confirm"] });
  const setup = localSetup(page);
  await expect(setup).toBeVisible();
  await expect(coOpTitle(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(startCoop(page)).toHaveCount(0);
  await expect
    .poll(() => couch.settledNativeRequests("setup"))
    .toBeGreaterThan(0);
  // Per-device input already works on the Mac roster. The editor must keep working
  // when the generic shell bridge drops a frame during a focus/context handoff.
  couch.setShellInputDelivery(false);
  await holdToJoin(couch, "101");
  await expect(
    setup.getByRole("progressbar", { name: "Joining" }),
  ).toBeVisible();
  await couch.input({});
  await expect(setup.getByRole("progressbar", { name: "Joining" })).toHaveCount(
    0,
  );
  expect(couch.nativeBindings()).toEqual({});
  await holdToJoin(couch, "101", "202");
  await expect(logoGrids(setup)).toHaveCount(2);
  const p1 = logoGrids(setup).nth(0);
  const p2 = logoGrids(setup).nth(1);
  const p1Sunburst = p1
    .getByRole("button", { name: "Sunburst" })
    .locator("img");
  const p2Sunburst = p2
    .getByRole("button", { name: "Sunburst" })
    .locator("img");
  await expect(p1Sunburst).toHaveCSS("width", "34px");
  const violet = await p1Sunburst.evaluate(
    (img) => getComputedStyle(img).filter,
  );
  const copper = await p2Sunburst.evaluate(
    (img) => getComputedStyle(img).filter,
  );
  expect(violet).toContain("url(");
  expect(copper).toContain("url(");
  expect(violet).not.toBe(copper);
  await couch.input({ "202": ["down"] });
  await expect(p1.getByRole("button", { name: "Sunburst" })).toHaveAttribute(
    "data-couch-cursor",
    "true",
  );
  await expect(p2.getByRole("button", { name: "Plume" })).toHaveAttribute(
    "data-couch-cursor",
    "true",
  );
  await couch.input({ "101": ["confirm"] });
  await expect(p1.getByRole("button", { name: "Sunburst" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(startCoop(page)).toHaveCount(0);
  await couch.input({ "202": ["confirm"] });
  await expect(
    setup.getByRole("progressbar", { name: "Opening co-op setup" }),
  ).toBeVisible();
  await expect(setup.getByRole("heading", { name: "Sunburst" })).toBeVisible();
  await expect(setup.getByRole("heading", { name: "Plume" })).toBeVisible();
  await expect(coOpTitle(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Browse scenarios", exact: true }),
  ).toHaveCount(0);
  const location = page.getByRole("button", { name: /^Location:/ });
  await expect(location).toBeFocused();
  const playerBottom = (await setup.boundingBox())!;
  expect((await location.boundingBox())!.y).toBeGreaterThan(
    playerBottom.y + playerBottom.height,
  );
  await expect(page.locator("#gameSetupTable td").first()).toHaveCSS(
    "border-bottom-width",
    "0px",
  );
  for (const label of [
    "Seed",
    "Starting cash",
    "Starting customers",
    "Facilities",
    "Reviewing",
  ])
    await expect(page.getByText(label, { exact: true })).toBeHidden();
  await couch.input({ "202": ["confirm"] });
  const europe = page.getByRole("button", { name: "Europe", exact: true });
  await expect(europe).toBeVisible();
  await findWithController(couch, page, europe, "down", "202");
  await couch.input({ "202": ["confirm"] });
  const finland = page.getByRole("button", { name: "Finland", exact: true });
  await expect(finland).toBeVisible();
  await couch.input({ "101": ["back"] });
  await expect(europe).toBeFocused();
  await couch.input({ "101": ["confirm"] });
  await findWithController(couch, page, finland);
  await couch.input({ "101": ["confirm"] });
  const helsinki = page.getByRole("button", {
    name: "Helsinki (Helsingfors), Finland",
    exact: true,
  });
  await expect(helsinki).toBeFocused();
  await couch.input({ "101": ["confirm"] });
  await expect(location).toHaveText("Helsinki (Helsingfors), Finland");
  await expect(location).toBeFocused();
  const standard = page.getByRole("button", { name: "Standard", exact: true });
  await expect(standard).toHaveAttribute("aria-pressed", "true");
  const difficulty = page.getByRole("combobox", {
    name: "Difficulty",
    exact: true,
  });
  await findWithController(couch, page, difficulty);
  await expect(difficulty).toHaveText("Easy");
  await couch.input({ "101": ["confirm"] });
  const medium = page.getByRole("option", { name: "Medium", exact: true });
  await expect(medium).toBeVisible();
  await findWithController(couch, page, medium);
  await couch.input({ "101": ["confirm"] });
  await expect(difficulty).toHaveText("Medium");

  await findWithController(couch, page, standard, "up");
  await expect(standard).toBeFocused();
  await couch.input({ "101": ["right"] });
  await expect(customMode(page)).toBeFocused();
  await couch.input({ "101": ["confirm"] });
  await expect(customMode(page)).toHaveAttribute("aria-pressed", "true");
  await expect(difficulty).toHaveText("Medium");

  await findWithController(couch, page, difficulty);
  for (const name of ["Starting year", "Duration", "Ownership", "Carbon fee"]) {
    await couch.input({ "101": ["down"] });
    await expect(
      page.getByRole("combobox", { name, exact: true }),
    ).toBeFocused();
  }
  await couch.input({ "101": ["left"] });
  await expect(
    page.getByRole("button", { name: "What is a carbon fee?" }),
  ).toBeFocused();
  await couch.input({ "101": ["right"] });
  await expect(
    page.getByRole("combobox", { name: "Carbon fee", exact: true }),
  ).toBeFocused();
  await couch.input({ "101": ["up"] });
  await expect(
    page.getByRole("combobox", { name: "Ownership", exact: true }),
  ).toBeFocused();

  const startingGrid = page.getByRole("button", { name: "Build your own" });
  await findWithController(couch, page, startingGrid);
  const regionalBlend = page.getByRole("button", { name: "Regional blend" });
  await couch.input({ "101": ["right"] });
  await expect(regionalBlend).toBeFocused();
  await couch.input({ "101": ["confirm"] });
  await expect(regionalBlend).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(local).toBeVisible();
  await local.click();
  await expect(coOpTitle(page)).toBeVisible();
  await holdToJoin(couch, "101", "202");
  await expect(logoGrids(setup)).toHaveCount(2);
  await expect(p1.getByRole("button", { name: "Sunburst" })).toHaveAttribute(
    "data-couch-cursor",
    "true",
  );
  await expect(p2.getByRole("button", { name: "Plume" })).toHaveAttribute(
    "data-couch-cursor",
    "true",
  );
  await couch.input({ "101": ["confirm"], "202": ["confirm"] });
  await expect(location).toHaveText("Helsinki (Helsingfors), Finland");
  await expect(difficulty).toHaveText("Medium");
  await expect(regionalBlend).toHaveAttribute("aria-pressed", "true");

  await expect(startCoop(page)).toBeEnabled({ timeout: 30000 });
  await findWithController(couch, page, startCoop(page), "down");
  await couch.input({ "101": ["confirm"] });
  await expect.poll(() => couch.settledNativeRequests("open")).toBe(1);
  couch.setShellInputDelivery(true);
  await expect(setup).toBeHidden();
  await expect(online).toBeHidden();
  await expect
    .poll(() => openingWorld?.seats.map((seat) => seat.utilityLogo))
    .toEqual(["sunburst", "geothermal-plume"]);
  // Later autosaves can already include trading between the two territories.
  const world = openingWorld!;
  expect(world.spec.customScenario?.locationId).toBe("Helsinki");
  expect(world.spec.difficulty).toBe("Manager");
  const [first, second] = world.grids;
  expect([first.location.id, second.location.id]).toEqual([
    "Helsinki",
    "Tallinn",
  ]);
  expect([first.date.minute, second.date.minute]).toEqual([0, 0]);
  const firstDay = getTimeFromTimeline(first.date.minute, first.timeline);
  const secondDay = getTimeFromTimeline(second.date.minute, second.timeline);
  expect(world.spec.customScenario?.startingCustomers).toBe(430_000);
  expect(world.spec.customScenario?.cash).toBe(86_000_000);
  // Each territory's facilities run during pre-roll, so balances can differ at
  // minute zero even when both companies received the same opening cash.
  expect(world.grids.map((grid) => grid.customScenario?.cash)).toEqual([
    86_000_000, 86_000_000,
  ]);
  expect(firstDay?.cash).toBeGreaterThan(0);
  expect(secondDay?.cash).toBeGreaterThan(0);
  expect(firstDay?.customers).toBeGreaterThan(0);
  expect(firstDay?.customers).toBe(secondDay?.customers);
  expect(first.seed).toBe(world.spec.customScenario?.seed);
  expect(first.seed).toBe(second.seed);
  expect(first.facilities.length).toBeGreaterThan(0);
  expect(second.facilities.length).toBeGreaterThan(0);
  for (const [id, { page: seat }] of couch.seats) {
    await expect(seat.locator(".gameWorkspace")).toBeVisible();
    const logo = world.seats.find((player) => player.id === id)?.utilityLogo;
    const badge = seat.locator("#topbar .gameCompanyLogo");
    await expect(badge).toHaveAttribute("data-utility-logo", logo!);
    const faceSize = await page
      .locator(".couchSharedToolbar .gameClockFace")
      .evaluate((face) => getComputedStyle(face).width);
    await expect(badge).toHaveCSS("width", faceSize);
    await expect(badge).toHaveCSS("height", faceSize);
    await expect(
      seat.getByRole("dialog", { name: "This screen couldn't load" }),
    ).toHaveCount(0);
  }
  await test.step("Back from a stick-aimed tile restores map control", async () => {
    const p1 = couch.seats.get("local-p1")!.page;
    const p2 = couch.seats.get("local-p2")!.page;
    const layers = p2.getByRole("button", {
      name: "Map layers",
      exact: true,
    });
    const inspector = p2.locator(".tileWorkspaceInspector");
    await couch.input({ "202": ["nextPane"] });
    await expect(
      p2.getByRole("region", { name: "Fleet", exact: true }),
    ).toBeVisible();
    await couch.input({ "202": ["previousPane"] });
    await expect(p2.locator(".territoryMapViewport")).toBeFocused();
    await couch.input({ "202": ["panLeft"] });
    await expect(p2.locator('[data-controller-hovered="true"]')).toHaveCount(1);
    await couch.input({ "202": ["confirm"] });
    await expect(inspector).toBeVisible();
    await couch.input({ "202": ["back"] });
    await expect(inspector).toBeHidden();
    await expect(layers).toBeFocused();
    await couch.input({ "202": ["confirm"] });
    const panel = p2.getByRole("dialog", { name: "Map layers" });
    await expect(panel).toBeVisible();
    await expect(p2.locator(".territoryMapLayerToggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(inspector).toBeHidden();
    await expect(
      p1.getByRole("button", { name: "Map layers", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await couch.input({ "202": ["back"] });
    await expect(panel).toBeHidden();
    await expect(layers).toBeFocused();
    await info.attach(
      "repair-proof:Back from a stick-aimed tile restores map control",
      {
        body: "passed",
        contentType: "text/plain",
      },
    );
  });
  await couch.input({ "202": ["menu"] });
  await page
    .getByRole("dialog", { name: "Game menu", exact: true })
    .getByRole("button", { name: "Main menu", exact: true })
    .click();
  const leave = page.getByRole("dialog", { name: "Save & Quit for everyone?" });
  await leave.getByRole("button", { name: "Save & Quit", exact: true }).click();
  await expect.poll(() => couch.seats.size).toBe(0);
  await expect(online).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Co-op game", exact: true }),
  ).toHaveCount(0);
});

async function openCouchSetup<Actor extends Page | Frame>(
  page: Page,
  couch: CouchFixture<Actor>,
) {
  await page.goto("/");
  await page.getByRole("button", { name: "Local Co-op", exact: true }).click();
  const setup = localSetup(page);
  await expect(setup).toBeVisible();
  await expect
    .poll(() => couch.settledNativeRequests("setup"))
    .toBeGreaterThan(0);
  await holdToJoin(couch, "101", "202");
  await expect(logoGrids(setup)).toHaveCount(2);
  await couch.input({ "101": ["confirm"], "202": ["confirm"] });
  await expect(
    page.getByRole("heading", { name: "Co-op game", exact: true }),
  ).toBeVisible();
}

const customMode = (page: Page | Frame) =>
  page
    .getByRole("group", { name: "Game mode" })
    .getByRole("button", { name: "Custom", exact: true });

async function startCouch<Actor extends Page | Frame>(
  page: Page,
  couch: CouchFixture<Actor>,
  options: {
    seed?: number;
    gasPeakW?: number;
    useDefaultFleet?: boolean;
    durationMonths?: number;
    buildStartingGrid?: boolean;
  } = {},
) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (!options.useDefaultFleet) await useShortfallFixture(page, options);
  await openCouchSetup(page, couch);
  const openReplies = await couch.settledNativeRequests("open");
  if (!options.buildStartingGrid) {
    await customMode(page).click();
    await page
      .getByRole("button", { name: "Regional blend", exact: true })
      .click();
  }
  const start = startCoop(page);
  await expect(start).toBeEnabled({ timeout: 30000 });
  await start.click();
  // The fixture publishes seat actors before navigating them. The open reply follows both
  // navigations and attachments; map size alone is not readiness.
  await expect
    .poll(() => couch.settledNativeRequests("open"))
    .toBe(openReplies + 1);
  await Promise.all(
    [...couch.seats].map(async ([id, { page: seat }]) => {
      await expect(seat.locator("html")).toHaveAttribute("data-couch-seat", id);
      await expect(seat.locator("#appbar:visible")).toBeVisible();
    }),
  );
}

test(
  "TV local co-op keeps its starting-grid choice when a controller reconnects",
  { tag: "@tv-behavior" },
  async ({ context, page }, info) => {
    const couch = await createCouchFixture(context, page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openCouchSetup(page, couch);
    await customMode(page).click();
    const ownGrid = page.getByRole("button", {
      name: "Build your own",
      exact: true,
    });
    const regionalBlend = page.getByRole("button", {
      name: "Regional blend",
      exact: true,
    });
    await expect(ownGrid).toHaveAttribute("aria-pressed", "true");
    await regionalBlend.click();
    await expect(regionalBlend).toHaveAttribute("aria-pressed", "true");

    await couch.setConnected({ "202": false });
    await expect(ownGrid).toHaveCount(0);
    await couch.setConnected({ "202": true });
    await expect(ownGrid).toBeVisible();
    const step = "starting-grid choice survives controller reconnect";
    await test.step(step, async () => {
      await expect(regionalBlend).toHaveAttribute("aria-pressed", "true");
      await info.attach(`repair-proof:${step}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await expect(startCoop(page)).toBeVisible();
  },
);

test(
  "TV local co-op starts both empty grids together",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    const couch = await createCouchFixture(context, page);
    await startCouch(page, couch, { buildStartingGrid: true });
    const [first, second] = [...couch.seats.values()].map(({ page }) => page);
    for (const seat of [first, second]) {
      expect((await readCouchRoomView(seat))?.game?.facilities).toEqual([]);
      await expect(
        seat.getByRole("button", { name: "Ready?", exact: true }),
      ).toBeVisible();
    }
    const minute = (await readCouchRoomView(first))!.game!.date.minute;
    await expect(
      first.getByText(
        "Setup phase: Facilities and connections built instantly.",
      ),
    ).toBeVisible();
    const ready = first.getByRole("button", { name: "Ready", exact: true });
    const waiting = first.getByRole("button", { name: "Ready?", exact: true });
    await couch.input({ "101": ["pause"] });
    await expect(ready).toHaveAttribute("aria-pressed", "true");
    for (const [seat, message] of [
      [first, "Waiting for the other companies."],
      [second, "Finish your grid before the countdown ends."],
    ] as const) {
      const status = seat.getByRole("status").filter({ hasText: message });
      await expect(status).toContainText(`s. ${message}`);
      await expect(
        status.getByRole("timer", { name: "Starting grid countdown" }),
      ).toHaveText(/^Game starts in \d+s$/);
    }
    await couch.resize(1280, 800);
    await expect.poll(() => first.evaluate(() => innerWidth)).toBeLessThan(480);
    const readyStatus = first
      .getByRole("status")
      .filter({ hasText: "Waiting for the other companies." });
    await expect
      .poll(() =>
        readyStatus.evaluate((element) => {
          const { lineHeight, paddingTop, paddingBottom } =
            getComputedStyle(element);
          const height =
            element.clientHeight -
            parseFloat(paddingTop) -
            parseFloat(paddingBottom);
          return Math.round(height / parseFloat(lineHeight));
        }),
      )
      .toBe(1);
    expect((await readCouchRoomView(second))?.game?.date.minute).toBe(minute);
    await couch.input({ "101": ["pause"] });
    await expect(waiting).toHaveAttribute("aria-pressed", "false");
    await couch.input({ "101": ["pause"] });
    await expect(ready).toHaveAttribute("aria-pressed", "true");
    await couch.input({ "202": ["pause"] });
    await expect
      .poll(async () => (await readCouchRoomView(first))?.game?.date.minute)
      .toBeGreaterThan(minute);
    // The shared calendar's date takes the wider readout gap beside the dial.
    const dial = await page
      .locator(".couchCalendar .gameClockFace")
      .boundingBox();
    const date = await page
      .locator(".couchCalendar .gameClockReadout")
      .boundingBox();
    expect(date && dial && date.x - (dial.x + dial.width)).toBeCloseTo(12, 1);
  },
);

test(
  "TV couch right stick scrolls Build in a short seat",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    // At 720p the measured shared band leaves a 430px seat without padding.
    await page.addInitScript(() => {
      if (!new URLSearchParams(location.search).has("couchSeat"))
        localStorage.setItem("screenEdgePadding", "2");
    });
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch, { seed: 314159 });
    await couch.resize(1280, 720);
    const seat = couch.seats.get("local-p1")!.page;
    await expect
      .poll(() =>
        seat.evaluate(
          () =>
            matchMedia("(max-width: 740px) and (max-height: 420px)").matches,
        ),
      )
      .toBe(true);
    await couch.input({ "101": ["build"] });
    const build = seat.getByRole("region", { name: "Build", exact: true });
    await expect(build).toHaveCSS("overflow-y", "auto");
    await expect(build.locator(".gameToolBody")).toHaveCSS(
      "overflow-y",
      "visible",
    );
    await expect(build.locator(".cardList")).toHaveCSS("overflow-y", "visible");
    await expect(build.locator(":focus")).toHaveCount(1);
    const focused = await build.locator(":focus").elementHandle();
    const camera = () =>
      seat
        .locator(".territoryMapViewport")
        .evaluate((element: HTMLElement) =>
          ["x", "y"].map((axis) =>
            element.style.getPropertyValue(`--map-weather-offset-${axis}`),
          ),
        );
    const beforeCamera = await camera();
    const scrollTop = () => build.evaluate((panel) => panel.scrollTop);
    const beforeScroll = await scrollTop();
    expect(
      await build.evaluate((panel) => panel.scrollHeight - panel.clientHeight),
    ).toBeGreaterThan(beforeScroll);
    await couch.input({}, [], {
      "101": { sticks: { rightStick: { x: 0, y: 1 } } },
    });
    await test.step("right stick scrolls the Build panel", async () => {
      await expect.poll(scrollTop).toBeGreaterThan(beforeScroll);
      await test
        .info()
        .attach("repair-proof:right stick scrolls the Build panel", {
          body: "passed",
          contentType: "text/plain",
        });
    });
    expect(await camera()).toEqual(beforeCamera);
    expect(
      await focused.evaluate((element) => element === document.activeElement),
    ).toBe(true);
  },
);

test(
  "TV couch Build here fits the tile inspector in a short seat",
  { tag: "@tv-behavior" },
  async ({ context, page }, info) => {
    await page.addInitScript(() => {
      localStorage.setItem("theme", "dark");
      if (!new URLSearchParams(location.search).has("couchSeat"))
        localStorage.setItem("screenEdgePadding", "2");
    });
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch, { seed: 314159 });
    await couch.resize(1280, 720);
    const seat = couch.seats.get("local-p1")!.page;
    await test.step("Pointer-focused compact dock has a complete ring", async () => {
      const dock = seat.locator("#navfooter.gameActionDock");
      await expect(
        seat.locator('.gameWorkspace[data-compact-dock="true"]').locator(dock),
      ).toBeVisible();
      await expect(seat.locator("html")).toHaveAttribute(
        "data-controller-connected",
        "",
      );
      const action = dock.locator("button#insightsNav");
      const box = await action.boundingBox();
      if (!box) throw new Error("Compact dock action is not visible");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      try {
        await expect(action).toBeFocused();
        await expect(action).toHaveAttribute("data-controller-focus", "");
        const room = await action.evaluate((button) => {
          const dock = button.closest<HTMLElement>(".gameActionDock")!;
          const clip = dock.getBoundingClientRect();
          const bounds = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          const outset =
            parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
          const top = clip.top + dock.clientTop;
          return {
            keyboard: button.matches(":focus-visible"),
            outline: style.outlineStyle,
            top: bounds.top - outset - top,
            bottom: top + dock.clientHeight - bounds.bottom - outset,
          };
        });
        expect(room.keyboard).toBe(false);
        expect(room.outline).toBe("solid");
        expect(
          room.top,
          "space for the compact dock's top stroke",
        ).toBeGreaterThanOrEqual(0);
        expect(
          room.bottom,
          "space for the compact dock's bottom stroke",
        ).toBeGreaterThanOrEqual(0);
      } finally {
        await page.mouse.move(1, 1);
        await page.mouse.up();
      }
    });
    // The short viewport can leave the starting Plains outside the rendered map.
    const openLand =
      'button[data-map-target][data-owned="true"][data-build-site="true"]:not([data-map-facility], [data-connection-building], [aria-busy="true"])';
    const terrain = (await seat
      .locator(`${openLand}[data-terrain="plains"]`)
      .count())
      ? "Plains"
      : "Hills";
    const tile = seat
      .locator(`${openLand}[data-terrain="${terrain.toLowerCase()}"]`)
      .first();
    await tile.focus();
    await couch.input({ "101": ["confirm"] });
    const inspector = seat.getByRole("dialog", { name: terrain, exact: true });
    const buildHere = inspector.getByRole("button", { name: "Build here" });
    await expect(buildHere).toBeFocused();
    await expect(seat.locator("html")).toHaveAttribute("data-theme", "dark");
    const focusStep = "Build here uses the visible gapped tutorial ring";
    await test.step(focusStep, async () => {
      await expect(buildHere).toHaveCSS("outline-style", "solid");
      const focusStyle = () =>
        buildHere.evaluate((button) => {
          const style = getComputedStyle(button);
          const ring = document.createElement("div");
          ring.className = "tutorialTargetRing";
          document.body.append(ring);
          const tutorial = getComputedStyle(ring);
          const tutorialColor = tutorial.borderTopColor;
          const tutorialWidth = parseFloat(tutorial.borderTopWidth);
          ring.remove();

          const width = parseFloat(style.outlineWidth);
          const gap = parseFloat(style.outlineOffset);
          const bounds = button.getBoundingClientRect();
          let space = Math.min(
            bounds.left,
            bounds.top,
            innerWidth - bounds.right,
            innerHeight - bounds.bottom,
          );
          let surface: string | undefined;
          for (
            let parent = button.parentElement;
            parent;
            parent = parent.parentElement
          ) {
            const css = getComputedStyle(parent);
            if (!surface && css.backgroundColor !== "rgba(0, 0, 0, 0)") {
              surface = css.backgroundColor;
            }
            const clip = parent.getBoundingClientRect();
            if (css.overflowX !== "visible") {
              const left = clip.left + parent.clientLeft;
              space = Math.min(
                space,
                bounds.left - left,
                left + parent.clientWidth - bounds.right,
              );
            }
            if (css.overflowY !== "visible") {
              const top = clip.top + parent.clientTop;
              space = Math.min(
                space,
                bounds.top - top,
                top + parent.clientHeight - bounds.bottom,
              );
            }
          }
          return {
            color: style.outlineColor,
            width,
            gap,
            space,
            surface,
            tutorialColor,
            tutorialWidth,
          };
        });
      const assertRing = async () => {
        const {
          color,
          width,
          gap,
          space,
          surface,
          tutorialColor,
          tutorialWidth,
        } = await focusStyle();
        expect(gap, "space between the button and focus stroke").toBe(4);
        expect(color).toBe(tutorialColor);
        expect(width).toBe(tutorialWidth);
        expect(
          space,
          "room for the full stroke in every clipping ancestor",
        ).toBeGreaterThanOrEqual(gap + width);
        expect(surface).toBeDefined();
        expect(contrastRatio(color, surface!)).toBeGreaterThanOrEqual(3);
      };
      await assertRing();
      await buildHere.hover();
      await assertRing();
      await expect(
        buildHere.locator(".MuiTouchRipple-ripplePulsate"),
      ).toBeHidden();
      await info.attach(`repair-proof:${focusStep}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    const step = "Build here inspector has no vertical overflow";
    await test.step(step, async () => {
      await expect
        .poll(() =>
          inspector
            .locator(".tileWorkspaceBody")
            .evaluate((body) => body.scrollHeight - body.clientHeight),
        )
        .toBe(0);
      await test.info().attach(`repair-proof:${step}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await expect(buildHere).toBeInViewport({ ratio: 1 });
    await reviewScreenshot(inspector, {
      path: info.outputPath("build-here.png"),
      animations: "disabled",
    });
  },
);

async function inspectBuildChartEndpoints(
  chart: Locator,
  card: Locator,
  info: TestInfo,
) {
  for (const [key, month] of [
    ["Home", "Jan"],
    ["End", "Dec"],
  ]) {
    await chart.press(key);
    await expect(chart.getByRole("status")).toContainText(`${month}:`);
    await expectBuildChartFocusClearance(chart);
    await reviewScreenshot(card, {
      path: info.outputPath(`build-chart-focus-${month}.png`),
      animations: "disabled",
    });
  }
}

test(
  "TV couch Build sparkline keeps its ring clear in a short seat",
  { tag: "@tv-behavior" },
  async ({ context, page }, info) => {
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch, { seed: 314159 });
    await couch.resize(1280, 720);
    const seat = couch.seats.get("local-p1")!.page;
    const build = seat.getByRole("region", { name: "Build", exact: true });
    await couch.input({ "101": ["build"] });
    const card = build.locator("[data-build-option]").first();
    await expect(
      card.getByRole("button", { name: /^Select site for / }),
    ).toBeFocused();
    await couch.input({}, [], {
      "101": { sticks: { leftStick: { x: 0, y: 1 } } },
    });
    await expect(
      card.getByRole("button", { name: "Use max size for Solar", exact: true }),
    ).toBeFocused();
    await couch.input({});
    await couch.input({}, [], {
      "101": { sticks: { leftStick: { x: 0, y: 1 } } },
    });
    const chart = card.getByRole("group", { name: /^Typical monthly / });
    await expect(chart).toBeFocused();
    await expect(chart).toHaveCSS("outline-style", "solid");
    await expect(seat.locator("html")).toHaveAttribute("data-theme", "dark");
    await inspectBuildChartEndpoints(chart, card, info);
  },
);

test(
  "TV couch seat input hides the shared toolbar pointer during play",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    const couch = await createCouchFixture(context, page, {
      nativeBindings: true,
    });
    await startCouch(page, couch, { seed: 314159 });
    const calendar = page.locator(".couchCalendar");
    await couch.setConnected({ "303": true });
    await calendar.hover();
    await expect(calendar).not.toHaveCSS("cursor", "none");

    const spare = "Unassigned controller leaves the pointer visible";
    await test.step(spare, async () => {
      await couch.input({ "303": ["build"] });
      await expect(calendar).not.toHaveCSS("cursor", "none");
      await couch.input({}, [], {
        "303": { sticks: { leftStick: { x: 1, y: 0 } } },
      });
      await expect(calendar).not.toHaveCSS("cursor", "none");
      await couch.input({}, [], { "303": { dpadHorizontal: 1 } });
      await expect(calendar).not.toHaveCSS("cursor", "none");
      await test.info().attach(`repair-proof:${spare}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });

    const p1 = couch.seats.get("local-p1")!.page;
    const p2 = couch.seats.get("local-p2")!.page;
    const sharedPointer = async (hidden: boolean) => {
      await Promise.all(
        [page, p1, p2].map(async (actor) => {
          const root = expect.soft(actor.locator("html"), actor.url());
          if (hidden) await root.toHaveAttribute("data-cursor-hidden", "true");
          else await root.not.toHaveAttribute("data-cursor-hidden", "true");
        }),
      );
    };
    // The pointer is already visible. Wait for the shell to receive P2’s move
    // so its asynchronous restore cannot overtake the next controller frame.
    const restores = couch.deliveredCursorRestores(p2);
    await p2.mouse.move(100, 100);
    await expect
      .poll(() => couch.deliveredCursorRestores(p2))
      .toBeGreaterThan(restores);
    await couch.input({ "101": ["build"] });
    const build = (seat: Page) =>
      seat.getByRole("region", { name: "Build", exact: true });
    const firstProject = build(couch.seats.get("local-p1")!.page)
      .getByRole("button", { name: /^Select site for / })
      .first();
    await expect(firstProject).toBeFocused();
    await expect(build(couch.seats.get("local-p2")!.page)).toBeHidden();
    const step = "Seat input hides the shared pointer";
    await test.step(step, async () => {
      await expect(calendar).toHaveCSS("cursor", "none");
      await test.info().attach(`repair-proof:${step}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });

    await sharedPointer(true);
    await p2.mouse.move(110, 110);
    await sharedPointer(false);
    await calendar.hover({ position: { x: 2, y: 2 } });
    await expect(calendar).not.toHaveCSS("cursor", "none");
    await expect(firstProject).toBeFocused();

    await couch.input({ "202": ["build"] });
    const secondProject = build(couch.seats.get("local-p2")!.page)
      .getByRole("button", { name: /^Select site for / })
      .first();
    await expect(secondProject).toBeFocused();
    await calendar.hover();
    await couch.input({}, [], { "101": { sticks: {}, dpadHorizontal: 0 } });
    await expect(calendar).not.toHaveCSS("cursor", "none");
    const motion = "Actionless seat motion hides the shared pointer";
    await test.step(motion, async () => {
      await couch.input({}, [], {
        "202": { sticks: { rightStick: { x: 0, y: 1 } } },
      });
      await expect(calendar).toHaveCSS("cursor", "none");
      await sharedPointer(true);
      await calendar.hover({ position: { x: 4, y: 4 } });
      await expect(calendar).not.toHaveCSS("cursor", "none");
      await sharedPointer(false);
      await couch.input({}, [], { "101": { dpadHorizontal: -1 } });
      await expect(calendar).toHaveCSS("cursor", "none");
      await test.info().attach(`repair-proof:${motion}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await expect(firstProject).toBeFocused();
    await expect(secondProject).toBeFocused();
    await sharedPointer(true);
    await couch.setConnected({ "202": false });
    await sharedPointer(true);
    await couch.setConnected({ "101": false });
    await sharedPointer(false);
  },
);

test(
  "TV couch Build follows project rows and reaches the catalogue controls",
  { tag: "@tv-behavior" },
  async ({ context, page }, info) => {
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch, { seed: 314159 });
    const seat = couch.seats.get("local-p1")!.page;
    const press = (action: DesktopInputAction) =>
      couch.input({ "101": [action] });
    const move = async (x: number, y: number) => {
      await couch.input({});
      await couch.input({}, [], { "101": { sticks: { leftStick: { x, y } } } });
    };
    await press("build");
    const build = seat.getByRole("region", { name: "Build", exact: true });
    const options = build.getByRole("list", { name: "Generator options" });
    const review = options.getByRole("button", { name: /^Select site for / });
    const first = options.locator("[data-build-option]").first();
    const chart = first.getByRole("group", { name: /^Typical monthly / });
    const compare = first.getByRole("button", { name: /^Compare / });
    const details = first.getByRole("button", { name: /^Show .* details$/ });
    const step = "Build opens on the first project action";
    await test.step(step, async () => {
      await expect(review.first()).toBeFocused();
      await test.info().attach(`repair-proof:${step}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await move(0, 1);
    const maxSize = first.getByRole("button", {
      name: "Use max size for Solar",
      exact: true,
    });
    await expect(maxSize).toBeFocused();
    await move(0, 1);
    await expect(chart).toBeFocused();
    await expect(chart).toHaveCSS("outline-style", "solid");
    await inspectBuildChartEndpoints(chart, first, info);
    await move(-1, 0);
    await expect(chart.getByRole("status")).toContainText("Nov:");
    await move(1, 0);
    await expect(chart.getByRole("status")).toContainText("Dec:");
    await expect(chart).toBeFocused();
    const cost = first.getByRole("button", {
      name: "What is build cost?",
      exact: true,
    });
    const time = first.getByRole("button", {
      name: "What is build time?",
      exact: true,
    });
    const helpStep =
      "Build reaches both metric help buttons from the output chart";
    await test.step(helpStep, async () => {
      await move(0, 1);
      await expect(cost).toBeFocused();
      await move(0, 1);
      await expect(time).toBeFocused();
      await info.attach(`repair-proof:${helpStep}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await move(0, 1);
    await expect(compare).toBeFocused();
    const slider = build.getByRole("slider", { name: "Generator capacity" });
    const capacity = await slider.inputValue();
    await move(-1, 0);
    await expect(details).toBeFocused();
    await move(1, 0);
    await expect(compare).toBeFocused();
    await press("right");
    await expect(slider).toHaveValue(String(Number(capacity) + 1));
    await expect(compare).toBeFocused();
    await press("left");
    await expect(slider).toHaveValue(capacity);
    await move(0, 1);
    await expect(review.nth(1)).toBeFocused();
    await move(0, -1);
    await expect(compare).toBeFocused();
    await move(0, -1);
    await expect(time).toBeFocused();
    await move(0, -1);
    await expect(cost).toBeFocused();
    await move(0, -1);
    await expect(chart).toBeFocused();
    await expectBuildChartFocusClearance(chart);
    await move(0, -1);
    await expect(maxSize).toBeFocused();
    await move(0, -1);
    await expect(review.first()).toBeFocused();
    await move(0, -1);
    await expect(
      build.getByRole("combobox", { name: "Sort facilities" }),
    ).toBeFocused();
    await move(-1, 0);
    await expect(slider).toBeFocused();
    await expect(build.locator(".MuiSlider-thumb:focus-within")).toHaveCSS(
      "outline-style",
      "solid",
    );
    await press("right");
    await expect(slider).toHaveValue(String(Number(capacity) + 1));
    await move(0, -1);
    await expect(build.getByRole("tab", { name: "Generators" })).toBeFocused();
    await move(1, 0);
    const storage = build.getByRole("tab", { name: "Storage" });
    await expect(storage).toBeFocused();
    await press("confirm");
    await expect(storage).toHaveAttribute("aria-selected", "true");
    await expect(
      build.getByRole("slider", { name: "Storage capacity" }),
    ).toBeVisible();
    await expect(
      build.getByText("Set energy capacity in MWh.", { exact: false }),
    ).toHaveCount(0);
  },
);

test(
  "TV couch aims on the map and navigates Build, Programs and Insights",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch, { seed: 314159 });
    const seat = couch.seats.get("local-p1")!.page;
    const input = (action: DesktopInputAction) =>
      couch.input({ "101": [action] });
    const stick = (which: "leftStick" | "rightStick", x: number, y: number) =>
      couch.input({}, [], { "101": { sticks: { [which]: { x, y } } } });
    const viewport = seat.locator(".territoryMapViewport");
    const cameraX = () =>
      viewport.evaluate(
        (element: HTMLElement) =>
          -parseFloat(element.style.getPropertyValue("--map-weather-offset-x")),
      );
    const hovered = seat.locator('[data-controller-hovered="true"]');
    const inspector = seat.locator(".tileWorkspaceInspector");

    await input("back");
    await expect(page.getByRole("dialog", { name: "Game menu" })).toHaveCount(
      0,
    );
    const start = await cameraX();
    await stick("rightStick", 1, 0);
    await expect.poll(cameraX).toBeCloseTo(start + 64);
    await stick("rightStick", -0.3, 0);
    await expect.poll(cameraX).toBeCloseTo(start + 44.8);
    await stick("leftStick", -0.3, 0);
    await expect.poll(cameraX).toBeCloseTo(start + 25.6);
    await expect(hovered).toHaveCount(1);
    const beforeDpad = await hovered.getAttribute("data-map-target");
    await input("right");
    await expect(hovered).not.toHaveAttribute("data-map-target", beforeDpad!);
    await expect.poll(cameraX).toBeGreaterThan(start + 25.6);
    await input("confirm");
    await expect(inspector).toBeVisible();
    await input("back");
    await expect(inspector).toBeHidden();

    const connection = seat.locator('button[data-purchasable="true"]').first();
    await expect(connection).toBeVisible();
    const connectionKey = await connection.getAttribute("data-map-target");
    await connection.focus();
    await input("confirm");
    const connect = inspector.getByRole("button", { name: /^Connect \(/ });
    await expect(connect).toBeFocused();
    await input("confirm");
    await expect(
      seat.locator(`[data-map-target="${connectionKey}"]`),
    ).toHaveAttribute("data-owned", "true");
    await input("back");
    await expect(inspector).toBeHidden();

    // Fleet is first on the dock, followed by Build.
    await input("nextPane");
    await expect(
      seat.getByRole("region", { name: "Fleet", exact: true }),
    ).toBeVisible();
    await input("nextPane");
    const build = seat.getByRole("region", { name: "Build", exact: true });
    await expect(
      build.getByRole("tab", { name: "Generators" }),
    ).toHaveAttribute("aria-selected", "true");
    await stick("leftStick", 0, 1);
    await expect(build.locator(":focus")).toHaveCount(1);
    await expect(build.locator(".gameToolTitle")).not.toBeFocused();
    await input("nextPane");
    await expect(build.getByRole("tab", { name: "Storage" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const slider = build.getByRole("slider");
    const storage = build.getByRole("tab", { name: "Storage" });
    await expect(storage).toBeFocused();
    const capacity = Number(await slider.inputValue());
    await input("right");
    await expect(slider).toHaveValue(String(capacity + 1));
    await expect(storage).toBeFocused();
    await input("previousPane");
    await expect(
      build.getByRole("tab", { name: "Generators" }),
    ).toHaveAttribute("aria-selected", "true");

    await input("previousPane");
    await input("nextPane");
    await input("nextPane");
    await input("nextPane");
    await expect(
      seat.getByRole("region", { name: "Agreements", exact: true }),
    ).toBeVisible();
    await input("nextPane");
    const programs = seat.getByRole("region", {
      name: "Programs",
      exact: true,
    });
    await expect(programs).toBeVisible();
    await stick("leftStick", 0, 1);
    await expect(programs.locator(".gameToolBody :focus")).toHaveCount(1);

    await input("nextPane");
    const insights = seat.getByRole("region", {
      name: "Insights",
      exact: true,
    });
    const scroll = insights.locator(".insights .scrollable");
    await expect(insights.locator(".insightsTrack").first()).toBeVisible();
    await expect
      .poll(() =>
        scroll.evaluate(
          (element) => element.scrollHeight > element.clientHeight,
        ),
      )
      .toBe(true);
    const beforeScroll = await cameraX();
    await stick("rightStick", 0, 1);
    await expect
      .poll(() => scroll.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    expect(await cameraX()).toBe(beforeScroll);

    const chart = insights.locator(
      '.accessibleChart > [role="img"][tabindex="0"]',
    );
    for (
      let row = 0;
      row < 15 && !(await chart.and(insights.locator(":focus")).count());
      row++
    ) {
      await couch.input({});
      await stick("leftStick", 0, 1);
    }
    await expect(chart.and(insights.locator(":focus"))).toHaveCount(1);
    const reading = chart
      .and(insights.locator(":focus"))
      .locator("..")
      .getByRole("status");
    await stick("leftStick", 1, 0);
    await expect(reading).not.toBeEmpty();
    const nextReading = await reading.textContent();
    await stick("leftStick", -1, 0);
    await expect(reading).not.toHaveText(nextReading!);

    for (let step = 0; step < 12; step++) await stick("rightStick", 0, 1);
    const position = await scroll.evaluate((element) => element.scrollTop);
    expect(position).toBeGreaterThan(0);
    await input("previousPane");
    await expect(programs).toBeVisible();
    await input("nextPane");
    await expect(insights.locator(".insightsTrack").first()).toBeVisible();
    await expect
      .poll(() => scroll.evaluate((element) => element.scrollTop))
      .toBe(position);
  },
);

async function useShortfallFixture(
  page: Page,
  {
    seed,
    durationMonths = 120,
    gasPeakW = 250_000_000,
  }: { seed?: number; durationMonths?: number; gasPeakW?: number },
) {
  // Gameplay journeys need a controlled shortage when Coal pauses. Substitute this opening
  // at the worker boundary, and run the production world, coordinator and seat renderers.
  await page.addInitScript(
    ({ fixtureSeed, durationMonths, gasPeakW }) => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...args: []) {
        if (
          message.kind === "create" &&
          message.seats?.[0]?.id === "local-p1"
        ) {
          const scenario = message.spec.customScenario;
          message = {
            ...message,
            spec: {
              ...message.spec,
              customScenario: {
                ...scenario,
                coopSetupMode: "custom",
                seed: fixtureSeed ?? scenario.seed,
                durationMonths,
                facilities: [
                  {
                    name: "Natural Gas CC",
                    fuel: "Natural Gas",
                    peakW: gasPeakW,
                  },
                  { name: "Coal", fuel: "Coal", peakW: 500000000 },
                ],
              },
            },
          };
        }
        return post.call(this, message, ...args);
      };
    },
    { fixtureSeed: seed, durationMonths, gasPeakW },
  );
}

for (const nativeBindings of [false, true]) {
  test(
    `TV couch startup waits for delayed P2 navigation (native bindings=${nativeBindings})`,
    { tag: "@tv-behavior" },
    async ({ context, page }, info) => {
      const couch = nativeBindings
        ? await createCouchFixture(context, page, { nativeBindings: true })
        : await createCouchFixture(context, page);
      let documentReleased = false;
      let releaseDocument!: () => void;
      const heldDocument = new Promise<void>((resolve) => {
        releaseDocument = resolve;
      });
      let releaseTimer: ReturnType<typeof setTimeout> | undefined;
      await context.route(/\?couchSeat=local-p2&generation=/, async (route) => {
        // Fault injection only: make the real second-seat document slower than
        // the map-size poll. Startup must await readiness, not an assumed delay.
        releaseTimer = setTimeout(() => {
          documentReleased = true;
          releaseDocument();
        }, 1000);
        await heldDocument;
        await route.continue();
      });
      try {
        await startCouch(page, couch);
        const openReplies = await couch.settledNativeRequests("open");
        await info.attach("startup-readiness", {
          body: JSON.stringify({
            documentReleased,
            openReplies,
            seats: [...couch.seats].map(([id, route]) => ({
              id,
              generation: route.generation,
              url: route.page.url(),
            })),
          }),
          contentType: "application/json",
        });
        expect(documentReleased).toBe(true);
        expect(openReplies).toBe(1);
        const p1 = couch.seats.get("local-p1")!.page;
        const p2 = couch.seats.get("local-p2")!.page;
        await couch.input({ "101": ["menu"] });
        const menu = page.getByRole("dialog", {
          name: "Game menu",
          exact: true,
        });
        await expect(menu).toBeVisible();
        await menu
          .getByRole("button", { name: "Return to game", exact: true })
          .click();
        await expect(menu).toHaveCount(0);
        await couch.input({ "202": ["build"] });
        await expect(
          p2.getByRole("region", { name: "Build", exact: true }),
        ).toBeVisible();
        await expect(
          p1.getByRole("region", { name: "Build", exact: true }),
        ).toHaveCount(0);
      } finally {
        clearTimeout(releaseTimer);
        releaseDocument();
        await context.unrouteAll({ behavior: "wait" });
      }
    },
  );
}

const speedControls = (seat: Page | Frame) =>
  seat.getByRole("group", { name: "your game speed", exact: true });
const clock = (seat: Page | Frame) =>
  // The global overlay hides embedded player views. Read their rendered clock
  // state while all interaction queries remain visible-only.
  seat.getByRole("group", {
    name: "your game speed",
    exact: true,
    includeHidden: true,
  });
async function runNormally(...seats: (Page | Frame)[]) {
  for (const seat of seats)
    await speedControls(seat)
      .getByRole("button", { name: "normal speed", exact: true })
      .click();
  await Promise.all(
    seats.map((seat) =>
      expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL"),
    ),
  );
}
async function renderedFontSize(element: Locator) {
  return element.evaluate((node) =>
    parseFloat(getComputedStyle(node).fontSize),
  );
}

async function expectCompanyMoneyRow(seat: Page | Frame) {
  const geometry = await seat.locator(".gameBalance").evaluate((balance) => {
    const cash = balance
      .querySelector(".gameStatusValue")!
      .getBoundingClientRect();
    const profit = balance
      .querySelector(".gameMonthlyProfit")!
      .getBoundingClientRect();
    return {
      cash: {
        left: cash.left,
        right: cash.right,
        top: cash.top,
        bottom: cash.bottom,
      },
      profit: {
        left: profit.left,
        right: profit.right,
        top: profit.top,
        bottom: profit.bottom,
      },
    };
  });
  expect
    .soft(geometry.profit.left, "profit sits beside company cash")
    .toBeGreaterThan(geometry.cash.right);
  expect
    .soft(
      Math.min(geometry.cash.bottom, geometry.profit.bottom) -
        Math.max(geometry.cash.top, geometry.profit.top),
      "cash and monthly profit share one row",
    )
    .toBeGreaterThan(0);
}

async function expectSettingsClearance(globalSettings: Locator) {
  const back = globalSettings.getByRole("button", {
    name: "Back",
    exact: true,
  });
  const credits = globalSettings.getByRole("button", {
    name: "Credits and licenses",
    exact: true,
  });
  const footer = globalSettings.getByRole("complementary", {
    name: "Controller controls",
    exact: true,
  });
  await credits.scrollIntoViewIfNeeded();
  await expect(back).toBeInViewport();
  await expect(credits).toBeInViewport();
  await expect
    .poll(
      async () => {
        const [header, bottomControl, legend] = await Promise.all([
          back.boundingBox(),
          credits.boundingBox(),
          footer.boundingBox(),
        ]);
        return header && bottomControl && legend
          ? Math.max(
              header.y + header.height,
              bottomControl.y + bottomControl.height,
            ) - legend.y
          : Infinity;
      },
      {
        message:
          "normal Settings header and scroll controls stay above Controls",
      },
    )
    .toBeLessThanOrEqual(0);
  await globalSettings
    .getByRole("group", { name: "Graphics quality", exact: true })
    .getByRole("button", { pressed: true })
    .scrollIntoViewIfNeeded();
}

async function expectSharedSettings(globalSettings: Locator) {
  await expect(
    globalSettings.getByRole("heading", { name: "Settings", exact: true }),
  ).toHaveCount(1);
  await expect(
    globalSettings.getByRole("heading", {
      name: /Utility|TV session settings/,
    }),
  ).toHaveCount(0);
  await expect(
    globalSettings.getByRole("button", {
      name: "Return to all companies",
      exact: true,
    }),
  ).toHaveCount(0);
  const controls = globalSettings.getByRole("complementary", {
    name: "Controller controls",
    exact: true,
  });
  await expect(controls.locator("strong")).toHaveText("Controls");
  await expect(controls).not.toContainText(/P[12]|Utility/);
}

async function expectSharedMenu(page: Page, menu: Locator) {
  await expect(menu).toBeVisible();
  for (const name of ["Return to game", "Manual", "Settings", "Main menu"])
    await expect(menu.getByRole("button", { name, exact: true })).toBeVisible();
  const controls = menu.getByRole("complementary", {
    name: "Controller controls",
    exact: true,
  });
  await expect(controls.locator("strong")).toHaveText("Controls");
  await expect(controls).not.toContainText(/P[12]|Utility/);
  const bounds = await menu.boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds).not.toBeNull();
  expect(
    Math.abs(bounds!.x + bounds!.width / 2 - viewport.width / 2),
  ).toBeLessThan(2);
  expect(
    Math.abs(bounds!.y + bounds!.height / 2 - viewport.height / 2),
  ).toBeLessThan(viewport.height * 0.15);
  const backdropAlpha = await menu.evaluate((dialog) => {
    const backdrop = dialog
      .closest(".MuiModal-root")!
      .querySelector(".MuiBackdrop-root")!;
    const color = getComputedStyle(backdrop).backgroundColor;
    return color.startsWith("rgba(")
      ? Number(color.split(",").at(-1)!.replace(")", ""))
      : 1;
  });
  expect(backdropAlpha).toBeGreaterThan(0);
  expect(backdropAlpha).toBeLessThan(1);
  await expect(controls).toHaveCSS("opacity", "1");
  const focused = menu.getByRole("button", {
    name: "Return to game",
    exact: true,
  });
  await focused.focus();
  await expect(focused).toBeFocused();
  const expectedColor = await focused.evaluate((button) => {
    const probe = document.createElement("span");
    probe.style.color = getComputedStyle(button).getPropertyValue(
      "--interactive-contrast",
    );
    button.appendChild(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return expected;
  });
  await expect(focused).toHaveCSS("color", expectedColor);
}

async function expectSharedCaptionSize(
  page: Page,
  seat: Page | Frame,
  zoom: number,
) {
  await expect
    .poll(
      async () => {
        const status = seat.locator(".gridHealth").first();
        const namedStatus = status.locator(".gridStatusNow");
        const reserveFont = await renderedFontSize(
          // The current quantity shares the global caption ramp at every pane width.
          (await namedStatus.count()) ? namedStatus.first() : status,
        );
        const fonts = await Promise.all([
          renderedFontSize(page.locator(".couchCalendar .gameStatusValue")),
          renderedFontSize(page.locator(".missionSummaryMonths > span")),
        ]);
        return Math.max(
          ...fonts.map((font) => Math.abs(font - reserveFont * zoom)),
        );
      },
      {
        message: "shared date/months matches physical reserve-label font",
      },
    )
    .toBeLessThan(0.5);
}

async function expectPlayersPainted(page: Page) {
  for (const id of ["local-p1", "local-p2"]) {
    const snapshot = page.locator(`[data-couch-backdrop-seat="${id}"]`);
    await expect(
      snapshot,
      `${id} remains painted beneath the shared overlay`,
    ).toBeVisible();
    await expect
      .poll(() =>
        snapshot.evaluate(
          (image) =>
            (image as HTMLImageElement).complete &&
            (image as HTMLImageElement).naturalWidth > 0,
        ),
      )
      .toBe(true);
    // Native views hide only after the shell has decoded the real seat captures.
    await expect(page.locator(`#couch-fixture-${id}`)).toBeHidden();
    const nativeBounds = await page
      .locator(`#couch-fixture-${id}`)
      .evaluate((frame) => {
        const rect = frame.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
    const paintedBounds = await snapshot.boundingBox();
    expect(paintedBounds).not.toBeNull();
    for (const key of ["x", "y", "width", "height"] as const)
      expect(paintedBounds![key]).toBeCloseTo(nativeBounds[key], 0);
  }
}

async function pointerTarget(page: Page, seat: Frame, button: Locator) {
  const seatId = await seat.locator("html").getAttribute("data-couch-seat");
  const bounds = await button.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  const frame = await page
    .locator(`#couch-fixture-${seatId}`)
    .evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        zoom: new DOMMatrix(getComputedStyle(node).transform).a,
      };
    });
  // Observe the real event target, including when the coordinator would reject
  // its command. The global overlay must intercept the pointer before the pane.
  await button.evaluate((target) =>
    target.addEventListener(
      "click",
      () => {
        document.documentElement.dataset.couchPointerLeak = "true";
      },
      { once: true },
    ),
  );
  await page.mouse.click(
    frame.x + (bounds.x + bounds.width / 2) * frame.zoom,
    frame.y + (bounds.y + bounds.height / 2) * frame.zoom,
  );
  await expect(seat.locator("html")).not.toHaveAttribute(
    "data-couch-pointer-leak",
    "true",
  );
}

async function expectSeatChromeRemoved(seat: Page | Frame) {
  await expect(seat.locator(".couchIdentity")).toHaveCount(0);
  await expect(seat.locator(".gameMenuButton")).toHaveCount(0);
  await expect(seat.locator("#yearProgressBar")).toHaveCount(0);
  await expect(seat.locator(".missionSummary")).toHaveCount(0);
  await expect(seat.locator(".controllerHints")).toHaveCount(0);
  await expect(seat.locator(".gameDockLabel")).toHaveCount(0);
  await expect(speedControls(seat)).toBeVisible();
  await expect(
    seat.locator("#appbar").getByRole("group", {
      name: "your game speed",
      exact: true,
    }),
  ).toHaveCount(1);
  for (const name of ["Build", "Programs", "Insights", "Events", "Scenario"])
    await expect(seat.getByRole("button", { name, exact: true })).toBeVisible();
}

for (const purchase of [
  { megawatts: 20, seed: 1, project: "tv-1080-light" }, // Fits every opening terrain, including mountains.
  { megawatts: 50, seed: 4242, project: "tv-1080-dark" }, // Both companies and the second review have room for 50 MW.
]) {
  test(`TV couch companies keep independent dialogs and purchases through atomic save and resume (${purchase.megawatts} MW)`, async ({
    context,
    page,
  }, info) => {
    await checkCouchPurchases(context, page, info, purchase, "resume");
  });

  test(`TV couch companies can review another purchase beside a live forecast after Settings (${purchase.megawatts} MW)`, async ({
    context,
    page,
  }, info) => {
    await checkCouchPurchases(context, page, info, purchase, "review");
  });
}

async function checkCouchPurchases(
  context: BrowserContext,
  page: Page,
  info: TestInfo,
  {
    megawatts,
    seed,
    project,
  }: { megawatts: number; seed: number; project: string },
  journey: "resume" | "review",
) {
  test.skip(info.project.name !== project, "One palette per purchase size");
  const couch = await createCouchFixture(context, page, {
    nativeBindings: true,
    // Separate pages need the same emulated motion preference as the shell.
    reduceSeatMotion: true,
  });
  await startCouch(page, couch, { seed });
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  await Promise.all(
    [p1, p2].map(async (seat) => {
      await expect(seat.locator("#appbar:visible")).toBeVisible();
      await expect(seat.locator(".gameStage")).toHaveAttribute(
        "data-layout",
        "map",
      );
    }),
  );
  await expect(page.locator(".appFrameBody")).toBeHidden();
  await expect(speedControls(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "menu", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("#yearProgressBar")).toHaveCount(1);
  await expect(page.locator(".missionSummary")).toBeVisible();
  await Promise.all([expectSeatChromeRemoved(p1), expectSeatChromeRemoved(p2)]);
  // These seats have separate pages and pointers. Submit both choices before
  // checking the effective speed in either seat.
  await Promise.all(
    [p1, p2].map((seat) =>
      speedControls(seat)
        .getByRole("button", { name: "normal speed", exact: true })
        .click(),
    ),
  );
  await Promise.all(
    [p1, p2].map((seat) =>
      expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL"),
    ),
  );
  await expect.poll(() => couch.checkpoint()?.grids.length).toBe(2);
  const originalCounts = couch
    .checkpoint()!
    .grids.map((grid) => grid.facilities.length);
  // A construction review names the current month's prices and rates, and the host rejects a
  // review that trails the shared clock across a month rollover. Hold the clock while both
  // companies buy, so this journey checks independent dialogs and not how far a seat's view lags.
  await couch.input({ "101": ["pause"] });
  await Promise.all(
    [p1, p2].map((seat) =>
      expect(clock(seat)).toHaveAttribute("data-active-speed", "PAUSED"),
    ),
  );
  await couch.input({ "101": ["build"], "202": ["build"] });
  const build1 = p1.getByRole("region", { name: "Build", exact: true });
  const build2 = p2.getByRole("region", { name: "Build", exact: true });
  await Promise.all([
    expect(build1).toBeVisible(),
    expect(build2).toBeVisible(),
  ]);
  const solarSize = String(wToSliderTick(megawatts * 1e6));
  const capacity = (build: Locator) =>
    build.getByRole("slider", { name: "Generator capacity" });
  await Promise.all([
    capacity(build1).fill(solarSize),
    capacity(build2).fill(solarSize),
  ]);
  const review1 = build1.getByRole("button", {
    name: "Select site for Solar",
    exact: true,
  });
  const review2 = build2.getByRole("button", {
    name: "Select site for Solar",
    exact: true,
  });
  await Promise.all([
    expect(review1).toBeEnabled(),
    expect(review2).toBeEnabled(),
  ]);
  // Each document retains its own real focus; both devices confirm in the same sample.
  await review1.focus();
  await review2.focus();
  await couch.input({ "101": ["confirm"], "202": ["confirm"] });
  const purchase1 = p1.getByRole("dialog", {
    name: `${megawatts}MW Solar`,
  });
  const purchase2 = p2.getByRole("dialog", {
    name: `${megawatts}MW Solar`,
  });
  await Promise.all([
    expect(purchase1).toBeVisible(),
    expect(purchase2).toBeVisible(),
  ]);
  await test.step("the right stick can aim while choosing a build site", async () => {
    await expect(
      purchase1.getByText("Choose a highlighted site."),
    ).toBeVisible();
    await expect(
      purchase2.getByText("Choose a highlighted site."),
    ).toBeVisible();
    const hoveredSite = '[data-map-target][data-controller-hovered="true"]';
    await couch.input({ "101": ["panRight"] });
    await expect(p1.locator(hoveredSite)).toHaveCount(1);
    await expect(p2.locator(hoveredSite)).toHaveCount(0);
    await expect(p1.locator(".territoryMapViewport")).toBeFocused();
    await couch.input({ "202": ["panLeft"] });
    await expect(p2.locator(hoveredSite)).toHaveCount(1);
    await expect(p2.locator(".territoryMapViewport")).toBeFocused();
    await info.attach(
      "repair-proof:the right stick can aim while choosing a build site",
      {
        body: "passed",
        contentType: "text/plain",
      },
    );
  });
  await p1.locator('[data-project-site="owned"]').first().press("Enter");
  const game = (await readCouchRoomView(p2))!.game!;
  if (megawatts === 20) {
    // Start away from P2's land to cover a connection outside the mounted map.
    const west = multiplayerTerritoryTiles(game)
      .filter(({ r }) => r === 0)
      .sort((a, b) => a.q - b.q)[0];
    // Two 5/8-width drags cover the same ground as five quarter-width drags.
    const edge = await panToTerritoryMapTile(p2, west, territorialMap(p2), {
      wideDrag: true,
    });
    await expect(edge).toBeAttached();
    // Far tiles are sites too now, so check that the neighbor picked below is unmounted.
    const plot = solarConnectionPlot(game, megawatts * 1e6);
    await expect(p2.locator(`[data-map-target="${plot.id}"]`)).toHaveCount(0);
  }
  const adjacent = await solarConnectionTarget(p2, game, megawatts * 1e6);
  const adjacentId = await adjacent.getAttribute("data-map-target");
  await adjacent.press("Enter");
  await expect(
    purchase2.getByRole("table", { name: "Cash and loan comparison" }),
  ).toBeVisible();
  await expect(purchase2).toHaveAccessibleName(
    `${megawatts}MW Solar + Connection`,
  );
  const combined = purchase2.getByRole("button", { name: "Loan", exact: true });
  await purchase1.getByRole("button", { name: "Loan", exact: true }).focus();
  await combined.focus();
  await couch.input({ "101": ["confirm"] });
  await expect(purchase1).toHaveCount(0);
  await expect(purchase2).toBeVisible();
  await expect(combined).toBeFocused();
  await couch.input({ "202": ["confirm"] });
  await expect(purchase2).toHaveCount(0);
  const gameMenu = page.getByRole("dialog", { name: "Game menu", exact: true });
  // The worker checkpoints every ten seconds. Keep checking the paid site
  // from the moment P2 finishes, while the players open the shared menu.
  // Both must finish before continuing to Settings or saving.
  const openMenuWithForecast = async () => {
    await expect(build1).toHaveCount(0);
    await expect(build2).toHaveCount(0);
    await p2.getByRole("button", { name: "Insights", exact: true }).click();
    await expect(
      p2.getByRole("region", { name: "Insights", exact: true }),
    ).toBeVisible();
    // Clear P1's pause vote. P2 is still at Normal; clicking its already-selected
    // speed delays the menu while the forecast is running.
    await couch.input({ "101": ["pause"] });
    await Promise.all(
      [p1, p2].map((seat) =>
        expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL"),
      ),
    );
    await test.step("simultaneous Menu presses open one shared menu", async () => {
      await couch.input({ "101": ["menu"], "202": ["menu"] });
      await expectSharedMenu(page, gameMenu);
      await info.attach(
        "repair-proof:simultaneous Menu presses open one shared menu",
        {
          body: "passed",
          contentType: "text/plain",
        },
      );
    });
    await Promise.all(
      [p1, p2].map((seat) =>
        expect(clock(seat)).toHaveAttribute("data-active-speed", "PAUSED"),
      ),
    );
  };
  await Promise.all([
    expect
      .poll(() => {
        const second = couch.checkpoint()?.grids[1];
        const claim = second?.multiplayer?.territorial?.claims.find(
          ({ tileId }) => tileId === adjacentId,
        );
        return (
          !!claim?.price &&
          second!.facilities.some(
            ({ name, tileId }) => name === "Solar" && tileId === adjacentId,
          )
        );
      })
      .toBe(true),
    openMenuWithForecast(),
  ]);
  const forecast = p2.locator(".insights:visible .uplot").first();
  await expect(forecast).toBeVisible();
  await expect(
    page.getByRole("complementary", {
      name: "Controller controls",
      exact: true,
    }),
  ).toBeVisible();

  await expect(
    page
      .getByRole("complementary", {
        name: "Controller controls",
        exact: true,
      })
      .getByRole("img", { name: /^(RT|R2)$/ }),
  ).toBeVisible();
  // Both journeys reach the shared menu with the same paid sites. Resume
  // directly from here so a second Build review cannot consume its deadline.
  if (journey === "resume")
    return saveAndResumePurchases(
      page,
      couch,
      gameMenu,
      p1,
      p2,
      originalCounts,
    );

  await couch.input({ "202": ["down"] });
  await expect(
    gameMenu.getByRole("button", { name: "Manual", exact: true }),
  ).toBeFocused();
  await couch.input({ "202": ["down"] });
  await expect(
    gameMenu.getByRole("button", { name: "Settings", exact: true }),
  ).toBeFocused();
  await couch.input({ "202": ["confirm"] });

  const globalSettings = page.getByRole("dialog", {
    name: "Settings",
    exact: true,
  });
  await expectSharedSettings(globalSettings);
  await expect(
    globalSettings.getByRole("heading", {
      name: "Settings",
      exact: true,
    }),
  ).toBeVisible();
  await p2.evaluate(() =>
    window.electrifyCouch!.post({
      kind: "global-settings",
      requestId: "p2-settings",
    }),
  );
  // Shared settings remain one dialog while both companies' gameplay controls are gated.
  await couch.input({ "202": ["build"] });
  await expect(
    globalSettings.getByRole("heading", {
      name: "Settings",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    p2.getByRole("region", { name: "Build", exact: true }),
  ).toHaveCount(0);
  await globalSettings
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await expect(globalSettings).toHaveCount(0);
  await Promise.all([
    expect(purchase1).toHaveCount(0),
    expect(
      p2.getByRole("region", { name: "Insights", exact: true }),
    ).toBeVisible(),
    expect(
      p1.getByRole("region", { name: "Insights", exact: true }),
    ).toHaveCount(0),
    expect(forecast).toBeVisible(),
  ]);
  // A purchase review remains usable while the partner's real forecast/chart is open.
  await couch.input({ "101": ["build"] });
  await Promise.all([
    expect(capacity(build1)).toHaveValue(solarSize),
    expect(review1).toBeEnabled(),
    // Reopening Build with the controller restores focus to the Solar review.
    expect(review1).toBeFocused(),
  ]);
  await couch.input({ "101": ["confirm"] });
  await Promise.all([
    expect(purchase1).toBeVisible(),
    expect(
      p2.getByRole("region", { name: "Insights", exact: true }),
    ).toBeVisible(),
  ]);
  if (megawatts === 50 && process.env.REVIEW_SCREENSHOT_DIR) {
    // A toast can expire during a click. Hide it only in the capture and leave both seats intact.
    for (const [id, seat] of [
      ["p1", p1],
      ["p2", p2],
    ] as const) {
      await seat.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `couch-${id}-${info.project.name}.png`,
        ),
        animations: "disabled",
        style: ".snackbar { visibility: hidden !important; }",
      });
    }
  }
  await couch.input({ "101": ["back"] });
  await expect(purchase1).toHaveCount(0);
  await couch.input({ "101": ["menu"] });
  await expect(
    gameMenu.getByRole("button", { name: "Return to game", exact: true }),
  ).toBeFocused();
}

async function saveAndResumePurchases(
  page: Page,
  couch: CouchFixture<Page>,
  gameMenu: Locator,
  p1: Page,
  p2: Page,
  originalCounts: number[],
) {
  const quit = gameMenu.getByRole("button", { name: "Main menu", exact: true });
  await couch.input({ "202": ["up"] });
  await expect(quit).toBeFocused();
  await couch.input({ "202": ["confirm"] });
  const saveDialog = page.getByRole("dialog", {
    name: "Save & Quit for everyone?",
    exact: true,
  });
  const save = saveDialog.getByRole("button", {
    name: "Save & Quit",
    exact: true,
  });
  await expect(saveDialog).toContainText("Bolt wants to end this TV session");
  await expect(save).toBeEnabled();
  couch.setSaveFailure(true);
  const previousSave = couch.checkpoint();
  await page.evaluate(() => {
    const confirms: string[] = [];
    Object.defineProperty(window, "__couchSaveConfirms", { value: confirms });
    window.addEventListener("couchControllerInput", (event) => {
      const { id, actions } = (
        event as CustomEvent<{ id: string; actions: string[] }>
      ).detail;
      if (actions.includes("confirm")) confirms.push(id);
    });
  });
  const routedConfirms = () =>
    page.evaluate(
      () =>
        (window as Window & { __couchSaveConfirms?: string[] })
          .__couchSaveConfirms,
    );
  await save.focus();
  await couch.input({ "101": ["confirm"] });
  expect(await routedConfirms()).toEqual([]);
  await couch.input({ "202": ["confirm"] });
  expect(await routedConfirms()).toEqual(["202"]);
  await expect(saveDialog.getByRole("alert")).toContainText(
    "Fixture local storage is full",
  );
  await expect(save).toBeEnabled();
  expect(couch.checkpoint()).toBe(previousSave);
  expect(couch.seats.get("local-p1")?.page).toBe(p1);
  expect(couch.seats.get("local-p2")?.page).toBe(p2);

  couch.setSaveFailure(false);
  await save.click();
  await expect.poll(() => couch.seats.size).toBe(0);
  const complete = couch.checkpoint()!;
  expect(complete.grids.map((grid) => grid.facilities.length)).toEqual(
    originalCounts.map((count) => count + 1),
  );
  expect(complete.edges).toHaveLength(1);
  expect(Object.keys(complete.receipts)).toEqual(
    expect.arrayContaining(["local-p1", "local-p2"]),
  );
  await page.getByRole("button", { name: "Local Co-op", exact: true }).click();
  await page.getByRole("button", { name: "Load multiplayer save" }).click();
  await page.getByRole("button", { name: /^Resume Local campaign/ }).click();
  const reconnect = page.getByRole("dialog", {
    name: "Local Co-op",
    exact: true,
  });
  await expect(reconnect.getByText("Sunburst")).toBeVisible();
  await expect(reconnect.getByText("Bolt")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Review saved game", exact: true }),
  ).toBeDisabled();
  await couch.input({ "101": ["confirm"], "202": ["confirm"] });
  await expect(
    page.getByText("Controller joined", { exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Review saved game", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Review saved game", exact: true })
    .click();
  await couch.input({ "101": ["confirm"], "202": ["confirm"] });
  await expect.poll(() => couch.seats.size).toBe(2);
  await expect.poll(() => couch.checkpoint()?.epoch).not.toBe(complete.epoch);
  expect(
    couch.checkpoint()!.grids.map((grid) => grid.facilities.length),
  ).toEqual(complete.grids.map((grid) => grid.facilities.length));
}

test("TV couch pauses across focus and sleep and resumes the same seats", async ({
  context,
  page,
}, info) => {
  test.skip(info.project.name !== "tv-1080-light", "Shared lifecycle journey");
  const couch = await createCouchFixture(context, page, {
    nativeBindings: true,
  });
  await startCouch(page, couch, { seed: 1 });
  const seatPages = [...couch.seats.values()].map((seat) => seat.page);
  const topology = couch.nativeEvidence().topology;
  // Each seat has its own page and pointer. Wait for both players' clicks
  // together before checking the speed reported by each seat.
  const chooseSpeed = (name: "slow speed" | "normal speed") =>
    Promise.all(
      seatPages.map((seat) =>
        speedControls(seat).getByRole("button", { name, exact: true }).click(),
      ),
    );
  const views = () => Promise.all(seatPages.map(readCouchClock));
  const clock = async () => (await views()).map((view) => view.speed);
  await chooseSpeed("slow speed");
  await expect.poll(clock).toEqual(["SLOW", "SLOW"]);
  const epoch = (await views())[0]?.epoch;
  const focus = (focused: boolean) =>
    page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent("couchGameFocus", { detail }));
    }, focused);
  const power = (
    phase: "suspended" | "resuming" | "awake",
    generation: number,
  ) =>
    page.evaluate(
      (detail) => {
        window.dispatchEvent(new CustomEvent("couchPowerState", { detail }));
      },
      { phase, generation },
    );

  await focus(false);
  await expect.poll(clock).toEqual(["PAUSED", "PAUSED"]);
  const minutes = (await views()).map((view) => view.minute);
  await power("suspended", 1);
  await focus(true);
  await power("resuming", 2);
  await expect
    .poll(async () => (await views()).map((view) => view.reason))
    .toEqual(["System sleeping or resuming", "System sleeping or resuming"]);
  expect((await views()).map((view) => view.minute)).toEqual(minutes);

  await power("awake", 2);
  await expect.poll(clock).toEqual(["SLOW", "SLOW"]);
  expect((await views()).map((view) => view.epoch)).toEqual([epoch, epoch]);
  expect(couch.nativeEvidence().topology).toEqual(topology);
  await chooseSpeed("normal speed");
  await expect.poll(clock).toEqual(["NORMAL", "NORMAL"]);
});

test("TV couch tile connections open trade instantly during grid setup", async ({
  context,
  page,
}, info) => {
  test.skip(info.project.name !== "tv-1080-light", "Opening intertie journey");
  const couch = await createCouchFixture(context, page, {
    nativeBindings: true,
  });
  await startCouch(page, couch, { seed: 1, buildStartingGrid: true });
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  const readP1 = () => readCouchRoomView(p1).then((view) => view!.game!);
  await expect(
    p1.getByRole("button", { name: "Ready?", exact: true }),
  ).toBeVisible();
  const minute = (await readP1()).date.minute;
  await claimToPeerBorder(p1, "local-p2", readP1);
  const connected = await readP1();
  const upgrade = multiplayerClaimQuotes(connected).find((quote) =>
    borderCapacityChanges(connected, quote.purchases).some(
      (change) => change.fromW > 0,
    ),
  );
  expect(upgrade).toBeDefined();
  await selectTerritoryMapTile(
    p1,
    multiplayerTerritoryTile(connected, upgrade!.tileId)!,
    territorialMap(p1),
  );
  const preview = p1.locator(".tileWorkspaceInspector:visible");
  await expect(preview).toContainText(/Line to .* → .* MW/);
  await closeTileSurface(preview);
  for (const seat of [p1, p2]) {
    await seat.getByRole("button", { name: "Agreements", exact: true }).click();
    await expect(seat.getByText("Connected", { exact: true })).toBeVisible();
    await expect(
      seat.getByRole("region", { name: "Co-op agreement rules" }),
    ).toBeVisible();
    await expect(
      seat.getByRole("button", { name: "Ready?", exact: true }),
    ).toBeVisible();
  }
  await p1.getByRole("button", { name: "Propose seasonal trade" }).click();
  await p1.getByRole("button", { name: "Send offer" }).click();
  await expect(p1.getByText("Awaiting reply")).toBeVisible();
  await expect(p2.getByText("Incoming offer", { exact: true })).toBeVisible();
  await p2.getByRole("button", { name: "Accept", exact: true }).click();
  for (const seat of [p1, p2])
    await expect(seat.getByText("Scheduled", { exact: true })).toBeVisible();
  expect((await readP1()).date.minute).toBe(minute);
});

test("TV couch trade opens when tile construction finishes", async ({
  context,
  page,
}, info) => {
  test.skip(info.project.name !== "tv-1080-light", "Shared trade journey");
  const couch = await createCouchFixture(context, page, {
    nativeBindings: true,
  });
  await startCouch(page, couch, { seed: 1 });
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  const readP1 = () => readCouchRoomView(p1).then((view) => view!.game!);
  await expect
    .poll(
      async () =>
        (await readCouchRoomView(p1))?.game?.multiplayer?.territorial
          ?.seatCount,
    )
    .toBe(2);
  await claimToPeerBorder(p1, "local-p2", readP1);
  for (const seat of [p1, p2])
    await seat.getByRole("button", { name: "Agreements", exact: true }).click();
  for (const seat of [p1, p2]) {
    await expect(
      seat.getByText("Power can flow once both tile connections are complete."),
    ).toBeVisible();
    await speedControls(seat)
      .getByRole("button", { name: "ultra speed", exact: true })
      .click();
  }
  for (const seat of [p1, p2])
    await expect(
      seat.getByRole("region", { name: "Co-op agreement rules" }),
    ).toBeVisible();
  await couch.input({ "202": ["menu"] });
  await page
    .getByRole("dialog", { name: "Game menu", exact: true })
    .getByRole("button", { name: "Main menu", exact: true })
    .click();
  await page.getByRole("button", { name: "Save & Quit", exact: true }).click();
  await expect.poll(() => couch.seats.size).toBe(0);
  const complete = couch.checkpoint()!;
  const edge = complete.edges[0];
  expect(complete.grids.map(({ location }) => location.id)).toEqual([
    "SF",
    "Sacramento",
  ]);
  expect(edge.ratingW).toBeGreaterThan(0);
  const lines = complete.grids.map(({ transmission }) =>
    transmission!.lines.find(
      (line) => line.corridorId === peerCorridorId(edge.id),
    ),
  );
  for (const line of lines)
    expect(line).toMatchObject({ yearsToBuildLeft: 0, buildCost: 0 });
});

for (const withP2 of [false, true]) {
  test(
    withP2
      ? "TV couch lets P2 save monthly bankruptcy results"
      : "TV couch resumes with an absent retired controller and completes the remaining company",
    async ({ context, page }, info) => {
      test.skip(
        info.project.name !== (withP2 ? "tv-1080-dark" : "tv-1080-light"),
        "Monthly bankruptcy and results routing",
      );
      await verifyMonthlyBankruptcyResults(
        context,
        page,
        withP2,
        "rgb(255, 149, 144)",
      );
    },
  );
}

test("TV couch focuses a retiring company's result while its peer plays on", async ({
  context,
  page,
}, info) => {
  test.skip(info.project.name !== "tv-1080-dark");
  await verifyMonthlyBankruptcyResults(
    context,
    page,
    true,
    "rgb(255, 149, 144)",
    true,
  );
});

async function verifyMonthlyBankruptcyResults(
  context: BrowserContext,
  page: Page,
  withP2: boolean,
  warningColor: string,
  onlyP2Fails = false,
) {
  const couch = await createCouchFixture(context, page, {
    nativeBindings: true,
  });
  await startCouch(page, couch, onlyP2Fails ? { seed: 4242 } : {});
  await couch.input({ "101": ["menu"] });
  await page
    .getByRole("dialog", { name: "Game menu", exact: true })
    .getByRole("button", { name: "Main menu", exact: true })
    .click();
  await page.getByRole("button", { name: "Save & Quit", exact: true }).click();
  await expect.poll(() => couch.seats.size).toBe(0);

  // Resume just before a real monthly bankruptcy check. A retired P2 stays at its original minute.
  const saved = structuredClone(couch.checkpoint()!);
  const [firstGrid, secondGrid] = saved.grids;
  const retiredAt = secondGrid.date.minute;
  const beforeRollover = MINUTES_PER_MONTH - 16 * TICK_MINUTES;
  for (const grid of withP2 ? saved.grids : [firstGrid]) {
    const offset = beforeRollover - grid.date.minute;
    grid.date = getDateFromMinute(beforeRollover, grid.startingYear);
    for (const tick of grid.timeline) tick.minute += offset;
    getTimeFromTimeline(beforeRollover, grid.timeline)!.cash =
      onlyP2Fails && grid === firstGrid ? 1e12 : -1e12;
  }
  if (!withP2) {
    const ending = {
      title: "Bankrupt!",
      outcome: "bankrupt",
      month: secondGrid.date.monthsElapsed,
    } as const;
    secondGrid.multiplayer!.ending = ending;
    saved.outcomes["local-p2"] = ending;
    await couch.setConnected({ "202": false });
  }
  couch.seedCheckpoint(saved);
  const confirmPlayers: Record<string, ["confirm"]> = withP2
    ? { "101": ["confirm"], "202": ["confirm"] }
    : { "101": ["confirm"] };

  await page.getByRole("button", { name: "Local Co-op", exact: true }).click();
  const setup = localSetup(page);
  if (withP2) {
    // Pick a different logo by pointer, then finish a saved campaign in the same shell.
    await holdToJoin(couch, "101", "202");
    await expect(logoGrids(setup)).toHaveCount(2);
    await logoGrids(setup)
      .first()
      .getByRole("button", { name: "Pylon", exact: true })
      .click();
    await couch.input({ "202": ["confirm"] });
    await expect(
      setup.getByRole("img", { name: "Pylon", exact: true }),
    ).toBeVisible();
    await expect(startCoop(page)).toBeVisible();
  }
  await page.getByRole("button", { name: "Load multiplayer save" }).click();
  await page.getByRole("button", { name: /^Resume Local campaign/ }).click();
  const review = page.getByRole("button", {
    name: "Review saved game",
    exact: true,
  });
  await expect(review).toBeDisabled();
  await couch.input(confirmPlayers);
  await page
    .getByRole("button", { name: "Review saved game", exact: true })
    .click();
  await couch.input(confirmPlayers);
  await expect.poll(() => couch.seats.size).toBe(2);
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  if (!withP2) {
    // The result is a dialog over the frozen grid, not a full-window text panel.
    const result = p2.getByRole("dialog", { name: "Bankrupt!" });
    await expect(result).toContainText("Bankrupt!");
    await expect(result).toContainText("The other companies can play on");
    await expect(p2.locator(".gameStage")).toBeVisible();
  }
  await expect(page.getByText(/Bolt: controller disconnected/)).toHaveCount(0);
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "PAUSED");
  const players = [{ seat: p1, device: "101", id: "local-p1" }];
  if (withP2) players.push({ seat: p2, device: "202", id: "local-p2" });
  for (const { seat, device, id } of players) {
    if (!onlyP2Fails || seat === p2) {
      const warning = seat
        .locator(".gameNotification [data-notification-front]")
        .filter({ hasText: "Bankruptcy imminent" });
      await expect(warning).toBeVisible();
      await couch.input({ [device]: ["back"] });
      await expect(warning).toHaveCount(0);
      const cash = seat.locator(".gameBalance > .gameStatusValue");
      await expect(cash).toHaveAttribute("data-couch-player", id);
      await expect(cash).toHaveCSS("color", warningColor);
      if (process.env.REVIEW_SCREENSHOT_DIR && id === "local-p1")
        await seat.locator("#topbar").screenshot({
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `couch-cash-${withP2 ? "dark" : "light"}.png`,
          ),
          animations: "disabled",
        });
    }
    if (onlyP2Fails && seat === p2) {
      // Ready up without moving focus to the clock, which is disabled on retirement.
      const build = seat.getByRole("button", { name: "Build", exact: true });
      await build.focus();
      await expect(build).toBeFocused();
      await couch.input({ [device]: ["pause"] });
    } else {
      await speedControls(seat)
        .getByRole("button", { name: "slow speed", exact: true })
        .focus();
      await couch.input({ [device]: ["confirm"] });
    }
  }
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "SLOW");

  if (onlyP2Fails) {
    const shellFocus = await page.evaluateHandle(() => document.activeElement);
    const result = p2.getByRole("dialog", { name: "Bankrupt!" });
    await expect(result).toContainText("The other companies can play on");
    await expect(p2.locator(".territoryMapStage")).toBeVisible();
    await expect(p2.locator("#buildNav")).toBeEnabled();
    const step = "the company result focuses Save & Quit on opening";
    await test.step(step, async () => {
      await expect(
        result.getByRole("button", { name: "Save & Quit for everyone" }),
      ).toBeFocused();
      await test.info().attach(`repair-proof:${step}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await expect(
      speedControls(p1).getByRole("button", {
        name: "slow speed",
        exact: true,
      }),
    ).toBeFocused();
    expect(
      await shellFocus.evaluate(
        (element) => document.activeElement === element,
      ),
    ).toBe(true);
    await expect(
      page.getByRole("dialog", { name: "Match complete" }),
    ).toHaveCount(0);
  } else {
    const results = page.getByRole("dialog", {
      name: "Match complete",
      exact: true,
    });
    await expect(
      results.getByRole("group", { name: /^Combined score/ }),
    ).toBeVisible({ timeout: 30000 });
    for (const name of ["Sunburst", "Bolt"]) {
      const company = results.getByRole("listitem", { name, exact: true });
      await expect(company).toContainText("Bankrupt!");
      await expect(company).toContainText(/run out of money|ran out of money/);
    }
    await results
      .getByRole("button", { name: "Save & return to setup" })
      .focus();
  }
  const requester = withP2 ? "202" : "101";
  await couch.input({ [requester]: ["confirm"] });
  const confirmation = page.getByRole("dialog", {
    name: "Save & Quit for everyone?",
  });
  await expect(confirmation).toContainText(
    `${withP2 ? "Bolt" : "Sunburst"} wants to end this TV session`,
  );
  const save = confirmation.getByRole("button", {
    name: "Save & Quit",
    exact: true,
  });
  await expect(save).toBeEnabled();
  await save.focus();
  await couch.input({ [requester]: ["confirm"] });
  await expect.poll(() => couch.seats.size).toBe(0);
  if (onlyP2Fails)
    await expect(
      page.getByRole("button", { name: "Local Co-op", exact: true }),
    ).toBeVisible();
  else await expect(coOpTitle(page)).toBeVisible();
  if (withP2 && !onlyP2Fails) {
    await holdToJoin(couch, "101", "202");
    await expect(logoGrids(setup)).toHaveCount(2);
    await expect(
      logoGrids(setup)
        .first()
        .getByRole("button", { name: "Pylon", exact: true }),
    ).toHaveAttribute("data-couch-cursor", "true");
  }
  const finished = couch.checkpoint()!;
  expect(finished.outcomes).toMatchObject({
    "local-p2": { outcome: "bankrupt" },
  });
  if (onlyP2Fails) expect(finished.outcomes["local-p1"]).toBeUndefined();
  else expect(finished.outcomes["local-p1"]?.outcome).toBe("bankrupt");
  expect(finished.grids[0].date.minute).toBeGreaterThanOrEqual(
    MINUTES_PER_MONTH,
  );
  if (withP2) {
    expect(finished.grids[1].date.minute).toBeGreaterThanOrEqual(
      MINUTES_PER_MONTH,
    );
  } else {
    expect(finished.grids[1].date.minute).toBe(retiredAt);
    expect(finished.edges[0]).toMatchObject({ disabled: true, flowW: 0 });
  }
}

test("TV couch applies padded bounds and fits the pause menu to its buttons", async ({
  context,
  page,
}, info) => {
  test.skip(
    !["tv-1080-light", "tv-2160-dark"].includes(info.project.name),
    "Screen edge and menu verification at 1080p and 4K",
  );
  await context.addInitScript(() => {
    if (!new URLSearchParams(window.location.search).has("couchSeat")) {
      localStorage.setItem("screenEdgePadding", "4");
    }
  });
  const couch = await createCouchFixture(context, page, { embedded: true });
  await startCouch(page, couch);
  const route1 = couch.seats.get("local-p1")!;
  const route2 = couch.seats.get("local-p2")!;
  const p1 = route1.page;
  const p2 = route2.page;
  const { width, height } = page.viewportSize()!;
  const inset = Math.ceil(height * 0.04);
  const band = page.locator(".couchBand");
  await expect
    .poll(async () => Math.round((await band.boundingBox())!.y))
    .toBe(inset);
  await expect.poll(() => couch.layout()?.inset).toBe(inset);
  await expect
    .poll(async () => {
      const rect = (await band.boundingBox())!;
      return couch.layout()!.bounds[0].y - Math.ceil(rect.y + rect.height);
    })
    .toBe(0);
  const layout = couch.layout()!;
  expect(layout.fits).toBe(true);
  const [left, right] = layout.bounds;
  expect(left.x).toBe(inset);
  expect(right.x - left.x - left.width).toBe(8);
  expect(right.x + right.width).toBe(width - inset);
  expect(right.y + right.height).toBe(height - inset);
  for (const seat of [p1, p2]) {
    await expect(seat.locator("html")).toHaveAttribute(
      "data-interface-scale",
      "1.25",
    );
    await expect(seat.locator(".gameStage")).toHaveAttribute(
      "data-layout",
      "map",
    );
  }
  const term = band.getByRole("button", { name: /^\d+ months? left$/ });
  // The countdown starts at 120. Its live label can change while controller
  // actions and their assertions run.
  await expect(term).toHaveAccessibleName("120 months left");

  await runNormally(p1, p2);
  await couch.input({ "101": ["speedUp"] });
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "NORMAL");
  await expect(
    speedControls(p1).getByRole("button", { name: "fast speed", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(band.getByRole("group", { name: "Shared clock" })).toHaveCount(
    0,
  );
  await expect(term).toBeVisible();
  const termBox = (await term.boundingBox())!;
  expect(termBox.x).toBeGreaterThan(width / 2);
  expect(termBox.x + termBox.width).toBeLessThanOrEqual(width);

  const verifySeatPalette = async (
    seat: Frame,
    seatId: string,
    speed: string,
  ) => {
    const cash = seat.locator(".gameBalance > .gameStatusValue");
    await expect(cash).toHaveAttribute("data-couch-player", seatId);
    const color = await cash.evaluate((node) => getComputedStyle(node).color);
    const group = speedControls(seat);
    await expect(group.locator(".multiplayerSpeedPip")).toHaveCount(0);
    const selection = group.getByRole("button", { name: speed, exact: true });
    await expect(selection).toHaveAttribute("aria-pressed", "true");
    expect(
      await selection.evaluate((node) => {
        const ring = getComputedStyle(node, "::before");
        return { color: ring.borderTopColor, width: ring.borderTopWidth };
      }),
    ).toEqual({ color, width: "2px" });
    return color;
  };
  const [p1Color, p2Color] = await Promise.all([
    verifySeatPalette(p1, "local-p1", "fast speed"),
    verifySeatPalette(p2, "local-p2", "normal speed"),
  ]);
  expect(p1Color).not.toBe(p2Color);

  // Peer colors are static. Pause both maps before opening Agreements so live
  // simulation and rendering don't compete with the two pointer clicks.
  await couch.input({ "202": ["pause"] });
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "PAUSED");
  for (const seat of [p1, p2])
    await seat.getByRole("button", { name: "Agreements", exact: true }).click();
  const peerInP1 = p1
    .locator('[data-peer-id="local-p2"]')
    .getByText("Bolt", { exact: true });
  const peerInP2 = p2
    .locator('[data-peer-id="local-p1"]')
    .getByText("Sunburst", { exact: true });
  await expect(peerInP1).toHaveAttribute("data-couch-player", "local-p2");
  await expect(peerInP1).toHaveCSS("color", p2Color);
  await expect(peerInP2).toHaveAttribute("data-couch-player", "local-p1");
  await expect(peerInP2).toHaveCSS("color", p1Color);
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `couch-preview-${info.project.name}.png`,
      ),
      animations: "disabled",
    });
    if (info.project.name === "tv-1080-light") {
      await Promise.all([
        peerInP1.scrollIntoViewIfNeeded(),
        peerInP2.scrollIntoViewIfNeeded(),
      ]);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "couch-interties.png",
        ),
        animations: "disabled",
      });
    }
  }

  await expect(clock(p1)).toHaveAttribute("data-active-speed", "PAUSED");
  await couch.input({ "101": ["menu"] });
  const menu = page.getByRole("dialog", { name: "Game menu", exact: true });
  await expect(
    menu.getByRole("button", { name: "Return to game", exact: true }),
  ).toBeFocused();
  for (const label of ["Manual", "Settings", "Main menu"]) {
    await couch.input({ "101": ["down"] });
    await expect(
      menu.getByRole("button", { name: label, exact: true }),
    ).toBeFocused();
  }
  await expect(menu.getByRole("button")).toHaveCount(4);
  const stack = menu.locator(".pauseMenu");
  await expect(stack).toBeVisible();
  expect(
    await stack.evaluate((stack) => {
      const paper = stack.closest('[role="dialog"]')!;
      const style = getComputedStyle(stack);
      const button = stack.querySelector("button")!.getBoundingClientRect();
      return Math.round(
        paper.getBoundingClientRect().width -
          button.width -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight),
      );
    }),
  ).toBe(0);
  await couch.input({ "101": ["menu"] });
  await expect(menu).toHaveCount(0);
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "PAUSED");

  await couch.resize(1130, 800);
  await expect(
    page.getByRole("heading", { name: "TV session paused", exact: true }),
  ).toBeVisible();
  expect(couch.layout()?.fits).toBe(false);
  await expect(page.locator("#couch-fixture-local-p1")).toBeHidden();
  const fastSelection = clock(p1).getByRole("button", {
    name: "fast speed",
    exact: true,
    includeHidden: true,
  });
  await couch.input({ "101": ["speedDown"] });
  await expect(fastSelection).toHaveAttribute("aria-pressed", "true");

  await page
    .getByRole("button", { name: "Save & Quit for everyone", exact: true })
    .focus();
  await couch.input({ "202": ["confirm"] });
  const exit = page.getByRole("dialog", { name: "Save & Quit for everyone?" });
  await expect(exit).toContainText("Bolt wants to end this TV session");
  const keepPlaying = exit.getByRole("button", {
    name: "Keep playing",
    exact: true,
  });
  await expect(keepPlaying).toBeEnabled();
  await keepPlaying.focus();
  await couch.input({ "101": ["confirm"] });
  await expect(exit).toBeVisible();
  await test.step("Back cancels Save & Quit for the requesting controller", async () => {
    await couch.input({ "101": ["back"] });
    await expect(exit).toBeVisible();
    await couch.input({ "202": ["back"] });
    await expect(exit).toHaveCount(0);
    await info.attach(
      "repair-proof:Back cancels Save & Quit for the requesting controller",
      {
        body: "passed",
        contentType: "text/plain",
      },
    );
  });

  const displaySettings = page.getByRole("button", {
    name: "Display settings",
    exact: true,
  });
  await displaySettings.focus();
  await couch.input({ "101": ["confirm"] });
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings
    .getByRole("button", { name: "Advanced display", exact: true })
    .click();
  const padding = settings.getByRole("group", {
    name: "Screen-edge padding",
    exact: true,
  });
  await padding.getByRole("button", { name: "0%", exact: true }).click();
  await expect.poll(() => couch.layout()?.fits).toBe(true);
  expect(couch.layout()?.inset).toBe(0);
  const overlays = await couch.settledNativeRequests("overlay");
  await settings.getByRole("button", { name: "Back", exact: true }).click();
  await expect(settings).toHaveCount(0);
  await expect
    .poll(() => couch.settledNativeRequests("overlay"))
    .toBeGreaterThan(overlays);
  await couch.settleCaptures();
  await expect(
    page.getByRole("heading", { name: "TV session paused", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("#couch-fixture-local-p1")).toBeVisible();
  expect(couch.seats.get("local-p1")).toBe(route1);
  expect(couch.seats.get("local-p2")).toBe(route2);
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "PAUSED");
  await expect(fastSelection).toHaveAttribute("aria-pressed", "true");
  await couch.input({ "101": ["speedDown"] });
  await expect(
    speedControls(p1).getByRole("button", {
      name: "normal speed",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "PAUSED");
  await speedControls(p2)
    .getByRole("button", { name: "normal speed", exact: true })
    .click();
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "NORMAL");
});

test("TV couch player toolbars match named warning captions after a plant pause", async ({
  context,
  page,
}, info) => {
  test.skip(
    !["tv-1080-light", "tv-1080-dark"].includes(info.project.name),
    "Physical split-screen caption sizing in both palettes",
  );
  const couch = await createCouchFixture(context, page, { embedded: true });
  // With 384,194 San Francisco customers, 250 MW of gas covers even the
  // forecast peak. Size the backup below demand so pausing Coal matters.
  await startCouch(page, couch, { seed: 314159, gasPeakW: 100_000_000 });
  const seat = couch.seats.get("local-p1")!.page;
  await seat.getByRole("button", { name: "Fleet", exact: true }).click();
  await seat.getByRole("button", { name: "Inspect Coal", exact: true }).click();
  await seat.getByRole("button", { name: "Pause Coal", exact: true }).click();
  // Pausing changes the forecast immediately. The current operating sample still
  // has reserve until the simulation advances; those facts must stay distinct.
  await expect(seat.locator(".gridHealth")).toHaveClass(
    /gridHealth-stable statusWarning/,
  );
  await expect(seat.locator(".gridStatusNow")).toHaveText(/\d.*W.*reserve/);
  const warning = seat.locator(".gridStatusFuture");
  await expect(warning).toHaveText(/^Short at/);
  await expect(warning).toBeVisible();
  expect(await renderedFontSize(warning)).toBe(
    await renderedFontSize(seat.locator(".gridHealth:visible")),
  );
  await expectSharedCaptionSize(page, seat, couch.layout()!.zoom);
});

test(
  "TV shared menu retains focus while refreshing player captures",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch);
    await couch.input({ "101": ["menu"] });
    const menu = page.getByRole("dialog", { name: "Game menu", exact: true });
    await expect(menu).toBeVisible();
    await couch.settleCaptures();
    const focused = menu.getByRole("button", {
      name: "Return to game",
      exact: true,
    });
    await focused.focus();
    await expect(focused).toBeFocused();
    const revision = couch.backdropRevision();
    await page.evaluate(() =>
      window.electrifyDesktop!.couchRequest!({ kind: "refresh-overlay" }),
    );
    await couch.settleCaptures();
    await expect.poll(couch.backdropRevision).toBeGreaterThan(revision);
    await expect(focused).toBeFocused();
    await expectSharedMenu(page, menu);
  },
);

test("TV couch player toolbars own speed with edge-to-edge panes and global pause", async ({
  context,
  page,
}, info) => {
  test.skip(
    !["tv-1080-light", "tv-1080-dark"].includes(info.project.name),
    "Full two-company presentation at the 1080p couch preset in both palettes",
  );
  // Keep software WebGL rendering in both seats from competing with the forecast.
  await enableMapFallback(page);
  const couch = await createCouchFixture(context, page, { embedded: true });
  // A five-year forecast keeps cold chart startup bounded in this presentation journey.
  await startCouch(page, couch, { durationMonths: 60 });
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  for (const seat of [p1, p2]) {
    await expect(seat.locator("#appbar:visible")).toBeVisible();
    await expectSeatChromeRemoved(seat);
  }
  const zoom = couch.layout()!.zoom;
  for (const seat of [p1, p2]) await expectCompanyMoneyRow(seat);
  await expectSharedCaptionSize(page, p1, zoom);
  await expect(page.locator(".appFrameBody")).toBeHidden();
  await expect(speedControls(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "menu", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("#yearProgressBar")).toHaveCount(1);
  await expect(page.locator(".missionSummary")).toBeVisible();
  await expect(page.getByRole("button", { name: /months left$/ })).toHaveCount(
    1,
  );
  await expect(
    page.getByRole("complementary", {
      name: "Controller controls",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save & Quit for everyone", exact: true }),
  ).toHaveCount(0);
  await runNormally(p1, p2);
  await speedControls(p1)
    .getByRole("button", { name: "fast speed", exact: true })
    .click();
  await expect(
    speedControls(p1).getByRole("button", {
      name: "fast speed",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    speedControls(p2).getByRole("button", {
      name: "normal speed",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "NORMAL");
  // The clock's thumb, not the button, carries the fill: it sits under the running speed.
  await expect
    .poll(() =>
      speedControls(p1)
        .getByRole("button", { name: "normal speed", exact: true })
        .evaluate((button) => {
          const group = button.closest(".speedToggles")!;
          const style = getComputedStyle(group, "::before");
          const probe = document.createElement("span");
          probe.style.color =
            getComputedStyle(group).getPropertyValue("--speed-thumb");
          group.appendChild(probe);
          const expected = getComputedStyle(probe).color;
          probe.remove();
          const box = button.getBoundingClientRect();
          const centre =
            group.getBoundingClientRect().left +
            parseFloat(style.left) +
            new DOMMatrix(style.transform).m41 +
            parseFloat(style.width) / 2;
          return {
            filled: style.backgroundColor === expected,
            underButton: Math.abs(centre - (box.left + box.width / 2)) <= 1,
          };
        }),
    )
    .toEqual({ filled: true, underButton: true });
  await expect
    .poll(() =>
      speedControls(p1)
        .getByRole("button", { name: "fast speed", exact: true })
        .evaluate(
          (button) => getComputedStyle(button, "::before").borderTopWidth,
        ),
    )
    .toBe("2px");
  await speedControls(p2)
    .getByRole("button", { name: "slow speed", exact: true })
    .click();
  await expect(clock(p1)).toHaveAttribute("data-active-speed", "SLOW");
  await expect(
    speedControls(p1).getByRole("button", {
      name: "fast speed",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await runNormally(p1, p2);
  // Adaptive charts use the actual seat allocation. Keep the data and axes
  // readable and inside that allocation as the two company clocks run.
  for (const seat of [p1, p2]) {
    await expect(seat.locator("html")).toHaveAttribute(
      "data-interface-scale",
      "1.25",
    );
    await seat.getByRole("button", { name: "Fleet", exact: true }).click();
    const dailyChart = seat.locator(".facilitySupplyChart .accessibleChart");
    await expect(dailyChart).toBeVisible();
    const allocation = await dailyChart.evaluate((chart) => {
      const rect = chart.getBoundingClientRect();
      const viewport = chart
        .closest(".facilitiesBody")!
        .getBoundingClientRect();
      const plot = chart.querySelector(".u-over")!.getBoundingClientRect();
      const axes = Array.from(chart.querySelectorAll(".u-axis"));
      return {
        dataHeight:
          plot.height /
          parseFloat(getComputedStyle(document.documentElement).fontSize),
        viewportOverflow: Math.max(
          viewport.top - rect.top,
          rect.bottom - viewport.bottom,
        ),
        axisOverflow: Math.max(
          0,
          ...axes.map((axis) => {
            const box = axis.getBoundingClientRect();
            return Math.max(
              rect.left - box.left,
              box.right - rect.right,
              rect.top - box.top,
              box.bottom - rect.bottom,
            );
          }),
        ),
      };
    });
    expect(
      allocation.dataHeight,
      "daily data plot stays readable",
    ).toBeGreaterThanOrEqual(3);
    expect(
      allocation.viewportOverflow,
      "whole daily chart fits the company pane",
    ).toBeLessThanOrEqual(1);
    expect(
      allocation.axisOverflow,
      "daily axes fit their chart",
    ).toBeLessThanOrEqual(1);
  }
  await p2.getByRole("button", { name: "Insights", exact: true }).click();
  await expect(p2.locator(".insights:visible .uplot").first()).toBeVisible();
  await p2.locator(".insights:visible .uplot").first().scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  for (const seat of [p1, p2]) {
    await seat.evaluate(() => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    await expect(seat.getByRole("tooltip")).toHaveCount(0);
  }
  const band = await page.locator(".couchBand").boundingBox();
  const layout = couch.layout();
  expect(band).not.toBeNull();
  expect(layout?.fits).toBe(true);
  expect(layout!.cssWidth).toBeGreaterThanOrEqual(360);
  for (const seat of [p1, p2]) {
    const viewport = await seat.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }));
    expect(viewport.width).toBeGreaterThanOrEqual(360);
    expect(Math.abs(viewport.width - layout!.cssWidth)).toBeLessThanOrEqual(1);
    expect(Math.abs(viewport.height - layout!.cssHeight)).toBeLessThanOrEqual(
      1,
    );
  }
  expect(layout!.bounds[0].x).toBe(0);
  expect(layout!.bounds[1].x + layout!.bounds[1].width).toBe(1920);
  expect(layout!.bounds[1].x).toBeGreaterThan(
    layout!.bounds[0].x + layout!.bounds[0].width,
  );
  for (const [index, bounds] of layout!.bounds.entries()) {
    expect(bounds.y).toBe(Math.ceil(band!.y + band!.height));
    expect(bounds.y + bounds.height).toBe(1080);
    const rendered = await page
      .locator(`#couch-fixture-local-p${index + 1}`)
      .boundingBox();
    expect(rendered).not.toBeNull();
    expect(rendered!.x).toBeCloseTo(bounds.x, 1);
    expect(rendered!.y).toBeCloseTo(bounds.y, 1);
    expect(rendered!.x + rendered!.width).toBeCloseTo(
      bounds.x + bounds.width,
      1,
    );
    expect(rendered!.y + rendered!.height).toBeCloseTo(1080, 1);
  }
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `couch-full-${info.project.name}.png`,
      ),
      animations: "disabled",
    });
  await couch.input({ "202": ["menu"] });
  const gameMenu = page.getByRole("dialog", { name: "Game menu", exact: true });
  await expectSharedMenu(page, gameMenu);
  await expectPlayersPainted(page);
  await expect(
    page.getByRole("complementary", {
      name: "Controller controls",
      exact: true,
    }),
  ).toBeVisible();
  const legend = page.getByRole("complementary", {
    name: "Controller controls",
    exact: true,
  });
  // The native fixture intentionally supplies labels without images. Recognized
  // bindings still need visible icons with their actual accessible origin names.
  for (const name of ["Cross", "Options", "R2", "L2"])
    await expect(legend.getByRole("img", { name, exact: true })).toBeVisible();
  for (const action of ["Game menu", "Pause / resume", "Slower", "Faster"])
    await expect(legend.getByText(action, { exact: true })).toBeVisible();
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "PAUSED");
  await couch.input({ "101": ["build"] });
  await expect(
    p1.getByRole("region", { name: "Build", exact: true }),
  ).toHaveCount(0);
  await expect(gameMenu).toBeVisible();
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `couch-menu-${info.project.name}.png`,
      ),
      animations: "disabled",
    });
  await couch.input({ "101": ["menu"] });
  await expect(gameMenu).toHaveCount(0);
  await expect(
    page.getByRole("complementary", {
      name: "Controller controls",
      exact: true,
    }),
  ).toHaveCount(0);
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL");
  await expect(
    p1.getByRole("region", { name: "Build", exact: true }),
  ).toHaveCount(0);
  await expect(
    p2.getByRole("region", { name: "Insights", exact: true }),
  ).toBeVisible();
  await couch.input({ "202": ["menu"] });
  await expect(gameMenu).toBeVisible();
  await expectPlayersPainted(page);
  await pointerTarget(
    page,
    p2,
    clock(p2).getByRole("button", {
      name: "ultra speed",
      exact: true,
      includeHidden: true,
    }),
  );
  // A backdrop click may dismiss the menu; either way the underlying speed never changes.
  await expect(
    clock(p2).getByRole("button", {
      name: "normal speed",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(gameMenu).toHaveCount(0);
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL");
});

test("TV couch Settings pause both companies and preserve their live views", async ({
  context,
  page,
}, info) => {
  test.skip(
    !["tv-1080-light", "tv-1080-dark"].includes(info.project.name),
    "Full two-company presentation at the 1080p couch preset in both palettes",
  );
  await enableMapFallback(page);
  const couch = await createCouchFixture(context, page, { embedded: true });
  await startCouch(page, couch, { durationMonths: 60 });
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  await runNormally(p1, p2);
  for (const seat of [p1, p2]) {
    await seat.getByRole("button", { name: "Fleet", exact: true }).click();
    await expect(
      seat.locator(".facilitySupplyChart .accessibleChart"),
    ).toBeVisible();
  }
  await p2.getByRole("button", { name: "Insights", exact: true }).click();
  await expect(p2.locator(".insights:visible .uplot").first()).toBeVisible();
  await p2.locator(".insights:visible .uplot").first().scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  for (const seat of [p1, p2]) {
    await seat.evaluate(() => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    await expect(seat.getByRole("tooltip")).toHaveCount(0);
  }
  const gameMenu = page.getByRole("dialog", { name: "Game menu", exact: true });
  await couch.input({ "202": ["menu"] });
  await gameMenu.getByRole("button", { name: "Settings", exact: true }).click();
  const globalSettings = page.getByRole("dialog", {
    name: "Settings",
    exact: true,
  });
  await expect(globalSettings).toBeVisible();
  await expectPlayersPainted(page);
  await expectSharedSettings(globalSettings);
  await expectSettingsClearance(globalSettings);
  await expect(
    page.getByRole("complementary", {
      name: "Controller controls",
      exact: true,
    }),
  ).toBeVisible();
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `couch-settings-${info.project.name}.png`,
      ),
      animations: "disabled",
    });
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "PAUSED");
  await couch.input({ "101": ["build"] });
  await expect(
    p1.getByRole("region", { name: "Build", exact: true, includeHidden: true }),
  ).toHaveCount(0);
  await pointerTarget(
    page,
    p2,
    clock(p2).getByRole("button", {
      name: "ultra speed",
      exact: true,
      includeHidden: true,
    }),
  );
  await expect(globalSettings).toHaveCount(0);
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL");
  await expect(
    clock(p2).getByRole("button", {
      name: "normal speed",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  for (const closeWith of ["controller", "header"] as const) {
    await couch.input({
      "202": [closeWith === "controller" ? "menuAlt" : "menu"],
    });
    await gameMenu
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await expect(globalSettings).toBeVisible();
    await expect(
      globalSettings.getByRole("complementary", {
        name: "Controller controls",
        exact: true,
      }),
    ).toBeVisible();
    await expectSharedSettings(globalSettings);
    await expectSettingsClearance(globalSettings);
    await expectPlayersPainted(page);
    if (closeWith === "controller") {
      await globalSettings
        .getByRole("group", { name: "Graphics quality", exact: true })
        .getByRole("button", { pressed: true })
        .focus();
      await couch.input({ "101": ["back"] });
    } else {
      await globalSettings
        .getByRole("button", { name: "Back", exact: true })
        .click();
    }
    await expect(globalSettings).toHaveCount(0);
    await expect(page.locator(".couchDialogWithControls:visible")).toHaveCount(
      0,
    );
    for (const seat of [p1, p2])
      await expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL");
  }
  await couch.input({ "202": ["menu"] });
  await gameMenu.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(globalSettings).toBeVisible();
  await expect(
    globalSettings.getByRole("complementary", {
      name: "Controller controls",
      exact: true,
    }),
  ).toBeVisible();
  await expectSharedSettings(globalSettings);
  await expectSettingsClearance(globalSettings);
  await expectPlayersPainted(page);
  const graphics = globalSettings.getByRole("group", {
    name: "Graphics quality",
    exact: true,
  });
  const low = graphics.getByRole("button", { name: "Fast", exact: true });
  const high = graphics.getByRole("button", { name: "Beautiful", exact: true });
  await low.focus();
  await couch.input({ "101": ["right"] });
  await expect(high).toBeFocused();
  await couch.input({ "202": ["left"] });
  await expect(low).toBeFocused();
  const desktopBackdrop = couch.backdropRevision();
  const desktopGeometry = JSON.stringify(couch.layout());
  const interfaceScale = globalSettings.getByRole("combobox", {
    name: "Interface scale",
    exact: true,
  });
  await interfaceScale.selectOption("1.5");
  await expect(page.locator("html")).toHaveAttribute(
    "data-interface-scale",
    "1.5",
  );
  await expectSharedSettings(globalSettings);
  await expectSettingsClearance(globalSettings);
  await expectSharedCaptionSize(page, p1, couch.layout()!.zoom);
  if (JSON.stringify(couch.layout()) !== desktopGeometry)
    await expect
      .poll(couch.backdropRevision, {
        message: "changed native bounds refresh the paused player capture",
      })
      .toBeGreaterThan(desktopBackdrop);
  await expectPlayersPainted(page);
  const scaledBackdrop = couch.backdropRevision();
  const scaledGeometry = JSON.stringify(couch.layout());
  await interfaceScale.selectOption("1");
  await expect(page.locator("html")).toHaveAttribute(
    "data-interface-scale",
    "1",
  );
  await expectSharedSettings(globalSettings);
  await expectSettingsClearance(globalSettings);
  await expectSharedCaptionSize(page, p1, couch.layout()!.zoom);
  if (JSON.stringify(couch.layout()) !== scaledGeometry)
    await expect.poll(couch.backdropRevision).toBeGreaterThan(scaledBackdrop);
  await expectPlayersPainted(page);
  for (const seat of [p1, p2])
    await expect(seat.locator("html")).toHaveAttribute("data-theme", "dark");
  await globalSettings
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await expect(globalSettings).toHaveCount(0);
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL");
});

test("TV couch lost Steam text owner recovers without dismissing newer text", async ({
  context,
  page,
}, info) => {
  test.skip(
    info.project.name !== "tv-1080-light",
    "One authenticated shell event regression covers the owner lifecycle",
  );
  const couch = await createCouchFixture(context, page);
  await startCouch(page, couch);
  const p1 = couch.seats.get("local-p1")!;
  const p2 = couch.seats.get("local-p2")!;
  for (const seat of [p1.page, p2.page])
    await expect(seat.locator("#appbar:visible")).toBeVisible();
  await runNormally(p1.page, p2.page);
  const nativeEvent = (detail: Record<string, unknown>) =>
    page.evaluate((event) => {
      window.dispatchEvent(
        new CustomEvent("couchNativeEvent", { detail: event }),
      );
    }, detail);
  const oldText = {
    kind: "global-text",
    id: "old-p1-text",
    seatId: "local-p1",
    generation: p1.generation,
  };
  await nativeEvent({ ...oldText, open: true });
  await expect(
    page.getByRole("heading", {
      name: "Sunburst: entering text",
      exact: true,
    }),
  ).toBeVisible();
  await nativeEvent({
    kind: "seat-lost",
    seatId: "local-p1",
    generation: p1.generation,
    reason: "Controller seat unavailable",
  });
  await expect.poll(couch.cancelledText).toContain("old-p1-text");
  await expect(
    page.getByRole("heading", {
      name: "Sunburst: entering text",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "TV session paused", exact: true }),
  ).toBeVisible();
  await nativeEvent({ ...oldText, open: false });
  await expect(
    page.getByRole("heading", { name: "TV session paused", exact: true }),
  ).toBeVisible();
  const newText = {
    kind: "global-text",
    id: "new-p2-text",
    seatId: "local-p2",
    generation: p2.generation,
  };
  await nativeEvent({ ...newText, open: true });
  const newerDialog = page.getByRole("heading", {
    name: "Bolt: entering text",
    exact: true,
  });
  await expect(newerDialog).toBeVisible();
  await nativeEvent({ ...oldText, open: false });
  await expect(newerDialog).toBeVisible();
  await nativeEvent({ ...newText, open: false });
  await expect(newerDialog).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "TV session paused", exact: true }),
  ).toBeVisible();
});

test("TV couch native promise failures return control to the main menu", async ({
  context,
  page,
}, info) => {
  test.skip(
    info.project.name !== "tv-1080-light",
    "Native failure cleanup is independent of palette",
  );
  const couch = await createCouchFixture(context, page);
  await page.goto("/");
  const openSetup = async () => {
    await page
      .getByRole("button", { name: "Local Co-op", exact: true })
      .click();
    const setup = localSetup(page);
    await expect(setup).toBeVisible();
    return setup;
  };
  for (const operation of ["setup", "list-saves"] as const) {
    couch.failNextNative(operation);
    const setup = await openSetup();
    await expect(setup.getByRole("alert")).toContainText(
      `Fixture ${operation} failure`,
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Play online", exact: true }),
    ).toBeVisible();
  }
  await openSetup();
  couch.failNextNative("close");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const failure = page.getByRole("dialog", {
    name: "TV session cleanup failed",
    exact: true,
  });
  await expect(failure).toBeVisible();
  await expect(failure).toContainText("Fixture close failure");
  await expect(coOpTitle(page)).toHaveCount(0);
  await failure.getByRole("button", { name: "OK", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Play online", exact: true }),
  ).toBeVisible();
});

test("TV couch coalesces visual preferences without capturing audio changes", async ({
  context,
  page,
}, info) => {
  test.skip(
    info.project.name !== "tv-1080-light",
    "One TV profile covers the fixed palette and preference capture",
  );
  const couch = await createCouchFixture(context, page, { embedded: true });
  await startCouch(page, couch);
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  for (const seat of [p1, p2])
    await expect(seat.locator("#appbar:visible")).toBeVisible();
  await runNormally(p1, p2);
  await couch.input({ "202": ["menu"] });
  await page
    .getByRole("dialog", { name: "Game menu", exact: true })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expectSharedSettings(settings);
  await expectPlayersPainted(page);
  await couch.settleCaptures();
  const baselineRefreshes = couch.refreshRequests();
  const baselinePresentations = couch.presentationMessages();
  const sound = settings.getByRole("switch", { name: "Sound", exact: true });
  await sound.check();
  await settings
    .getByRole("slider", { name: "Music volume", exact: true })
    .press("Home");
  await settings
    .getByRole("slider", { name: "Music volume", exact: true })
    .press("ArrowRight");
  await settings
    .getByRole("slider", { name: "Effects volume", exact: true })
    .press("Home");
  await sound.uncheck();
  await expect
    .poll(couch.presentationMessages)
    .toBeGreaterThan(baselinePresentations);
  // Observe the deferred capture window before checking that audio did not
  // schedule a refresh; the native bridge must still receive the preferences.
  await page.waitForTimeout(500);
  await couch.settleCaptures();
  expect
    .soft(
      couch.refreshRequests(),
      "sound and volume preferences do not recapture player screens",
    )
    .toBe(baselineRefreshes);

  const baselineRevision = couch.backdropRevision();
  const beforeVisual = couch.refreshRequests();
  const snapshotHash = async () =>
    createHash("sha256")
      .update(
        (await page
          .locator('[data-couch-backdrop-seat="local-p1"]')
          .getAttribute("src")) ?? "",
      )
      .digest("hex");
  const beforeImage = await snapshotHash();
  await settings.evaluate((dialog) => {
    const click = (name: string, label: string) => {
      const group = dialog.querySelector(`[aria-label="${name}"]`);
      const button = [
        ...group!.querySelectorAll<HTMLButtonElement>("button"),
      ].find((candidate) => candidate.textContent?.trim() === label);
      if (!button) throw new Error(`Missing ${name}: ${label}`);
      button.click();
    };
    // A burst traverses all visual fields before one paint. Later nonvisual
    // updates must neither trigger screenshots nor cancel the pending visual one.
    const scale = (value: string) => {
      const select = dialog.querySelector<HTMLSelectElement>(
        'select[aria-label="Interface scale"]',
      )!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    scale("1");
    click("Units", "Imperial");
    scale("1.25");
    click("Units", "Metric");
    scale("1.5");
    click("Units", "Imperial");
    const audio = dialog.querySelector<HTMLInputElement>(
      'input[aria-label="Sound"]',
    )!;
    audio.click();
    audio.click();
  });
  for (const seat of [p1, p2]) {
    await expect(seat.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(seat.locator("html")).toHaveAttribute(
      "data-interface-scale",
      "1.5",
    );
  }
  await expect.poll(couch.refreshRequests).toBeGreaterThan(beforeVisual);
  await expect.poll(couch.backdropRevision).toBeGreaterThan(baselineRevision);
  await expect.poll(snapshotHash).not.toBe(beforeImage);
  await expectPlayersPainted(page);
  await page.waitForTimeout(500);
  await couch.settleCaptures();
  expect
    .soft(
      couch.refreshRequests(),
      "one refresh captures the latest burst, including its final units and interface scale",
    )
    .toBe(beforeVisual + 1);

  // Units are visual even when they do not change the currently open forecast.
  const beforeUnits = couch.refreshRequests();
  const unitsRevision = couch.backdropRevision();
  await settings
    .getByRole("group", { name: "Units", exact: true })
    .getByRole("button", { name: "Metric", exact: true })
    .click();
  await expect.poll(couch.refreshRequests).toBe(beforeUnits + 1);
  await expect.poll(couch.backdropRevision).toBeGreaterThan(unitsRevision);
  await expectPlayersPainted(page);
  await settings.getByRole("button", { name: "Back", exact: true }).click();
  await expect(settings).toHaveCount(0);
  for (const seat of [p1, p2])
    await expect(clock(seat)).toHaveAttribute("data-active-speed", "NORMAL");
});

for (const committed of [false, true]) {
  test(
    `TV couch rejected controller binding retries without false ownership (native committed=${committed})`,
    { tag: "@tv-behavior" },
    async ({ context, page }) => {
      const couch = await createCouchFixture(context, page);
      await page.goto("/");
      const setupReplies = await couch.settledNativeRequests("setup");
      await page
        .getByRole("button", { name: "Local Co-op", exact: true })
        .click();
      const setup = localSetup(page);
      await expect(setup).toBeVisible();
      await expect
        .poll(() => couch.settledNativeRequests("setup"))
        .toBeGreaterThan(setupReplies);
      await holdToJoin(couch, "202");
      await expect(logoGrids(setup)).toHaveCount(1);
      const nativeBefore = couch.nativeBindings();
      expect(nativeBefore).toEqual({ "local-p1": "202" });
      const pending = couch.deferNextBind(committed);
      await holdToJoin(couch, "101");
      await pending.requested;
      await expect.soft(logoGrids(setup)).toHaveCount(1);
      await holdToJoin(couch, "101");
      expect(couch.bindAttempts()).toHaveLength(2);
      pending.settle("reject");
      await expect
        .soft(setup.getByRole("alert"))
        .toHaveText(
          `Error: Fixture bind failure${committed ? ". Native routing changed but recovery did not finish. Hold Confirm again." : ""}`,
        );
      await expect.soft(logoGrids(setup)).toHaveCount(1);
      expect(couch.nativeBindings()).toEqual(
        committed ? { ...nativeBefore, "local-p2": "101" } : nativeBefore,
      );
      await holdToJoin(couch, "101");
      await expect.poll(() => couch.bindAttempts().length).toBe(3);
      await expect(logoGrids(setup)).toHaveCount(2);
      expect(couch.nativeBindings()).toEqual({
        "local-p1": "202",
        "local-p2": "101",
      });
    },
  );
}

for (const outcome of ["resolve", "reject"] as const) {
  test(`TV couch stale controller binding ${outcome} cannot affect a new setup`, async ({
    context,
    page,
  }, info) => {
    test.skip(
      info.project.name !== "tv-1080-light",
      "Lifecycle guard is independent of palette",
    );
    const couch = await createCouchFixture(context, page);
    await page.goto("/");
    const open = async () => {
      const replies = await couch.settledNativeRequests("setup");
      await page
        .getByRole("button", { name: "Local Co-op", exact: true })
        .click();
      const setup = localSetup(page);
      await expect(setup).toBeVisible();
      await expect
        .poll(() => couch.settledNativeRequests("setup"))
        .toBeGreaterThan(replies);
      return setup;
    };
    await open();
    const pending = couch.deferNextBind(true);
    await holdToJoin(couch, "101");
    await pending.requested;
    // The explicit close finishes first; hold the unmount cleanup at its real
    // asynchronous transport boundary while the next setup accepts input.
    const closing = couch.deferNativeClose(2);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await closing.requested;
    const newer = await open();
    const fresh = couch.deferNextBind(true);
    await holdToJoin(couch, "202");
    await fresh.requested;
    expect(couch.nativeBindings()).toEqual({ "local-p1": "202" });
    const closeReplies = await couch.settledNativeRequests("close");
    closing.settle();
    await expect
      .poll(() => couch.settledNativeRequests("close"))
      .toBe(closeReplies + 1);
    expect
      .soft(couch.nativeBindings(), "old close cannot revoke the fresh binding")
      .toEqual({ "local-p1": "202" });
    fresh.settle("resolve");
    await expect(logoGrids(newer)).toHaveCount(1);
    pending.settle(outcome);
    // The native reply is released before this second real event/frame reaches the shell.
    await couch.input({});
    await expect(newer.getByRole("alert")).toHaveCount(0);
    await expect(logoGrids(newer)).toHaveCount(1);
    expect(couch.nativeBindings()).toEqual({ "local-p1": "202" });
    await holdToJoin(couch, "101");
    await expect(logoGrids(newer)).toHaveCount(2);
    expect(couch.nativeBindings()).toEqual({
      "local-p1": "202",
      "local-p2": "101",
    });
  });
}

// Binding recovery needs the overlay to decode a PNG and acknowledge readiness.
// The layout and capture-stall journeys still capture both real seat views.
const recoveryBackdrop = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==",
  "base64",
);

async function expectRecoveryBackdrop(page: Page, couch: CouchFixture<Page>) {
  await expect.poll(couch.backdropRevision).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page
        .locator("[data-couch-backdrop-seat]")
        .evaluateAll(
          (images) =>
            images.filter(
              (image) =>
                image instanceof HTMLImageElement && image.naturalWidth > 0,
            ).length,
        ),
    )
    .toBe(2);
}

test("TV couch play controller binding recovery preserves the other company and renderer blocker", async ({
  context,
  page,
}, info) => {
  test.skip(
    info.project.name !== "tv-1080-light",
    "One palette for controller binding recovery",
  );
  const couch = await createCouchFixture(context, page, {
    captureSeat: async () => recoveryBackdrop,
  });
  await startCouch(page, couch, { useDefaultFleet: true });
  const p1 = couch.seats.get("local-p1")!.page;
  const p2 = couch.seats.get("local-p2")!.page;
  // Native seat creation precedes the shell's final startup reply. Exercise the
  // real menu, whose owner waits for startup, before sending replacement input.
  const gameMenu = page.getByRole("dialog", { name: "Game menu", exact: true });
  await expect
    .poll(async () => {
      if (await gameMenu.isVisible()) return true;
      await couch.input({ "101": ["menu"] });
      return gameMenu.isVisible();
    })
    .toBe(true);
  await expectRecoveryBackdrop(page, couch);
  await gameMenu
    .getByRole("button", { name: "Return to game", exact: true })
    .click();
  await expect(gameMenu).toHaveCount(0);
  await couch.setConnected({ "101": false, "303": true });
  const paused = page.getByRole("dialog", {
    name: "TV session paused",
    exact: true,
  });
  await expect(paused).toBeVisible();
  const pending = couch.deferNextBind(true);
  await couch.input({ "303": ["confirm"] });
  await pending.requested;
  await couch.setConnected({ "202": false });
  await expect
    .soft(
      paused.getByText(
        "Sunburst: controller disconnected. Reconnect its assigned controller.",
        { exact: true },
      ),
    )
    .toBeVisible();
  await expect(
    paused.getByText(
      "Bolt: controller disconnected. Reconnect its assigned controller.",
      { exact: true },
    ),
  ).toBeVisible();
  pending.settle("reject");
  await couch.setConnected({ "202": true });
  await expect
    .soft(
      paused.getByText(
        "Sunburst: controller disconnected. Reconnect its assigned controller.",
        { exact: true },
      ),
    )
    .toBeVisible();
  expect(couch.nativeBindings()).toEqual({
    "local-p1": "303",
    "local-p2": "202",
  });
  const delayed = couch.deferNextBind(true);
  await couch.input({ "303": ["confirm"] });
  await delayed.requested;
  await page.mouse.move(80, 80);
  delayed.settle("resolve");
  await expect.poll(() => couch.bindAttempts().length).toBe(4);
  await expect(paused).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-cursor-hidden",
    "true",
  );
  await couch.input({ "303": ["build"] });
  await expect(
    p1.getByRole("region", { name: "Build", exact: true }),
  ).toBeVisible();
  await expect(
    p2.getByRole("region", { name: "Build", exact: true }),
  ).toHaveCount(0);
  await couch.input({ "303": ["back"] });
  await expect(
    p1.getByRole("region", { name: "Build", exact: true }),
  ).toHaveCount(0);
  const lost = couch.seats.get("local-p2")!;
  await page.evaluate(
    ({ generation }) => {
      window.dispatchEvent(
        new CustomEvent("couchNativeEvent", {
          detail: {
            kind: "seat-lost",
            seatId: "local-p2",
            generation,
            reason: "regression route loss",
          },
        }),
      );
    },
    { generation: lost.generation },
  );
  const restoreP2 = paused.getByRole("button", {
    name: "Restore Bolt",
    exact: true,
  });
  await expect(restoreP2).toBeVisible();
  couch.failNextNative("reload-seat");
  await restoreP2.click();
  await expect(paused.getByRole("alert")).toContainText(
    "Fixture reload-seat failure",
  );
  await expect(restoreP2).toBeEnabled();
  await couch.setConnected({ "303": false, "404": true });
  await couch.input({ "404": ["confirm"] });
  await expect
    .poll(() => couch.nativeBindings())
    .toEqual({ "local-p1": "404", "local-p2": "202" });
  await expect(
    paused.getByText(
      "Sunburst: controller disconnected. Reconnect its assigned controller.",
      { exact: true },
    ),
  ).toHaveCount(0);
  await expect(
    paused.getByRole("button", { name: "Restore Bolt", exact: true }),
  ).toBeVisible();
});

for (const statusFailure of [false, true]) {
  test(`TV couch retries native-owned P2 after partial reload failure and P1 loss (status unavailable=${statusFailure})`, async ({
    context,
    page,
  }, info) => {
    test.skip(
      info.project.name !== (statusFailure ? "tv-1080-dark" : "tv-1080-light"),
      "One palette per native binding failure mode",
    );
    const couch = await createCouchFixture(context, page, {
      nativeBindings: true,
      captureSeat: async () => recoveryBackdrop,
    });
    await startCouch(page, couch, { useDefaultFleet: true });
    const gameMenu = page.getByRole("dialog", {
      name: "Game menu",
      exact: true,
    });
    await expect
      .poll(async () => {
        if (await gameMenu.isVisible()) return true;
        await couch.input({ "101": ["menu"] });
        return gameMenu.isVisible();
      })
      .toBe(true);
    await expectRecoveryBackdrop(page, couch);
    await gameMenu
      .getByRole("button", { name: "Return to game", exact: true })
      .click();
    await expect(gameMenu).toHaveCount(0);
    const original = couch.nativeEvidence().topology;
    expect(original["local-p1"].hasPort).toBe(true);
    expect(original["local-p2"].hasPort).toBe(true);
    const statusReplies = await couch.settledNativeRequests("status");
    await couch.setConnected({ "202": false, "404": true });
    couch.failNextNativeReload("local-p2");
    if (statusFailure) couch.failNextNative("status");
    await couch.input({ "404": ["confirm"] });
    await expect
      .poll(() => couch.settledNativeRequests("status"))
      .toBe(statusReplies + 1);
    expect(couch.nativeBindings()).toEqual({
      "local-p1": "101",
      "local-p2": "404",
    });
    await expect
      .soft(page.locator("html"), "Rejected replacement leaves pointer visible")
      .not.toHaveAttribute("data-cursor-hidden", "true");
    const failed = couch.nativeEvidence();
    expect(failed.errors).toEqual(["Error: Fixture native reload failure"]);
    expect(failed.topology["local-p2"].generation).toBeGreaterThan(
      original["local-p2"].generation,
    );
    expect(failed.topology["local-p2"].hasPort).toBe(false);
    const paused = page.getByRole("dialog", {
      name: "TV session paused",
      exact: true,
    });
    await expect(
      paused.getByRole("button", { name: "Restore Bolt", exact: true }),
    ).toBeVisible();
    await expect(
      paused.getByText(
        "Bolt: controller disconnected. Reconnect its assigned controller.",
        { exact: true },
      ),
    ).toBeVisible();
    await couch.setConnected({ "101": false });
    await expect(
      paused.getByText(
        "Sunburst: controller disconnected. Reconnect its assigned controller.",
        { exact: true },
      ),
    ).toBeVisible();
    await couch.input({ "404": ["confirm"] });
    await expect
      .poll(() => couch.settledNativeRequests("status"))
      .toBe(statusReplies + 2);
    const expectedErrors = ["Error: Fixture native reload failure"];
    if (statusFailure) {
      // The first status was unavailable, so this attempt discovers ownership
      // through the actual native exclusivity rejection and a recovered status.
      expect(couch.bindAttempts().at(-1)).toEqual({
        seatId: "local-p1",
        controllerId: "404",
      });
      expectedErrors.push(
        "Error: That controller already owns another company",
      );
      expect(couch.nativeEvidence().errors).toEqual(expectedErrors);
      expect(couch.nativeEvidence().topology["local-p2"]).toEqual(
        failed.topology["local-p2"],
      );
      await couch.input({ "404": ["confirm"] });
      await expect
        .poll(() => couch.settledNativeRequests("status"))
        .toBe(statusReplies + 3);
    }
    expect
      .soft(couch.bindAttempts().at(-1))
      .toEqual({ seatId: "local-p2", controllerId: "404" });
    expect(couch.nativeEvidence().errors).toEqual(expectedErrors);
    expect(couch.nativeBindings()).toEqual({
      "local-p1": "101",
      "local-p2": "404",
    });
    await expect(
      paused.getByText(
        "Bolt: controller disconnected. Reconnect its assigned controller.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await expect(
      paused.getByRole("button", { name: "Restore Bolt", exact: true }),
    ).toHaveCount(0);
    await expect(
      paused.getByText(
        "Sunburst: controller disconnected. Reconnect its assigned controller.",
        { exact: true },
      ),
    ).toBeVisible();
    const recoveredP2 = couch.nativeEvidence().topology["local-p2"];
    expect(recoveredP2.hasPort).toBe(true);
    expect(recoveredP2.generation).toBeGreaterThan(
      failed.topology["local-p2"].generation,
    );
    expect(couch.nativeEvidence().topology["local-p1"]).toEqual(
      original["local-p1"],
    );
    await couch.setConnected({ "303": true });
    await expect(page.locator("html")).toHaveAttribute(
      "data-cursor-hidden",
      "true",
    );
    await expect(
      couch.seats.get("local-p2")!.page.locator("html"),
    ).toHaveAttribute("data-cursor-hidden", "true");
    await couch.input({ "303": ["confirm"] });
    await expect
      .poll(() => couch.nativeBindings())
      .toEqual({ "local-p1": "303", "local-p2": "404" });
    await expect(paused).toHaveCount(0);
    const p1 = couch.seats.get("local-p1")!.page;
    const p2 = couch.seats.get("local-p2")!.page;
    await couch.input({ "404": ["build"] });
    await expect(
      p2.getByRole("region", { name: "Build", exact: true }),
    ).toBeVisible();
    await expect(
      p1.getByRole("region", { name: "Build", exact: true }),
    ).toHaveCount(0);
    expect(couch.nativeEvidence().topology["local-p2"]).toEqual(recoveredP2);
    expect(couch.nativeEvidence().calls.inputFrame).toBeGreaterThan(0);
    expect(couch.nativeEvidence().calls.bind).toBe(statusFailure ? 6 : 5);
  });
}

test(
  "TV couch keeps controller input usable when one backdrop capture stalls",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    let requested = false;
    let timeOutCapture!: () => void;
    const stalled = new Promise<void>((resolve) => {
      timeOutCapture = resolve;
    });
    let healthyBackdrop: Buffer | undefined;
    const couch = await createCouchFixture(context, page, {
      nativeBindings: true,
      captureSeat: async (seatId, capture) => {
        if (!healthyBackdrop) return capture();
        if (seatId === "local-p2") return healthyBackdrop;
        requested = true;
        await stalled;
        throw new errors.TimeoutError("Player one's native capture stalled");
      },
    });
    await startCouch(page, couch);
    const p1 = couch.seats.get("local-p1")!.page;
    const p2 = couch.seats.get("local-p2")!.page;
    for (const seat of [p1, p2])
      await expect(seat.locator("#appbar:visible")).toBeVisible();
    await couch.settleCaptures();
    const revision = couch.backdropRevision();
    // Model two native capture outcomes. Taking P2's image before the stall keeps
    // Playwright screenshot preparation out of the simulated native deadline.
    healthyBackdrop = await p2.screenshot();
    try {
      await couch.input({ "101": ["menu"] });
      const menu = page.getByRole("dialog", { name: "Game menu", exact: true });
      await expect(menu).toBeVisible();
      await expect.poll(() => requested).toBe(true);
      expect(couch.backdropRevision()).toBe(revision);
      timeOutCapture();
      await expect.poll(couch.backdropRevision).toBeGreaterThan(revision);
      await expect(
        page.locator('[data-couch-backdrop-seat="local-p1"]'),
      ).toHaveCount(0);
      await expect(
        page.locator('[data-couch-backdrop-seat="local-p2"]'),
      ).toBeVisible();
      await couch.input({ "101": ["back"] });
      await expect(menu).toHaveCount(0);
      await couch.input({ "202": ["build"] });
      await expect(
        p2.getByRole("region", { name: "Build", exact: true }),
      ).toBeVisible();
      await expect(
        p1.getByRole("region", { name: "Build", exact: true }),
      ).toHaveCount(0);
    } finally {
      timeOutCapture();
    }
  },
);

test(
  "TV couch can clear a saved Build pin in a wide seat",
  { tag: "@tv-behavior" },
  async ({ context, page }) => {
    await context.addInitScript(() =>
      localStorage.setItem("buildRailPinned", "true"),
    );
    const couch = await createCouchFixture(context, page, { embedded: true });
    await startCouch(page, couch, { seed: 314159 });
    await couch.resize(3840, 1080);
    const seat = couch.seats.get("local-p1")!.page;
    const rail = seat.getByRole("complementary", { name: "Build facilities" });
    await expect(rail).toBeVisible();
    await couch.input({ "101": ["build"] });
    const build = seat.getByRole("region", { name: "Build", exact: true });
    await expect(build).toBeVisible();
    await expect(build).not.toHaveAttribute("data-resizable", "true");
    const pin = build.getByRole("button", { name: "Pin Build", exact: true });
    await test.step("a wide seat shows the saved Build pin", async () => {
      await expect(pin).toHaveAttribute("aria-pressed", "true");
      await test
        .info()
        .attach("repair-proof:a wide seat shows the saved Build pin", {
          body: "passed",
          contentType: "text/plain",
        });
    });
    await pin.press("Enter");
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    await build
      .getByRole("button", { name: "Close Build", exact: true })
      .press("Enter");
    await expect(rail).toHaveCount(0);
    expect(
      await seat.evaluate(() => localStorage.getItem("buildRailPinned")),
    ).toBe("false");
  },
);
