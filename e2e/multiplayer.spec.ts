/* eslint-disable testing-library/prefer-screen-queries -- Playwright owns browser queries. */
import {
  enableMapFallback,
  expect,
  type Locator,
  type NewIsolatedContext,
  type Page,
} from "./fixtures";
import { test } from "./advance-world";
import { crossplayFixture } from "./crossplay-fixture";
import { verifyMenuKeyboard } from "./menu-keyboard";
import { reviewScreenshot } from "./review-screenshot";
import {
  openBuild,
  openFleet,
  openPane,
  selectTerritoryMapTile,
  reviewBuildProject,
  minMapProjectCapacity,
  setMapProjectCapacity,
} from "./layout";
import type { InstalledMod, ModLibrary, ModRequest } from "../src/mods/Types";
import type { MatchSpec, RoomView } from "../src/multiplayer/Types";
import type { FrontierTerritoryId, GameType } from "../src/Types";
import { TICK_MINUTES } from "../src/Constants";
import { DATA_CENTER_CUSTOMERS_URL } from "../src/data/DataCenterCustomers";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "../src/helpers/DateTime";
import { sliderTickToW, wToSliderTick } from "../src/helpers/BuildSizing";
import { tileFitsFacility } from "../src/helpers/TerritoryTiles";
import { multiplayerTerritoryTiles } from "../src/helpers/MultiplayerTerritory";
import {
  claimToPeerBorder,
  solarConnectionTarget,
  territorialMap,
} from "./territorial-multiplayer";
import {
  observeRunningClocks,
  settleSharedClock,
  sharedClock as clock,
} from "./shared-clock";

const accounts = ["SolarSam", "WindyWren", "HydroHal", "VoltVera"];
// Stagger parallel app boots so a slow runner does not parse and mount every player's
// app at once. The loads still overlap, so journeys keep most of their speed; the lower
// peak keeps the shared-clock settles and fast UI deadlines that follow reliable.
const BOOT_STAGGER_MS = 500;
const lobby = (page: Page) =>
  page.getByRole("dialog", { name: "Play online", exact: true });
const entry = (page: Page) =>
  page.getByRole("button", { name: "Play online", exact: true });
const grid = (page: Page) => page.locator("#mapPane");
/** The starting-grid toggle group; its pressed button is the current choice. */
const setupMode = (page: Page, mode: "Standard" | "Custom") =>
  page
    .getByRole("group", { name: "Game mode" })
    .getByRole("button", { name: mode, exact: true });
const startingGrid = (page: Page) =>
  page.getByRole("group", { name: "Starting grid" });
const startingGridChoice = (page: Page, value: "own" | "blend") =>
  page.getByRole("button", {
    name: value === "own" ? "Build your own" : "Regional blend",
    exact: true,
  });

type MultiplayerWindow = Window & {
  scenarioSeed?: number;
  observedRoomView?: RoomView;
  viewSequence?: number;
  crossplayInvoke?: (
    operation: string,
    body: unknown,
    userAction: boolean,
  ) => ReturnType<
    NonNullable<NonNullable<Window["electrifyDesktop"]>["crossplayRequest"]>
  >;
  mockModsRequest?: (request: ModRequest) => Promise<ModLibrary>;
  scoreSubmissions?: number;
  achievementSubmissions?: number;
  videoWorkload?: { frames: () => Promise<number>; stop: () => void };
  nativeWorkerSequence?: number;
  nativeForecasts?: {
    id: string;
    scenarioId: number;
    hasCustomScenario: boolean;
    seed: number;
    loads: GameType["loadAdditions"];
    responses: { key: string; optionId: string }[];
  }[];
  nativeForecastReplies?: string[];
};

test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((context) => context.close()));
});

class V2Campaign {
  readonly fixture = crossplayFixture();
  customStartIndex = 0;
  readonly players: Page[] = [];
  readonly errors: string[] = [];
  readonly modRequests: ModRequest[][] = [];

  constructor(
    private readonly newIsolatedContext: NewIsolatedContext,
    private readonly installedMods: InstalledMod[][] = [],
    private readonly names: readonly string[] = accounts,
  ) {}

  /**
   * Create a player's context, bridge and fixture identity without loading the app. Prepare
   * players in seat order: the fixture numbers Steam identities by installation order, and each
   * page reports the identity for its own index.
   */
  private async prepare(width: number, legacyScenario?: number) {
    const index = this.players.length;
    if (index === 0) await this.fixture.prepareCheckpoints();
    const name = this.names[index];
    const context = await this.newIsolatedContext({
      viewport: { width, height: width < 600 ? 844 : 900 },
      colorScheme: index % 2 ? "dark" : "light",
      hasTouch: width < 600,
      isMobile: width < 600,
      permissions: ["clipboard-read", "clipboard-write"],
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    this.players.push(page);
    page.on("pageerror", (error) => this.errors.push(error.message));
    await this.fixture.install(page, "steam", { name, installBridge: false });

    let mods = structuredClone(this.installedMods[index] ?? []);
    const requests: ModRequest[] = [];
    this.modRequests.push(requests);
    await page.exposeBinding(
      "mockModsRequest",
      (_source, input: ModRequest) => {
        requests.push(structuredClone(input));
        if (input.kind === "remove")
          mods = mods.filter(({ key }) => key !== input.key);
        return { entries: structuredClone(mods) };
      },
    );
    await page.addInitScript(
      ({ name, index, legacyScenario }) => {
        localStorage.setItem("audioEnabled", "false");
        localStorage.setItem("theme", "system");
        localStorage.setItem("musicVolume", "0.5");
        localStorage.setItem("soundEffectsVolume", "0.5");
        const target = window as MultiplayerWindow;
        const display = {
          fullscreen: false,
          width: 1280,
          height: 900,
          resolutions: [],
        };
        const noop = () => () => {};
        window.electrifyDesktop = {
          apiVersion: 1,
          steamEdition: true,
          getState: async () => ({
            display,
            steam: {
              available: true,
              online: true,
              cloudEnabled: false,
              steamId: `7656119800000000${index + 1}`,
              displayName: name,
            },
          }),
          setDisplay: async () => display,
          onStateChanged: noop,
          onGameFocusChanged: noop,
          onBeforeQuit: noop,
          readyToQuit: () => {},
          quit: async () => {},
          readSaveLibrary: async () => ({
            local: null,
            cloud: null,
            cloudState: "disabled",
          }),
          writeSaveLibrary: async () => ({ cloudState: "disabled" }),
          getLeaderboard: async () => [],
          submitScore: async () => {
            target.scoreSubmissions = (target.scoreSubmissions ?? 0) + 1;
          },
          readAchievements: async () => ({
            version: 1,
            earned: [],
            tutorials: [],
            wins: [],
          }),
          submitAchievements: async () => {
            target.achievementSubmissions =
              (target.achievementSubmissions ?? 0) + 1;
          },
          mods: (request) => target.mockModsRequest!(request),
          openFriends: async () => {},
          setActivity: async () => {},
          addTimelineEvent: async () => {},
          crossplayRequest: (operation, body, _requestId, userAction) =>
            target.crossplayInvoke!(operation, body, userAction ?? false),
        };
        const ActualWorker = window.Worker;
        window.Worker = class extends ActualWorker {
          constructor(url: string | URL, options?: WorkerOptions) {
            super(url, options);
            this.addEventListener("message", ({ data }) => {
              if (data?.kind !== "views") return;
              const view = (Object.values(data.views) as RoomView[])[0];
              if (view?.game) {
                target.observedRoomView = view;
                target.viewSequence = (target.viewSequence ?? 0) + 1;
              }
            });
          }
          postMessage(
            message: unknown,
            options?: Transferable[] | StructuredSerializeOptions,
          ) {
            // Recreate the checkpoint an older release published before new campaigns became
            // custom-only. The actual simulation, save, recovery and browser views still run.
            if (
              legacyScenario &&
              message &&
              typeof message === "object" &&
              "kind" in message &&
              message.kind === "create" &&
              "online" in message &&
              message.online === true
            )
              message = {
                ...message,
                spec: { scenarioId: legacyScenario, difficulty: "Employee" },
              };
            if (
              target.scenarioSeed !== undefined &&
              message &&
              typeof message === "object" &&
              "kind" in message &&
              message.kind === "create" &&
              "spec" in message
            ) {
              const spec = message.spec as MatchSpec;
              message = {
                ...message,
                spec: {
                  ...spec,
                  customScenario: {
                    ...spec.customScenario!,
                    seed: target.scenarioSeed,
                  },
                },
              };
            }
            if (Array.isArray(options)) super.postMessage(message, options);
            else super.postMessage(message, options);
          }
        };
      },
      { name, index, legacyScenario },
    );
    return page;
  }

  async addPlayer(width = 1280, open = true, legacyScenario?: number) {
    const page = await this.prepare(width, legacyScenario);
    await page.goto("/");
    if (open) await entry(page).click();
    return page;
  }

  /**
   * Boot every player's app and open its lobby together; the pages do not depend on each other.
   * The loads are staggered by `BOOT_STAGGER_MS` so a slow runner does not parse and mount every
   * app at once, while still overlapping most of the boot. `legacyScenario` seeds the host's saved
   * game. `beforeLoad` runs once per page, in seat order, after its bridge exists and before its
   * app loads, for scripts that must see the first load.
   */
  async addPlayers(
    widths: readonly number[],
    {
      legacyScenario,
      beforeLoad,
    }: {
      legacyScenario?: number;
      beforeLoad?: (page: Page) => Promise<void>;
    } = {},
  ) {
    const pages: Page[] = [];
    for (const width of widths) {
      const page = await this.prepare(
        width,
        pages.length === 0 ? legacyScenario : undefined,
      );
      await beforeLoad?.(page);
      pages.push(page);
    }
    await Promise.all(
      pages.map(async (page, index) => {
        if (index > 0) await page.waitForTimeout(BOOT_STAGGER_MS);
        await page.goto("/");
        await entry(page).click();
      }),
    );
    return pages;
  }

  async create(host: Page) {
    await lobby(host).getByRole("button", { name: "Host a game" }).click();
    await expect(
      host.getByRole("heading", { name: "Co-op setup" }),
    ).toBeVisible();
    const code = await host.locator(".coopInviteDigits").innerText();
    expect(code).toMatch(/^[a-z0-9]{6}$/);
    return code;
  }

  async requestJoin(guest: Page, invite: string) {
    await lobby(guest)
      .getByRole("textbox", { name: "Invite code" })
      .fill(invite);
    await lobby(guest)
      .getByRole("button", { name: "Join", exact: true })
      .click();
  }

  async waitForGuest(host: Page, guest: Page) {
    const name = this.names[this.players.indexOf(guest)];
    await expect(
      guest.getByRole("heading", { name: "Co-op setup" }),
    ).toBeVisible();
    await expect(
      host
        .getByRole("list", { name: "Players", exact: true })
        .getByText(name, { exact: true }),
    ).toBeVisible();
  }

  /**
   * Join guests in seat order, then let their lobbies settle together. A join reaches the host
   * and the guest through the room's 1.5 s state poll, so settling each guest before the next
   * pays that wait once per guest instead of once for the table. The fixture's own record of
   * each join keeps the seats in order.
   */
  async join(host: Page, guests: readonly Page[], invite: string) {
    for (const guest of guests) {
      const known = this.fixture.operations.length;
      await this.requestJoin(guest, invite);
      await expect
        .poll(
          () =>
            this.fixture.operations
              .slice(known)
              .some(
                ({ page, operation }) =>
                  page === guest && operation === "room/join",
              ),
          {
            message: `${this.names[this.players.indexOf(guest)]} sent room/join`,
          },
        )
        .toBe(true);
    }
    for (const guest of guests) await this.waitForGuest(host, guest);
  }

  async start(host = this.players[0]) {
    // These journeys begin with operating facilities and the usual speed vote.
    this.customStartIndex = this.fixture.scoreRequests.length;
    await setupMode(host, "Custom").click();
    await startingGridChoice(host, "blend").click();
    await Promise.all(
      this.players
        .filter((page) => page !== host)
        .map(async (guest) => {
          await expect(startingGridChoice(guest, "blend")).toHaveAttribute(
            "aria-pressed",
            "true",
          );
          const button = guest.getByRole("button", {
            name: "I'm ready",
            exact: true,
          });
          await expect(button).toBeEnabled();
          await button.click();
          await expect(
            guest.getByRole("button", { name: "Ready", exact: true }),
          ).toHaveAttribute("aria-pressed", "true");
        }),
    );
    await host.getByRole("button", { name: "Start", exact: true }).click();
    for (const page of this.players) await expect(grid(page)).toBeVisible();
  }

  async resume(host: Page, name?: string) {
    for (const page of [
      host,
      ...this.players.filter((candidate) => candidate !== host),
    ]) {
      const library = await openCampaignSaves(page);
      const load = name
        ? library
            .getByRole("article", { name, exact: true })
            .getByRole("button", { name: "Load", exact: true })
        : library.getByRole("button", { name: "Load", exact: true });
      await load.click();
    }
    const resume = lobby(host).getByRole("button", {
      name: "Resume campaign",
      exact: true,
    });
    await expect(resume).toBeEnabled();
    await resume.click();
    try {
      for (const page of this.players) await expect(grid(page)).toBeVisible();
    } catch (error) {
      await test.info().attach("resume-diagnostics", {
        contentType: "application/json",
        body: JSON.stringify(
          {
            dialogs: await Promise.all(
              this.players.map((page) => lobby(page).allTextContents()),
            ),
            operations: this.fixture.operations
              .filter(
                ({ operation, status }) =>
                  operation !== "room/state" || status >= 400,
              )
              .slice(-40)
              .map(({ page, ...result }) => ({
                ...result,
                player: page ? this.players.indexOf(page) : undefined,
              })),
            errors: this.errors,
          },
          null,
          2,
        ),
      });
      throw error;
    }
  }
}

// All seats in the two- and four-player regional blends meet the Year 1 requirement.
const previewSeed = 1073741824;

async function startCustom(
  newIsolatedContext: NewIsolatedContext,
  count: number,
  compact: boolean,
  touchGuest = false,
  compactWidth = 390,
  scenarioSeed?: number,
) {
  const campaign = new V2Campaign(newIsolatedContext);
  const [host, ...guests] = await campaign.addPlayers(
    Array.from({ length: count }, (_, index) =>
      compact || (index > 0 && (touchGuest || index === 3))
        ? compactWidth
        : 1280,
    ),
  );
  // Custom setup draws the seed for fleet sizing and consent on mount.
  // The optional create-message override only applies after guests are ready.
  const restoreRandom = await host.evaluateHandle((seed) => {
    const random = Math.random;
    Math.random = () => seed / 2 ** 32;
    return () => {
      Math.random = random;
    };
  }, previewSeed);
  let invite: string;
  try {
    invite = await campaign.create(host);
  } finally {
    await restoreRandom.evaluate((restore) => restore());
    await restoreRandom.dispose();
  }
  await campaign.join(host, guests, invite);
  if (scenarioSeed !== undefined)
    await host.evaluate((seed) => {
      (window as MultiplayerWindow).scenarioSeed = seed;
    }, scenarioSeed);
  await campaign.start(host);
  for (const page of campaign.players) {
    const actualSeed = await page.evaluate(
      () => (window as MultiplayerWindow).observedRoomView?.game?.seed,
    );
    expect(actualSeed).toBe(scenarioSeed ?? previewSeed);
  }
  return campaign;
}

const projection = (page: Page) =>
  page.evaluate(() => (window as MultiplayerWindow).observedRoomView);
const matchCompanyName = async (page: Page) => {
  const view = (await projection(page))!;
  return view.grids.find(
    ({ seat }) => seat.id === view.game!.multiplayer!.seat,
  )!.seat.name;
};
const captureState = (page: Page) =>
  page.evaluate(() => {
    const view = (window as MultiplayerWindow).observedRoomView;
    return {
      epoch: view?.epoch,
      matchId: view?.matchId,
      seat: view?.game?.multiplayer?.seat,
      scenarioId: view?.game?.scenarioId,
      seed: view?.game?.seed,
      facilities: view?.game?.facilities.length,
      month: view?.game?.date.monthsElapsed,
    };
  });

async function leaveMatch(page: Page) {
  await page.getByRole("button", { name: /^menu/i }).click();
  await page
    .getByRole("dialog", { name: "Game menu" })
    .getByRole("button", { name: "Leave", exact: true })
    .click();
  await expect(entry(page)).toBeVisible();
}

/** Saves are reached from the custom setup of a lobby that this player hosts. */
async function openCampaignSaves(
  page: Page,
  open = (saves: Locator) => saves.click(),
) {
  await entry(page).click();
  await lobby(page).getByRole("button", { name: "Host a game" }).click();
  const saves = page.getByRole("button", {
    name: "Load multiplayer save",
    exact: true,
  });
  await open(saves);
  return page.getByRole("dialog", { name: "Multiplayer saves", exact: true });
}

async function selectSpeed(page: Page, label: string) {
  await clock(page).getByRole("button", { name: label, exact: true }).click();
}

test("desktop menu keyboard journey includes Play online in both directions", async ({
  newIsolatedContext,
}) => {
  const campaign = new V2Campaign(newIsolatedContext);
  const page = await campaign.addPlayer(1280, false);
  await verifyMenuKeyboard(page, "desktop");
});

test("V2 joins immediately by invite and lets the host remove a guest", async ({
  newIsolatedContext,
}) => {
  const campaign = new V2Campaign(newIsolatedContext);
  const host = await campaign.addPlayer(),
    guest = await campaign.addPlayer(390);
  const invite = await campaign.create(host);
  await expect(host.getByTestId("mission-row-999")).toHaveCount(0);
  await expect(
    host.getByRole("button", { name: "Invite a friend to start" }),
  ).toBeDisabled();
  await campaign.requestJoin(guest, "000000" === invite ? "111111" : "000000");
  await expect(lobby(guest).getByRole("alert")).toBeVisible();
  await campaign.requestJoin(guest, invite);
  await campaign.waitForGuest(host, guest);
  const kick = host.getByRole("button", {
    name: "Kick WindyWren",
    exact: true,
  });
  await kick.hover();
  await expect(kick).toContainText("Kick?");
  await kick.click();
  await expect(kick).toHaveCount(0);
  await expect(entry(guest)).toBeVisible();
  await entry(guest).click();
  await campaign.requestJoin(guest, invite);
  await expect(lobby(guest).getByRole("alert")).toHaveText(
    /invitation is no longer available/i,
  );
  expect(campaign.errors).toEqual([]);
});

test(
  "online setup remembers the host's choices after reopening",
  { tag: ["@mobile", "@territorial"] },
  async ({ newIsolatedContext }, info) => {
    const campaign = new V2Campaign(newIsolatedContext);
    const host = await campaign.addPlayer(info.project.use.viewport?.width);
    await campaign.create(host);
    const city = host.getByRole("combobox", { name: "Search playable cities" });
    await city.fill("Helsinki");
    await host
      .getByRole("option", {
        name: "Helsinki (Helsingfors), Finland",
        exact: true,
      })
      .click();
    await setupMode(host, "Custom").click();
    const picks = [
      ["Difficulty", "Hard"],
      ["Starting year", "2040"],
      ["Duration", "40 years"],
      ["Ownership", "Publicly owned utility"],
    ];
    for (const [label, choice] of picks) {
      await host.getByRole("combobox", { name: label, exact: true }).click();
      await host.getByRole("option", { name: choice, exact: true }).click();
    }
    // The starting grid is a button pair, not a select: pick the blend directly.
    await host
      .getByRole("button", { name: "Regional blend", exact: true })
      .click();
    const logo = host.getByRole("combobox", { name: /Logo/ });
    await logo.click();
    await host.getByRole("option", { name: "Sunburst", exact: true }).click();
    await expect(logo).toHaveAccessibleName("Logo: Sunburst");

    await host.getByRole("button", { name: "Back", exact: true }).click();
    await host
      .getByRole("button", { name: "Leave lobby", exact: true })
      .click();
    await entry(host).click();
    await campaign.create(host);

    await expect(city).toHaveValue("Helsinki (Helsingfors), Finland");
    for (const [label, choice] of picks)
      await expect(
        host.getByRole("combobox", { name: label, exact: true }),
      ).toHaveText(choice);
    await expect(
      host.getByRole("button", { name: "Regional blend", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(logo).toHaveAccessibleName("Logo: Sunburst");
    expect(campaign.errors).toEqual([]);
  },
);

test(
  "co-op players cannot use another company's claimed logo",
  { tag: "@mobile" },
  async ({ newIsolatedContext }, info) => {
    const campaign = new V2Campaign(newIsolatedContext);
    const width = info.project.use.viewport?.width ?? 1280;
    const host = await campaign.addPlayer(width);
    const invite = await campaign.create(host);
    const picker = (page: Page) => page.getByRole("combobox", { name: /Logo/ });
    const pick = async (page: Page, name: string) => {
      await picker(page).click();
      await page.getByRole("option", { name, exact: true }).click();
      await expect(picker(page)).toHaveAccessibleName(`Logo: ${name}`);
    };
    await expect(picker(host)).toHaveAccessibleName("Logo: Random");
    await pick(host, "Sunburst");
    const color = (page: Page) => page.getByRole("combobox", { name: /Color/ });
    await color(host).click();
    await host.getByRole("option", { name: "Copper" }).click();
    await expect(color(host)).toHaveAccessibleName("Color: Copper");

    const guest = await campaign.addPlayer(width);
    await campaign.requestJoin(guest, invite);
    await campaign.waitForGuest(host, guest);
    await expect(picker(guest)).toHaveAccessibleName("Logo: Random");
    await color(guest).click();
    await expect(
      guest.getByRole("option", { name: /Copper.*Taken by SolarSam/ }),
    ).toBeDisabled();
    await guest.getByRole("option", { name: "Sunset" }).click();
    await expect(color(guest)).toHaveAccessibleName("Color: Sunset");
    await picker(guest).click();
    const claimed = guest.getByRole("option", {
      name: /Sunburst.*Taken by SolarSam/,
    });
    const available = guest.getByRole("option", { name: "Pylon", exact: true });
    const claimedFilter = await claimed
      .locator("img")
      .evaluate((img) => getComputedStyle(img).filter);
    const ownFilter = await available
      .locator("img")
      .evaluate((img) => getComputedStyle(img).filter);
    expect(claimedFilter).toContain("url(");
    expect(ownFilter).toContain("url(");
    expect(ownFilter).not.toBe(claimedFilter);
    const { badgeSize, buttonSize } = await available.evaluate((button) => ({
      badgeSize: button.querySelector("img")!.getBoundingClientRect().width,
      buttonSize: button.getBoundingClientRect().width,
    }));
    expect(badgeSize).toBeGreaterThanOrEqual(48);
    expect(buttonSize).toBeGreaterThan(badgeSize);
    await expect(claimed).toBeDisabled();
    await claimed.focus();
    await expect(claimed).toBeFocused();
    await guest.keyboard.press("Enter");
    await expect(
      guest.getByRole("option", { name: "Random", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await reviewScreenshot(guest.getByRole("listbox", { name: "Logo" }), {
      path: test.info().outputPath("company-logo-taken.png"),
      animations: "disabled",
      scale: "css",
    });
    await guest.getByRole("option", { name: "Pylon", exact: true }).click();
    await expect(picker(guest)).toHaveAccessibleName("Logo: Pylon");
    await picker(host).click();
    await expect(
      host.getByRole("option", { name: /Pylon.*Taken by WindyWren/ }),
    ).toBeDisabled();
    await host.getByRole("option", { name: "Random", exact: true }).click();
    await picker(guest).click();
    await expect(
      guest.getByRole("option", { name: "Sunburst", exact: true }),
    ).toBeEnabled();
    await guest.getByRole("option", { name: "Sunburst", exact: true }).click();
    await expect(picker(guest)).toHaveAccessibleName("Logo: Sunburst");

    await campaign.start(host);
    for (const page of [host, guest]) {
      const view = (await projection(page))!.game!.multiplayer!;
      const logos = view.utilityLogos!;
      expect(new Set(Object.values(logos)).size).toBe(2);
      const guestSeat = page === guest ? view.seat : view.peers![0].id;
      expect(logos[guestSeat]).toBe("sunburst");
      expect(view.utilityColors?.[guestSeat]).toBe("Rose");
      expect(view.utilityColors?.[view.seat]).toBe(
        page === guest ? "Rose" : "Gold",
      );
      const cashLogo = page.locator("#topbar .gameCompanyLogo");
      if (width < 700) {
        await expect(cashLogo).toBeHidden();
        continue;
      }
      await expect(cashLogo).toBeVisible();
      await expect(cashLogo).toHaveAttribute(
        "data-utility-logo",
        logos[view.seat],
      );
      const badge = (await cashLogo.boundingBox())!;
      const cash = (await page
        .locator("#topbar .gameBalance > .gameStatusValue")
        .boundingBox())!;
      expect(badge.x + badge.width).toBeLessThanOrEqual(cash.x);
      expect(badge.y + badge.height).toBeGreaterThan(cash.y);
    }
    expect(campaign.errors).toEqual([]);
  },
);

test("focus skips a guest who is still exiting after a quick second kick", async ({
  newIsolatedContext,
}) => {
  const campaign = new V2Campaign(newIsolatedContext);
  const [host, ...guests] = await campaign.addPlayers([1280, 1280, 1280]);
  await host.emulateMedia({ reducedMotion: "no-preference" });
  const invite = await campaign.create(host);
  await campaign.join(host, guests, invite);
  for (const name of ["WindyWren", "HydroHal"])
    await expect(
      host.getByRole("button", { name: `Kick ${name}`, exact: true }),
    ).toBeVisible();
  const first = host.getByRole("button", {
    name: "Kick WindyWren",
    exact: true,
  });
  const second = host.getByRole("button", {
    name: "Kick HydroHal",
    exact: true,
  });
  const copyCode = host.getByRole("button", { name: "Copy code", exact: true });
  const handoff = await first.evaluateHandle((button) => {
    const row = button.closest("li")!;
    const roster = row.parentElement!;
    const next = [...roster.querySelectorAll("button")].find(
      (candidate) => candidate !== button,
    )!;
    const state = { reachedNext: false, firstStillExiting: false };
    const observer = new MutationObserver(() => {
      if (!row.inert) return;
      state.reachedNext = document.activeElement === next;
      state.firstStillExiting = row.isConnected;
      // Activate the focused control inside the real exit window, even under
      // a busy renderer. HTMLElement.click uses the keyboard click path.
      next.click();
      observer.disconnect();
    });
    observer.observe(row, { attributeFilter: ["inert"] });
    return state;
  });
  await first.press("Enter");
  await expect(second).toHaveCount(0);
  await expect(copyCode).toBeFocused();
  expect(await handoff.jsonValue()).toEqual({
    reachedNext: true,
    firstStillExiting: true,
  });
  await handoff.dispose();
  expect(campaign.errors).toEqual([]);
});

test(
  "regional co-op rejects an isolated city and starts in Helsinki and Tallinn",
  { tag: "@territorial" },
  async ({ newIsolatedContext }, info) => {
    const campaign = new V2Campaign(newIsolatedContext);
    const width = info.project.use.viewport?.width ?? 1280;
    const [host, guest] = await campaign.addPlayers([width, width], {
      beforeLoad: async (page) => {
        if (campaign.players.indexOf(page) === 1)
          await page.route("**/data/weather/index.json", (route) =>
            route.abort(),
          );
      },
    });
    const invite = await campaign.create(host);
    const city = host.getByRole("combobox", { name: "Search playable cities" });
    await campaign.join(host, [guest], invite);
    await city.fill("Reykjavik");
    await host
      .getByRole("option", { name: "Reykjavik, Iceland", exact: true })
      .click();
    await expect(
      host.getByText(
        "Choose a location with enough nearby cities for 2 players.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      guest.getByText(
        "The host needs to choose a location with enough nearby cities for 2 players.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      guest.getByRole("button", { name: "I'm ready" }),
    ).toBeDisabled();
    await city.fill("Helsingfors");
    await host
      .getByRole("option", {
        name: "Helsinki (Helsingfors), Finland",
        exact: true,
      })
      .click();
    await expect(
      guest.getByRole("button", { name: "I'm ready" }),
    ).toBeEnabled();
    await expect(guest.getByText(/^Starting grids in /)).toHaveCount(0);
    await campaign.start(host);
    expect((await projection(host))!.game!.location.id).toBe("Helsinki");
    expect((await projection(guest))!.game!.location.id).toBe("Tallinn");
    const map = territorialMap(host);
    await expect(map.getByRole("combobox", { name: "Go to city" })).toHaveCount(
      0,
    );
    await reviewScreenshot(
      territorialMap(width < 600 ? guest : host).locator(".territoryMap"),
      {
        path: info.outputPath(`helsinki-tallinn-${width}.png`),
        animations: "disabled",
      },
    );
    for (const city of ["Tallinn", "Helsinki"]) {
      const capital = map.getByRole("button", {
        name: new RegExp(`^Inspect ${city} · `),
      });
      await expect(capital).toBeInViewport({ ratio: 0.9 });
    }
    expect(campaign.errors).toEqual([]);
  },
);

for (const { count, fixedSeed } of [
  { count: 2 },
  { count: 4 },
  // The other 390px failure had five off-camera Solar offers instead of two.
  { count: 2, fixedSeed: 3925958097 },
]) {
  test(
    fixedSeed
      ? `V2 2 players build a Solar connection on seed ${fixedSeed}`
      : `V2 ${count} players share a territorial map and build on their own land`,
    { tag: fixedSeed ? ["@mobile"] : ["@mobile", "@territorial"] },
    async ({ newIsolatedContext }, info) => {
      const seed =
        fixedSeed ??
        (count !== 2 || !info.project.use.isMobile
          ? undefined
          : info.project.use.viewport?.width === 360
            ? 4250868075
            : 1472067303);
      const campaign = await startCustom(
        newIsolatedContext,
        count,
        !!info.project.use.isMobile,
        false,
        info.project.use.viewport?.width,
        seed,
      );
      const [host, ...guests] = campaign.players;
      const buyer = guests.at(-1)!;
      const owned = new Set<string>();
      for (const page of campaign.players) {
        await expect(territorialMap(page)).toBeVisible();
        const game = (await projection(page))!.game!;
        expect(game.multiplayer?.territorial?.seatCount).toBe(count);
        const territory = game.multiplayer!.territorial!;
        expect(territory.startingTileIds).toContain(territory.homeTileId);
        for (const tile of territory.startingTileIds) {
          expect(owned.has(tile)).toBe(false);
          owned.add(tile);
        }
        expect(game.facilities.length).toBeGreaterThan(0);
        for (const facility of game.facilities)
          expect(territory.startingTileIds).toContain(facility.tileId);
        for (const peer of game.multiplayer!.peers!) {
          expect(peer.connected).toBe(!!peer.border);
          expect(
            game.transmission!.lines.some(
              (line) => line.corridorId === peer.corridor.id,
            ),
          ).toBe(!!peer.border);
        }
      }
      if (count === 2) {
        const hostGame = (await projection(host))!.game!;
        const hostHome = hostGame.multiplayer!.territorial!.homeTileId;
        const guestHome = (await projection(buyer))!.game!.multiplayer!
          .territorial!.homeTileId;
        const tiles = multiplayerTerritoryTiles(hostGame);
        const map = territorialMap(host);
        for (const home of [hostHome, guestHome]) {
          const tile = tiles.find(({ id, city }) => id === home && city)!;
          await selectTerritoryMapTile(host, tile, map);
          const city = host.getByRole("dialog").filter({
            has: host.getByRole("button", { name: "Close tile", exact: true }),
          });
          await expect(city).toBeVisible();
          const demand = city.getByRole("region", {
            name: "City demand by use",
          });
          if (home === hostHome) await expect(demand).toBeVisible();
          else await expect(demand).toHaveCount(0);
          await city
            .getByRole("button", { name: "Close tile", exact: true })
            .click();
        }
      }
      // Leave the match paused while rendering four maps and completing the build.
      if (!info.project.use.isMobile && buyer.viewportSize()!.width >= 900) {
        const fleet = await openFleet(buyer);
        const rail = territorialMap(buyer).getByRole("complementary", {
          name: "Build facilities",
        });
        await expect(
          rail.getByRole("button", { name: "Build", exact: true }),
        ).toHaveCount(0);
        const trigger = buyer
          .getByRole("navigation", { name: "Game actions" })
          .getByRole("button", { name: "Build", exact: true });
        await expect(trigger).toHaveId("buildNav");
        await trigger.click();
        const build = buyer.getByRole("region", { name: "Build", exact: true });
        await expect(build).toBeVisible();
        await expect(fleet).toBeVisible();
        await build
          .getByRole("button", { name: "Close Build", exact: true })
          .click();
        await expect(build).toHaveCount(0);
        await expect(fleet).toBeVisible();
        await expect(trigger).toBeFocused();
      } else if (count === 2) {
        const dockBuild = buyer
          .getByRole("navigation", { name: "Game actions" })
          .getByRole("button", { name: "Build", exact: true });
        const project = buyer.getByRole("region", {
          name: "Build",
          exact: true,
        });
        const storage = project.getByRole("tab", {
          name: "Storage",
          exact: true,
        });
        const battery = project
          .getByRole("tabpanel", {
            name: "Storage",
            exact: true,
          })
          .getByRole("button", {
            name: "Select site for Lithium Battery",
            exact: true,
          });
        const generators = project.getByRole("tab", {
          name: "Generators",
          exact: true,
        });
        const close = project.getByRole("button", {
          name: "Close Build",
          exact: true,
        });
        await dockBuild.click();
        await storage.click();
        await close.click();
        await expect(project).toHaveCount(0);
        await dockBuild.click();
        await expect(storage).toHaveAttribute("aria-selected", "true");
        await expect(battery).toBeVisible();
        await generators.click();
        await close.click();
        await expect(project).toHaveCount(0);
        await buyer.keyboard.press("Shift+s");
        await expect(storage).toHaveAttribute("aria-selected", "true");
        await expect(battery).toBeVisible();
        await generators.click();
        await close.click();
      }
      const buyerGame = (await projection(buyer))!.game!;
      if (seed !== undefined) expect(buyerGame.seed).toBe(seed);
      const before = buyerGame.facilities.length;
      const site = multiplayerTerritoryTiles(buyerGame).find(
        (tile) =>
          buyerGame.multiplayer!.territorial!.startingTileIds.includes(
            tile.id,
          ) &&
          !tile.city &&
          tileFitsFacility(tile, { fuel: "Wind", peakW: sliderTickToW(10) }) &&
          !buyerGame.facilities.some(({ tileId }) => tileId === tile.id),
      );
      if (!site)
        throw new Error("Expected an owned vacant plot for 20 MW of wind");
      await selectTerritoryMapTile(buyer, site, territorialMap(buyer));
      await buyer
        .getByRole("button", { name: "Build here", exact: true })
        .click();
      await buyer
        .getByRole("button", { name: "Review purchase of Wind", exact: true })
        .click();
      await buyer.getByRole("button", { name: "Loan", exact: true }).click();
      await expect
        .poll(async () => (await captureState(buyer)).facilities)
        .toBe(before + 1);
      const afterWind = (await projection(buyer))!.game!;
      expect(
        afterWind.facilities.find(({ tileId }) => tileId === site.id)?.name,
      ).toBe("Wind");
      if (count === 2) {
        const build = await openBuild(buyer);
        // The intent is the smallest buildable: the shared slider's floor is the
        // demand-derived minimum, which a raw fill of "0" no longer reaches.
        await minMapProjectCapacity(build, false);
        const capacity = build.getByRole("slider", {
          name: "Generator capacity",
          exact: true,
        });
        const minTick = Number((await capacity.getAttribute("min")) ?? "0");
        await expect(capacity).toHaveValue(String(minTick));
        const floorW = sliderTickToW(minTick);
        await build
          .getByRole("button", { name: "Select site for Solar" })
          .click();
        const adjacent = await solarConnectionTarget(buyer, afterWind, floorW);
        const tileId = await adjacent.getAttribute("data-map-target");
        await adjacent.press("Enter");
        const combined = buyer.getByRole("dialog", {
          name: /^\S+W Solar \+ Connection$/,
        });
        await expect(
          combined.getByRole("table", { name: "Cash and loan comparison" }),
        ).toBeVisible();
        await expect(
          combined.getByRole("button", { name: "Cancel" }),
        ).toBeVisible();
        await reviewScreenshot(combined, {
          path: info.outputPath("shared-site-build-review.png"),
          animations: "disabled",
        });
        await combined
          .getByRole("button", { name: "Cash", exact: true })
          .click();
        await expect(combined).toHaveCount(0);
        await expect
          .poll(async () => {
            const game = (await projection(buyer))!.game!;
            return (
              !!game.multiplayer!.territorial!.claims.find(
                (claim) => claim.tileId === tileId && claim.price > 0,
              ) &&
              game.facilities.some(
                (facility) =>
                  facility.tileId === tileId && facility.name === "Solar",
              )
            );
          })
          .toBe(true);
        await expect
          .poll(
            async () =>
              (await projection(host))!.game!.multiplayer!.tileOwners?.[
                tileId as FrontierTerritoryId
              ]?.seat,
          )
          .toBe(buyerGame.multiplayer!.seat);
      }
      if (count === 4) {
        await Promise.all(
          campaign.players.map((page) =>
            expect(
              territorialMap(page).locator("canvas.territory3DCanvas"),
            ).toHaveAttribute("data-renderer", "ready"),
          ),
        );
        // Both phone widths exercise four live seats and a real purchase.
        // The complete clock and leave/checkpoint path runs at these widths with two seats.
        if (info.project.use.isMobile) {
          await expect(clock(buyer)).toBeVisible();
          expect(campaign.errors).toEqual([]);
          return;
        }
      }
      for (const page of guests) await selectSpeed(page, "slow speed");
      const buyerName = await matchCompanyName(buyer);
      const hostName = await matchCompanyName(host);
      const expectBuyerSpeed = (speed: string) =>
        Promise.all(
          campaign.players.map((page) =>
            expect(clock(page)).toHaveAccessibleDescription(
              new RegExp(`${buyerName}(?: \\(you\\))? selected ${speed}×`),
            ),
          ),
        );
      // The buyer sends the last guest command. Let every seat replay through it
      // while the host still holds time, before adding simulation ticks to the stream.
      await expectBuyerSpeed("1");
      await selectSpeed(host, "ultra speed");
      await expect(clock(host)).toHaveAccessibleDescription(
        new RegExp(`${hostName} \\(you\\) selected 24×`),
      );
      await settleSharedClock(campaign.players, "SLOW", 20000);
      await selectSpeed(host, "pause");
      await selectSpeed(buyer, "normal speed");
      for (const page of campaign.players)
        await expect(clock(page)).toHaveAttribute(
          "data-active-speed",
          "PAUSED",
        );
      await expectBuyerSpeed("3");
      await selectSpeed(host, "ultra speed");
      await settleSharedClock(
        campaign.players,
        count === 2 ? "NORMAL" : "SLOW",
        20000,
      );
      await leaveMatch(buyer);
      await leaveMatch(host);
      await expect
        .poll(
          async () =>
            (await campaign.fixture.checkpoint())?.grids.at(-1)?.facilities
              .length,
        )
        .toBe(before + (count === 2 ? 2 : 1));
      expect(campaign.errors).toEqual([]);
    },
  );
}

test(
  "V2 companies trade when border tiles finish connecting",
  { tag: ["@mobile", "@territorial"] },
  async ({ newIsolatedContext }, info) => {
    const compact = !!info.project.use.isMobile;
    const width = info.project.use.viewport?.width;
    const campaign = await startCustom(
      newIsolatedContext,
      2,
      compact,
      false,
      width,
    );
    const [host, guest] = campaign.players;
    const hostId = (await projection(host))!.game!.multiplayer!.seat;
    const guestId = (await projection(guest))!.game!.multiplayer!.seat;
    const hostGame = () => projection(host).then((view) => view!.game!);
    const openingBorder = (await hostGame()).multiplayer!.peers![0].border;
    await expect(
      territorialMap(host).locator("canvas.territory3DCanvas"),
    ).toHaveAttribute("data-renderer", "ready");
    await host.mouse.move(1, 1);
    if (!compact && process.env.REVIEW_SCREENSHOT_DIR) {
      const viewport = territorialMap(host).locator(".territoryMapViewport");
      const openingScale = Number(
        await viewport.getAttribute("data-camera-scale"),
      );
      const bounds = (await viewport.boundingBox())!;
      await host.mouse.move(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      await host.mouse.wheel(0, 340);
      await expect
        .poll(async () =>
          Number(await viewport.getAttribute("data-camera-scale")),
        )
        .toBeLessThan(openingScale);
      await host.mouse.move(1, 1);
      await reviewScreenshot(host, {
        path: info.outputPath("territorial-desktop.png"),
        animations: "disabled",
      });
    }
    await claimToPeerBorder(
      host,
      guestId,
      hostGame,
      compact && width === 390
        ? () =>
            reviewScreenshot(host, {
              path: info.outputPath("territorial-phone.png"),
              animations: "disabled",
            })
        : undefined,
    );
    await expect
      .poll(async () => (await hostGame()).multiplayer!.peers![0].border)
      .toBeTruthy();
    await expect
      .poll(
        async () =>
          (await projection(guest))!.game!.multiplayer!.peers![0].border,
      )
      .toBeTruthy();

    for (const page of [host, guest])
      await page
        .getByRole("button", { name: "Agreements", exact: true })
        .click();
    if (!openingBorder) {
      for (const page of [host, guest]) {
        await expect(
          page.getByText(
            "Power can flow once both tile connections are complete.",
          ),
        ).toBeVisible();
        expect((await projection(page))!.game!.transmission!.lines).toEqual([]);
      }
      for (const page of [host, guest]) await selectSpeed(page, "fast speed");
    }
    for (const page of [host, guest]) {
      await expect(
        page.getByRole("region", { name: "Co-op agreement rules" }),
      ).toBeVisible();
      const peer = (await projection(page))!.game!.multiplayer!.peers![0];
      expect(peer.endpoints).toBeDefined();
      expect(peer.connected).toBe(true);
    }
    if (!openingBorder) await selectSpeed(host, "pause");
    await leaveMatch(guest);
    await leaveMatch(host);
    const saved = await campaign.fixture.checkpoint();
    expect(saved?.grids.map(({ location }) => location.id)).toEqual([
      "SF",
      "Sacramento",
    ]);
    expect(
      saved?.grids.find((grid) => grid.multiplayer?.seat === hostId)
        ?.multiplayer?.territorial?.claims.length,
    ).toBeGreaterThan(0);
    expect(saved?.edges[0].ratingW).toBeGreaterThan(0);
    expect(campaign.errors).toEqual([]);
  },
);

test("V2 restores the confirmed save with the original host and keeps both company seats", async ({
  newIsolatedContext,
}) => {
  const campaign = await startCustom(newIsolatedContext, 2, false);
  const [host, guest] = campaign.players;
  const original = await Promise.all(campaign.players.map(captureState));
  expect(original[0].seat).toBeTruthy();
  expect(original[1].seat).toBeTruthy();
  expect(original[0].seat).not.toBe(original[1].seat);
  await leaveMatch(guest);
  await leaveMatch(host);
  const confirmed = await campaign.fixture.checkpoint();
  expect(confirmed?.matchId).toBe(original[0].matchId);
  await campaign.resume(host);
  expect(campaign.fixture.hostSeat(host)).toBe(campaign.fixture.seatId(host));
  for (const [index, page] of campaign.players.entries()) {
    const now = await captureState(page);
    expect(now.matchId).toBe(original[index].matchId);
    expect(now.seat).toBe(original[index].seat);
    expect(now.epoch).not.toBe(original[index].epoch);
    await expect(clock(page)).toHaveAttribute("data-active-speed", "PAUSED");
  }
  expect(campaign.errors).toEqual([]);
});

test("co-op forecasts both companies and reports a team win without a leaderboard", async ({
  newIsolatedContext,
}) => {
  const campaign = await startCustom(newIsolatedContext, 2, false, true);
  const [host, guest] = campaign.players;
  await leaveMatch(guest);
  const roomId = campaign.fixture.roomId(host);
  await leaveMatch(host);
  const saved = (await campaign.fixture.checkpoint(roomId))!;
  const term = saved.spec.customScenario!.durationMonths;
  const beforeRollover = term * MINUTES_PER_MONTH - 8 * TICK_MINUTES;
  for (const game of saved.grids) {
    const offset = beforeRollover - game.date.minute;
    game.date = getDateFromMinute(beforeRollover, game.startingYear);
    game.monthlyHistory = Array.from({ length: term - 1 }, (_, index) => {
      const month = term - 2 - index;
      const date = getDateFromMinute(
        month * MINUTES_PER_MONTH,
        game.startingYear,
      );
      return {
        ...EMPTY_HISTORY,
        year: date.year,
        month: date.monthNumber,
        supplyWh: 1e12,
        demandWh: 1e12,
      };
    });
    for (const tick of game.timeline) tick.minute += offset;
    getTimeFromTimeline(beforeRollover, game.timeline)!.cash = 1e9;
  }
  await campaign.fixture.replaceCheckpoint(saved, roomId);
  await campaign.resume(host);
  const names = await Promise.all(campaign.players.map(matchCompanyName));
  for (const page of campaign.players) {
    const panel = page.getByRole("region", { name: "Scenario", exact: true });
    await openPane(
      panel,
      page.getByRole("button", { name: "Scenario", exact: true }),
    );
    const outlook = panel.getByRole("region", { name: "Team score outlook" });
    await expect(outlook).toContainText("Combined score now");
    for (const name of names)
      await expect(
        outlook.getByRole("listitem").filter({ hasText: name }),
      ).toContainText("Projected win");
  }
  await Promise.all(
    campaign.players.map((page) =>
      clock(page)
        .getByRole("button", { name: "slow speed", exact: true })
        .click(),
    ),
  );
  for (const [index, page] of campaign.players.entries()) {
    const result = page.getByRole("dialog", { name: "Match complete" });
    await expect(result).toContainText("Every company won!");
    await expect(
      result.getByRole("group", { name: /^Combined score .+ points$/ }),
    ).toBeVisible();
    const rowCounts = await result
      .locator(".coopMatchMetrics")
      .evaluateAll((lists) =>
        lists.map((list) => {
          const rows = new Map<number, number>();
          for (const metric of list.children) {
            const top = metric.getBoundingClientRect().top;
            rows.set(top, (rows.get(top) ?? 0) + 1);
          }
          return [...rows.values()];
        }),
      );
    expect(rowCounts).toEqual(
      index
        ? [
            [2, 2],
            [2, 2],
          ]
        : [[4], [4]],
    );
    await reviewScreenshot(result, {
      path: test
        .info()
        .outputPath(`coop-result-${index ? "390-dark" : "1280-light"}.png`),
      animations: "disabled",
      scale: "css",
    });
  }
  const result = host.getByRole("dialog", { name: "Match complete" });
  await expect(
    result.getByText(
      /Checking the leaderboard|Your team placed|Couldn’t submit the team score|didn’t change the top 10/,
    ),
  ).toHaveCount(0);
  await result.getByRole("button", { name: "Return to lobby" }).click();
  await expect(
    host.getByRole("region", { name: "Co-op high scores" }),
  ).toHaveCount(0);
  const { scoreRequests } = campaign.fixture;
  const standardRequests = scoreRequests.slice(0, campaign.customStartIndex);
  for (const player of [host, guest])
    expect(standardRequests.some(({ page }) => page === player)).toBe(true);
  expect(
    scoreRequests.filter(({ operation }) => operation === "scores/submit"),
  ).toHaveLength(0);
  expect(scoreRequests.slice(campaign.customStartIndex)).toHaveLength(0);
  expect(campaign.errors).toEqual([]);
});

test("V2 saves are named for their players and Delete removes one at once", async ({
  newIsolatedContext,
}) => {
  const campaign = await startCustom(newIsolatedContext, 2, false);
  const [host, guest] = campaign.players;
  await leaveMatch(guest);
  await leaveMatch(host);
  const confirmed = await campaign.fixture.checkpoint();
  // Reopen with a cold customer-data cache and hold the response until the
  // compact save control has focus in the loading header.
  let releaseCustomers!: () => void;
  const customers = new Promise<void>((resolve) => {
    releaseCustomers = resolve;
  });
  await guest.route(`**${DATA_CENTER_CUSTOMERS_URL}`, async (route) => {
    await customers;
    await route.continue();
  });
  await guest.reload();
  const library = await openCampaignSaves(guest, async (saves) => {
    await saves.focus();
    await guest.setViewportSize({ width: 360, height: 640 });
    await expect(saves).toHaveText("");
    await expect(saves).toBeFocused();
    releaseCustomers();
    await expect(guest.getByRole("group", { name: "Game mode" })).toBeVisible();
    const assertion = "the save button keeps focus when setup loads";
    await test.step(assertion, async () => {
      await expect(saves).toBeFocused();
    });
    await test.info().attach(`repair-proof:${assertion}`, {
      body: "The compact save button retains keyboard focus after loading.",
      contentType: "text/plain",
    });
    await guest.keyboard.press("Enter");
  });
  // Every multiplayer save is the same scenario, so a save is named for who played it.
  // (The dialog's own title is also a level-2 heading, so match the save's name.)
  await expect(
    library.getByRole("heading", { level: 2, name: /\S+, \S+/ }),
  ).toHaveCount(1);
  await expect(library.getByText("Custom Game")).toHaveCount(0);
  const actions = library.getByRole("button", { name: /^Actions for / });
  await actions.click();
  await expect(guest.getByRole("menuitem")).toHaveText(["Delete"]);
  await guest.getByRole("menuitem", { name: "Delete", exact: true }).click();
  // No confirmation or explanation: the save is gone from this account's list.
  await expect(library.getByText("No multiplayer saves yet")).toBeVisible();
  await expect(guest.getByRole("dialog", { name: /Delete/ })).toHaveCount(0);
  const hostLibrary = await openCampaignSaves(host);
  await expect(hostLibrary.getByRole("button", { name: "Load" })).toBeVisible();
  expect(await campaign.fixture.checkpoint()).toEqual(confirmed);
  expect(campaign.errors).toEqual([]);
});

test("V2 rejects stale guest authority and reconnects to the original host", async ({
  newIsolatedContext,
}) => {
  const campaign = await startCustom(newIsolatedContext, 2, false);
  const [host, guest] = campaign.players;
  for (const page of campaign.players) await selectSpeed(page, "slow speed");
  // A replica baseline can request fresh consent after the initial votes.
  await settleSharedClock(campaign.players, "SLOW", 20000);
  await expect(clock(host)).toHaveAttribute("data-active-speed", "SLOW");
  const original = await captureState(guest);
  const gameControl = clock(guest).getByRole("button", {
    name: "slow speed",
  });
  await gameControl.focus();
  const operationCount = campaign.fixture.operations.length;
  campaign.fixture.loseAuthority(guest);
  const warning = guest.getByRole("dialog", {
    name: "Multiplayer connection",
    exact: true,
  });
  await expect(warning).toHaveAccessibleDescription(
    /(?:waiting for the host|connection .* was interrupted).*Reconnect to get back into this match/i,
  );
  const reconnect = warning.getByRole("button", {
    name: "Reconnect",
    exact: true,
  });
  await expect(reconnect).toBeFocused();
  await expect(
    warning.getByRole("button", { name: "Return to main menu", exact: true }),
  ).toBeVisible();
  await guest.keyboard.press("Escape");
  await expect(warning).toBeVisible();
  await campaign.fixture.disconnect(guest);
  await reconnect.click();
  await expect
    .poll(() =>
      campaign.fixture.operations
        .slice(operationCount)
        .some(
          ({ page, operation, status }) =>
            page === guest && operation === "room/reconnect" && status === 503,
        ),
    )
    .toBe(true);
  await expect(warning).toBeVisible();
  await expect(reconnect).toBeEnabled();
  const viewSequence = () =>
    guest.evaluate(() => (window as MultiplayerWindow).viewSequence ?? 0);
  const beforeReconnect = await viewSequence();
  campaign.fixture.reconnect(guest);
  campaign.fixture.restoreAuthority(guest);
  await reconnect.click();
  await expect
    .poll(() =>
      campaign.fixture.operations
        .slice(operationCount)
        .some(
          ({ page, operation, status }) =>
            page === guest && operation === "transfer/get" && status === 200,
        ),
    )
    .toBe(true);
  await expect(warning).toBeHidden();
  await expect(gameControl).toBeFocused();
  await expect.poll(viewSequence).toBeGreaterThan(beforeReconnect);
  expect(await captureState(guest)).toMatchObject({
    epoch: original.epoch,
    matchId: original.matchId,
    seat: original.seat,
  });
  for (const page of campaign.players) await selectSpeed(page, "normal speed");
  for (const page of campaign.players)
    await expect(clock(page)).toHaveAttribute("data-active-speed", "NORMAL");
  expect(campaign.errors).toEqual([]);
});

test(
  "V2 routes an expired multiplayer session through the confirmed save",
  { tag: "@mobile" },
  async ({ newIsolatedContext }, info) => {
    const compact = !!info.project.use.isMobile;
    const campaign = await startCustom(newIsolatedContext, 2, compact);
    const [host, guest] = campaign.players;
    if (compact) await guest.setViewportSize({ width: 360, height: 640 });
    const original = await Promise.all(campaign.players.map(captureState));
    const confirmed = await campaign.fixture.checkpoint();
    expect(confirmed?.matchId).toBe(original[1].matchId);
    for (const page of campaign.players) await selectSpeed(page, "slow speed");
    await expect
      .poll(async () => (await projection(guest))?.revision ?? 0)
      .toBeGreaterThan(confirmed!.revision);
    campaign.fixture.loseAuthority(guest);
    const interrupted = guest.getByRole("dialog", {
      name: "Multiplayer connection",
      exact: true,
    });
    await expect(interrupted).toBeVisible();
    await reviewScreenshot(interrupted, {
      path: info.outputPath("multiplayer-reconnect.png"),
      animations: "disabled",
    });

    campaign.fixture.expireHost();
    // Keep the background room/state requests unavailable until the explicit
    // reconnect learns the lease expired. A poll can otherwise close the dialog first.
    const reconnectStart = campaign.fixture.operations.length;
    await interrupted
      .getByRole("button", { name: "Reconnect", exact: true })
      .click();

    const ended = guest.getByRole("dialog", {
      name: "This match isn't open",
      exact: true,
    });
    expect(campaign.fixture.hostSeat(guest)).not.toBe(
      campaign.fixture.seatId(guest),
    );
    await expect(ended).toHaveAccessibleDescription(
      /Wait for the host to continue it/,
    );
    expect(campaign.fixture.operations.slice(reconnectStart)).toContainEqual(
      expect.objectContaining({
        page: guest,
        operation: "room/reconnect",
        status: 200,
      }),
    );
    await expect(guest.getByRole("dialog")).toHaveCount(1);
    await expect(ended.getByRole("button")).toHaveCount(1);
    const returnToMenu = ended.getByRole("button", {
      name: "Return to main menu",
      exact: true,
    });
    expect((await returnToMenu.boundingBox())?.height).toBeGreaterThanOrEqual(
      compact ? 44 : 40,
    );
    const bounds = await ended.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(compact ? 360 : 1280);
    await reviewScreenshot(ended, {
      path: info.outputPath("multiplayer-session-ended.png"),
      animations: "disabled",
    });
    await guest.keyboard.press("Escape");
    await expect(ended).toBeVisible();

    const restoredStart = campaign.fixture.operations.length;
    campaign.fixture.restoreAuthority(guest);
    await expect
      .poll(() =>
        campaign.fixture.operations
          .slice(restoredStart)
          .some(
            ({ page, operation, status }) =>
              page === guest && operation === "room/state" && status === 200,
          ),
      )
      .toBe(true);
    const renewedOutageStart = campaign.fixture.operations.length;
    campaign.fixture.loseAuthority(guest);
    await expect
      .poll(
        () =>
          campaign.fixture.operations
            .slice(renewedOutageStart)
            .filter(
              ({ page, operation, status }) =>
                page === guest && operation === "room/state" && status === 503,
            ).length,
      )
      .toBeGreaterThanOrEqual(3);
    await expect(ended).toBeVisible();

    const exitStart = campaign.fixture.operations.length;
    await returnToMenu.click();
    await expect(entry(guest)).toBeFocused();
    expect(
      campaign.fixture.operations
        .slice(exitStart)
        .filter(
          ({ page, operation }) =>
            page === guest && operation === "save/publish",
        ),
    ).toHaveLength(0);
    expect(await campaign.fixture.checkpoint()).toEqual(confirmed);
    campaign.fixture.restoreAuthority(guest);

    const hostExitStart = campaign.fixture.operations.length;
    await leaveMatch(host);
    const assertion = "The host can leave after its room lease expires";
    await test.step(assertion, async () => {
      await expect
        .poll(() =>
          campaign.fixture.operations
            .slice(hostExitStart)
            .filter(
              ({ page, operation }) =>
                page === host && operation === "room/leave",
            )
            .map(({ status }) => status),
        )
        .toEqual([200]);
      await info.attach(`repair-proof:${assertion}`, {
        body: "The expired room accepted the host's leave request.",
        contentType: "text/plain",
      });
    });
    await campaign.resume(host);
    for (const [index, page] of campaign.players.entries()) {
      await expect(grid(page)).toBeVisible();
      expect(await captureState(page)).toMatchObject({
        matchId: confirmed!.matchId,
        seat: original[index].seat,
      });
      expect((await captureState(page)).epoch).not.toBe(original[index].epoch);
    }
    expect(campaign.errors).toEqual([]);
  },
);

test("V2 speed controls fit the toolbar and expose shared status", async ({
  newIsolatedContext,
}) => {
  const fixedSeedContext: NewIsolatedContext = async (options) => {
    const context = await newIsolatedContext(options);
    await context.addInitScript(() => {
      Math.random = () => 0.25;
    });
    return context;
  };
  const campaign = await startCustom(fixedSeedContext, 2, false, true);
  const [host, guest] = campaign.players;
  const [hostName, guestName] = await Promise.all(
    campaign.players.map(matchCompanyName),
  );
  for (const page of campaign.players) await selectSpeed(page, "slow speed");
  const menuButton = (page: Page) =>
    page.locator("#topbar").getByRole("button", { name: "menu", exact: true });
  const expectSharedToolbarRow = async (page: Page) => {
    const menuBox = (await menuButton(page).boundingBox())!;
    const optionsBox = (await clock(page).boundingBox())!;
    const menuCenter = menuBox.y + menuBox.height / 2;
    const speedCenter = optionsBox.y + optionsBox.height / 2;
    expect(
      Math.abs(menuCenter - speedCenter),
      `the menu and shared speed controls share one row at ${page.viewportSize()!.width}px`,
    ).toBeLessThanOrEqual(1);
    return { menuBox, optionsBox };
  };
  const compactDateAndHour = /^[A-Z][a-z]{2}'\d{2} (?:[1-9]|1[0-2])[ap]m$/;
  const clockReadoutReachable = (part: Locator) =>
    part.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return element.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      );
    });
  for (const width of [1440, 1280, 800, 700, 699, 390, 360]) {
    const player = width < 700 ? guest : host;
    await player.setViewportSize({ width, height: 900 });
    await expect(player.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(clock(player)).toBeInViewport();
    const calendar = player.getByRole("group", { name: "Game clock" });
    await expect(calendar).toBeInViewport({ ratio: 1 });
    const options = clock(player).getByRole("button");
    await expect(options).toHaveCount(5);
    const logo = player.locator("#topbar .gameCompanyLogo");
    const cash = player.locator("#topbar .gameBalance > .gameStatusValue");
    const profit = player.locator("#topbar .gameMonthlyProfit");
    await expect(cash).toBeInViewport({ ratio: 1 });
    await expect(profit).toBeInViewport({ ratio: 1 });
    if (width < 700) {
      await test.step("the company badge is hidden on phones", async () => {
        await expect(logo).toBeHidden();
        await test
          .info()
          .attach("repair-proof:the company badge is hidden on phones", {
            body: "passed",
            contentType: "text/plain",
          });
      });
    } else {
      await expect(logo).toBeInViewport({ ratio: 1 });
      const logoBox = (await logo.boundingBox())!;
      const cashBox = (await cash.boundingBox())!;
      const face = (await calendar.locator(".gameClockFace").boundingBox())!;
      await test.step("the company badge matches the clock face", async () => {
        expect(logoBox.width).toBeCloseTo(face.width);
        expect(logoBox.height).toBeCloseTo(face.height);
        await test
          .info()
          .attach("repair-proof:the company badge matches the clock face", {
            body: "passed",
            contentType: "text/plain",
          });
      });
      expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(cashBox.x);
      expect(logoBox.y + logoBox.height).toBeGreaterThan(cashBox.y);
    }
    for (const option of await options.all())
      await expect(option).toBeInViewport({ ratio: 1 });
    if (width <= 390) {
      const readouts = [calendar, cash, profit];
      const [dateStyle, cashStyle, profitStyle] = await Promise.all(
        readouts.map((readout) =>
          readout.evaluate((element) => {
            const { fontSize, fontWeight, lineHeight, letterSpacing } =
              getComputedStyle(element);
            return { fontSize, fontWeight, lineHeight, letterSpacing };
          }),
        ),
      );
      expect(
        [cashStyle, profitStyle],
        "date, cash and profit have the same text styling",
      ).toEqual([dateStyle, dateStyle]);
      const [dateBox, cashBox, profitBox] = await Promise.all(
        readouts.map(async (readout) => (await readout.boundingBox())!),
      );
      expect(
        Math.abs(cashBox.y - dateBox.y - (profitBox.y - cashBox.y)),
        "the three readouts are evenly spaced",
      ).toBeLessThanOrEqual(0.5);
      await expect(
        calendar,
        "the phone shows the date followed by the hour",
      ).toHaveText(compactDateAndHour);
      await expect(calendar.locator(".gameClockFace")).toHaveCount(0);
      const { menuBox, optionsBox } = await expectSharedToolbarRow(player);
      expect(Math.min(menuBox.width, menuBox.height)).toBeGreaterThanOrEqual(
        44,
      );
      for (const box of [dateBox, cashBox, profitBox]) {
        expect(box.x).toBeGreaterThanOrEqual(menuBox.x + menuBox.width - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(optionsBox.x + 1);
      }
      expect(
        await clockReadoutReachable(calendar),
        "the forecast touch target leaves the clock reachable",
      ).toBe(true);
      expect(
        await profit.evaluate((button) => {
          const { left, right, top, bottom, height } = button
            .closest(".gameBalance")!
            .getBoundingClientRect();
          return (
            height >= 44 &&
            document.elementFromPoint(left + 1, top + 1) === button &&
            document.elementFromPoint(right - 1, bottom - 1) === button
          );
        }),
        "the forecast has a 44px touch target inside the balance area",
      ).toBe(true);
      await profit.click({ trial: true });
      for (const option of await options.all()) {
        const { width, height } = (await option.boundingBox())!;
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
        await option.click({ trial: true });
      }
    }
    await expect(async () => {
      const gap = await clock(player).evaluate((group) => {
        const toolbar = group.closest(".MuiToolbar-root")!;
        const edge =
          toolbar.getBoundingClientRect().right -
          parseFloat(getComputedStyle(toolbar).paddingRight);
        return edge - group.getBoundingClientRect().right;
      });
      expect(Math.abs(gap)).toBeLessThanOrEqual(1);
    }).toPass();
    await expect(clock(player)).toHaveAccessibleDescription(
      new RegExp(`${player === host ? guestName : hostName} selected 1×`),
    );
  }
  await reviewScreenshot(guest.locator("#appbar"), {
    path: test.info().outputPath("v2-mobile-speed.png"),
    animations: "disabled",
  });
  const openSettings = async () => {
    await menuButton(guest).click();
    await guest
      .getByRole("dialog", { name: "Game menu" })
      .getByRole("button", { name: "Settings", exact: true })
      .click();
  };
  const back = guest.getByRole("button", { name: "Back", exact: true });
  await openSettings();
  await guest
    .getByRole("group", { name: "Clock type" })
    .getByRole("button", { name: "Digital", exact: true })
    .click();
  await back.click();
  const guestCalendar = guest.getByRole("group", { name: "Game clock" });
  await expect(guestCalendar).toHaveText(compactDateAndHour);
  await expect(guestCalendar).toBeInViewport({ ratio: 1 });
  await expectSharedToolbarRow(guest);
  expect(await clockReadoutReachable(guestCalendar)).toBe(true);

  await openSettings();
  await guest
    .getByRole("combobox", { name: "Interface scale" })
    .selectOption("1.5");
  await back.click();
  await expect(guest.locator("html")).toHaveAttribute(
    "data-interface-scale",
    "1.5",
  );
  await expect(guestCalendar).toHaveText(compactDateAndHour);
  await expect(guestCalendar).toBeInViewport({ ratio: 1 });
  for (const option of await clock(guest).getByRole("button").all())
    await expect(option).toBeInViewport({ ratio: 1 });
  for (const player of campaign.players)
    await selectSpeed(player, "ultra speed");
  await expect(clock(guest)).toHaveAttribute("data-active-speed", "ULTRA");
  await expect(async () => {
    const { rows, offset } = await clock(guest).evaluate((group) => {
      const buttons = Array.from(group.querySelectorAll("button")).map(
        (button) => button.getBoundingClientRect(),
      );
      const thumb = getComputedStyle(group, "::before");
      const x =
        group.getBoundingClientRect().x +
        parseFloat(thumb.left) +
        new DOMMatrix(thumb.transform).m41 +
        parseFloat(thumb.width) / 2;
      return {
        rows: new Set(buttons.map((button) => button.y)).size,
        offset: Math.abs(buttons[4].x + buttons[4].width / 2 - x),
      };
    });
    expect(rows).toBe(1);
    expect(offset).toBeLessThan(1);
  }).toPass();
  const enlargedClock = (await clock(guest).boundingBox())!;
  const enlargedMenu = (await menuButton(guest).boundingBox())!;
  expect(enlargedClock.y).toBeGreaterThanOrEqual(
    enlargedMenu.y + enlargedMenu.height,
  );
  expect(campaign.errors).toEqual([]);
});

const cooperativeMod = (published: boolean): InstalledMod => ({
  key: "local:cooperative-grid",
  source: "local",
  enabled: true,
  ...(published ? { workshopId: "777" } : {}),
  pack: {
    schemaVersion: 1,
    gameApi: 1,
    id: "cooperative-grid",
    title: "Cooperative Grid",
    creator: "Community engineer",
    version: "1.0",
    description: "Choose funding for your grid before its first month begins.",
    seed: 42,
    baseScenarioId: 999,
    officialArcs: [],
    scenario: {
      durationMonths: 6,
      startingYear: 2020,
      startingCustomers: 10000,
      cash: 1000000000,
      dollarsPerkWh: 0.2,
    },
    objectives: [
      {
        id: "affordable",
        label: "Keep bills affordable",
        metric: "monthlyBilledRate",
        maxDollarsPerKWh: 1,
        fromMonth: 1,
        throughMonth: 6,
      },
    ],
    choices: [
      {
        id: "funding",
        title: "Grid funding",
        prompt: "Choose whether your company accepts support.",
        dueMonth: 1,
        options: [
          {
            id: "accept",
            label: "Accept funding",
            description: "Receive support for your own grid.",
            message: "Your company accepted funding.",
            grantDollars: 1000000,
          },
          {
            id: "decline",
            label: "Keep the current plan",
            description: "Keep your current plan without a grant.",
            message: "Your company kept its current plan.",
            costDollars: 0,
          },
        ],
      },
    ],
    events: [
      {
        id: "announced-support",
        title: "Opening grid support",
        message: "Operating costs fall for your grid.",
        preview: "Operating costs will fall for your grid.",
        startMonth: 1,
        durationMonths: 2,
        effects: { operatingCostMultipliersByFuel: { "Natural Gas": 0.9 } },
      },
      {
        id: "hidden-change",
        title: "Private surprise",
        message: "Supply conditions change for your grid.",
        startMonth: 4,
        durationMonths: 1,
        visibility: "surprise",
        effects: { outputMultipliersByFuel: { "Natural Gas": 0.9 } },
      },
    ],
  },
});

/** Observe the real projection worker boundary; requests and replies are passed through intact. */
async function observeNativeForecasts(page: Page) {
  await page.addInitScript(() => {
    const target = window as MultiplayerWindow;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private readonly observationId: number;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.observationId = target.nativeWorkerSequence =
          (target.nativeWorkerSequence ?? 0) + 1;
        this.addEventListener("message", (event) => {
          if (event.data.transport)
            (target.nativeForecastReplies ??= []).push(
              `${this.observationId}:${event.data.requestId}`,
            );
        });
      }
      postMessage(
        message: unknown,
        options?: Transferable[] | StructuredSerializeOptions,
      ) {
        if (
          message &&
          typeof message === "object" &&
          "game" in message &&
          "now" in message &&
          "requestId" in message
        ) {
          const request = message as { requestId: number; game: GameType };
          (target.nativeForecasts ??= []).push({
            id: `${this.observationId}:${request.requestId}`,
            scenarioId: request.game.scenarioId,
            hasCustomScenario: request.game.customScenario !== undefined,
            seed: request.game.seed,
            loads: request.game.loadAdditions.map((load) => ({ ...load })),
            responses: request.game.worldEvents.occurrences
              .filter((event) => typeof event.attributes.choice === "string")
              .map((event) => ({
                key: event.key,
                optionId: String(event.attributes.choice),
              })),
          });
        }
        if (Array.isArray(options)) super.postMessage(message, options);
        else super.postMessage(message, options);
      }
    };
  });
}

async function buyNativeBackup(page: Page, peakW: number, rate: number) {
  const build = await openBuild(page);
  await build.getByRole("tab", { name: "Generators", exact: true }).click();
  await setMapProjectCapacity(build, false, String(wToSliderTick(peakW)));
  await expect(build.locator("#construction-capacity")).toContainText(
    /50\s?MW/,
  );
  const purchase = await reviewBuildProject(build, "Natural Gas Peaker");
  await purchase.getByRole("button", { name: "Loan", exact: true }).click();
  await expect(purchase).toHaveCount(0);
  await expect(build).toHaveCount(0);
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  await openPane(
    programs,
    page.getByRole("button", { name: "Programs", exact: true }),
  );
  const price = programs.getByRole("slider", {
    name: "The rate you charge for electricity generation",
    exact: true,
  });
  if (rate === Number(await price.getAttribute("aria-valuemax"))) {
    await price.press("End");
  } else {
    const opening = Number(await price.getAttribute("aria-valuenow"));
    for (let tick = 0; tick < Math.round((rate - opening) / 0.01); tick++)
      await price.press("ArrowRight");
  }
  await expect
    .poll(async () => Number(await price.getAttribute("aria-valuenow")))
    .toBeCloseTo(rate, 12);
  await page.keyboard.press("Escape");
}

test(
  "12x multiplayer speed controls respond while video chat is encoding",
  { tag: "@mobile" },
  async ({ newIsolatedContext }, info) => {
    const mobile = !!info.project.use.isMobile;
    const { players: pages, errors } =
      await test.step("Start two-player match", async () => {
        const campaign = new V2Campaign(newIsolatedContext);
        const width = mobile ? 390 : 1280;
        // Keep software WebGL from competing with the video and CPU workloads.
        const [host, guest] = await campaign.addPlayers([width, width], {
          beforeLoad: enableMapFallback,
        });
        const invite = await campaign.create(host);
        await campaign.join(host, [guest], invite);
        await campaign.start(host);
        return campaign;
      });
    const [host, guest] = pages;
    const cdp = await host.context().newCDPSession(host);
    const startVideo = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      // Generate the camera feed off the game thread. Repainting the synthetic
      // source on that thread would add work a real webcam sends straight to WebRTC.
      const workerSource = URL.createObjectURL(
        new Blob(
          [
            `self.onmessage = ({ data: canvas }) => {
              const { width, height } = canvas;
              const context = canvas.getContext("2d");
              let frame = 0;
              const draw = () => {
                for (let x = 0; x < width; x += 20) {
                  context.fillStyle = "hsl(" + ((frame * 7 + x) % 360) + " 50% 50%)";
                  context.fillRect(x, 0, 20, height);
                }
                frame++;
              };
              draw();
              self.setInterval(draw, 1000 / 30);
            };`,
          ],
          { type: "text/javascript" },
        ),
      );
      const camera = new Worker(workerSource);
      URL.revokeObjectURL(workerSource);
      const offscreen = canvas.transferControlToOffscreen();
      camera.postMessage(offscreen, [offscreen]);
      const stream = canvas.captureStream(30);
      const sender = new RTCPeerConnection();
      const receiver = new RTCPeerConnection();
      const video = document.createElement("video");
      video.muted = true;
      video.autoplay = true;
      // Exercise encoding, decoding and video presentation without covering the game controls.
      Object.assign(video.style, {
        position: "fixed",
        width: "160px",
        height: "90px",
        bottom: "0",
        right: "0",
        pointerEvents: "none",
      });
      document.body.append(video);
      receiver.ontrack = (event) => {
        video.srcObject = event.streams[0];
      };
      // This call is local to one page. Exchange complete descriptions so an ICE
      // candidate cannot arrive before its peer has installed a remote description.
      const gather = (peer: RTCPeerConnection) => {
        if (peer.iceGatheringState === "complete") return Promise.resolve();
        return new Promise<void>((resolve) => {
          const complete = () => {
            if (peer.iceGatheringState !== "complete") return;
            peer.removeEventListener("icegatheringstatechange", complete);
            resolve();
          };
          peer.addEventListener("icegatheringstatechange", complete);
        });
      };
      stream.getTracks().forEach((track) => sender.addTrack(track, stream));
      await sender.setLocalDescription(await sender.createOffer());
      await gather(sender);
      await receiver.setRemoteDescription(sender.localDescription!);
      await receiver.setLocalDescription(await receiver.createAnswer());
      await gather(receiver);
      await sender.setRemoteDescription(receiver.localDescription!);
      (window as MultiplayerWindow).videoWorkload = {
        frames: async () => {
          let encoded = 0;
          (await sender.getStats()).forEach((report) => {
            if (report.type === "outbound-rtp" && report.kind === "video")
              encoded += report.framesEncoded ?? 0;
          });
          return encoded;
        },
        stop: () => {
          camera.terminate();
          stream.getTracks().forEach((track) => track.stop());
          sender.close();
          receiver.close();
          video.remove();
        },
      };
    };
    const responses: {
      company: string;
      input: string;
      hostObservedMs: number;
      guestObservedMs: number;
    }[] = [];
    const frames = () =>
      host.evaluate(() =>
        (window as MultiplayerWindow).videoWorkload!.frames(),
      );
    // Only sample on a failed assertion. Reading the worker view or DOM on
    // the success path would add work to the response window being measured.
    const clockDiagnostic = async (page: Page) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          clock(page)
            .evaluateAll(([element]) => {
              const target = window as MultiplayerWindow;
              const view = target.observedRoomView;
              return {
                observed: view && {
                  revision: view.revision,
                  viewSequence: target.viewSequence,
                  lastSequence: view.lastSequence,
                  effectiveSpeed: view.speed,
                  selections: view.grids.map(
                    ({ seat, selectedSpeed, pauseReason }) => ({
                      name: seat.name,
                      selectedSpeed,
                      pauseReason,
                    }),
                  ),
                  readyRequired: view.readyRequired,
                  reason: view.reason,
                },
                displayed: element && {
                  effectiveSpeed: element.getAttribute("data-active-speed"),
                  summary: element.getAttribute("title"),
                },
              };
            })
            .catch(() => ({ unavailable: "page read failed" })),
          new Promise<{ unavailable: string }>((resolve) => {
            timer = setTimeout(
              () => resolve({ unavailable: "page did not respond" }),
              750,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
    const changeSpeed = async (
      company: string,
      label: string,
      activeSpeed: string,
      input: string,
      act: () => Promise<void>,
    ) => {
      await test.step(`${company} selects ${label} with ${input}`, async () => {
        const selection = new RegExp(
          `${company}(?: \\(you\\))? selected ${label}`,
        );
        const started = performance.now();
        let hostAcceptedAfterMs: number | null = null;
        let guestObservedAfterMs: number | null = null;
        try {
          await act();
          // Both peers get the same response window from the input.
          const [hostObservedMs, guestObservedMs] = await Promise.all([
            expect(clock(host), "the host accepts the speed selection")
              .toHaveAccessibleDescription(selection, { timeout: 3000 })
              .then(() => (hostAcceptedAfterMs = performance.now() - started)),
            expect(
              clock(guest),
              "the guest replays the accepted speed selection",
            )
              .toHaveAccessibleDescription(selection, { timeout: 3000 })
              .then(() => (guestObservedAfterMs = performance.now() - started)),
          ]);
          responses.push({ company, input, hostObservedMs, guestObservedMs });
        } catch (error) {
          const failedAfterMs = performance.now() - started;
          const [hostClock, guestClock] = await Promise.all(
            pages.map(clockDiagnostic),
          );
          await test
            .info()
            .attach("clock-view-on-failure", {
              body: JSON.stringify({
                company,
                input,
                expectedSelection: label,
                failedAfterMs,
                hostAcceptedAfterMs,
                guestObservedAfterMs,
                hostClock,
                guestClock,
              }),
              contentType: "application/json",
            })
            .catch(() => undefined);
          throw error;
        }
        // A player who deliberately paused cannot acknowledge readiness until
        // their next running selection. Verify the pause before that selection.
        if (activeSpeed !== "PAUSED") {
          await settleSharedClock(pages, activeSpeed);
          return;
        }
        await Promise.all(
          pages.map((peer) =>
            expect(clock(peer)).toHaveAttribute(
              "data-active-speed",
              activeSpeed,
              {
                timeout: 3000,
              },
            ),
          ),
        );
      });
    };
    const clickNormalSpeed = (page: Page) =>
      test.step(
        "Click the normal speed button",
        async () => {
          // Send real pointer input without waiting for Playwright's extra
          // animation frames on the CPU-throttled page.
          const bounds = await clock(page)
            .getByRole("button", { name: "normal speed", exact: true })
            .boundingBox({ timeout: 3000 });
          expect(bounds).not.toBeNull();
          const { x, y, width, height } = bounds!;
          await page.mouse.click(x + width / 2, y + height / 2);
        },
        { timeout: 3000 },
      );
    try {
      await test.step("Start video and wait for encoded frames", async () => {
        // Chromium can require media permission to gather local ICE candidates.
        // The feed itself comes from the canvas.
        await host.context().grantPermissions(["camera"], {
          origin: new URL(host.url()).origin,
        });
        await host.evaluate(startVideo);
        await expect.poll(frames).toBeGreaterThan(10);
      });
      await test.step("Reach month 12 under video load", async () => {
        for (const page of pages) await selectSpeed(page, "slow speed");
        for (const page of pages) await selectSpeed(page, "fast speed");
        const observeClocks = observeRunningClocks(pages);
        await expect
          .poll(async () => (await observeClocks())[0], { timeout: 20000 })
          .toBe("FAST");
        await expect
          .poll(
            async () => {
              const [speeds, month] = await Promise.all([
                observeClocks(),
                guest.evaluate(
                  () =>
                    (window as MultiplayerWindow).observedRoomView?.game?.date
                      .monthsElapsed,
                ),
              ]);
              return {
                speeds,
                month,
                reachedMonth12: month !== undefined && month >= 12,
              };
            },
            {
              timeout: 60000,
              message:
                "the guest reaches month 12 with both clocks running at FAST under video load",
            },
          )
          .toMatchObject({ speeds: ["FAST", "FAST"], reachedMonth12: true });
      });
      // The speed interactions run under both video encoding and CPU contention.
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      const encodedBefore = await frames();
      for (const page of pages) {
        const companyName = await matchCompanyName(page);
        await page.bringToFront();
        if (mobile) {
          // A touch player must still be able to pause, slow down and return to
          // fast speed under video load before the other player takes a turn.
          for (const [button, label, speed] of [
            ["pause", "Paused", "PAUSED"],
            ["normal speed", "3×", "NORMAL"],
            ["fast speed", "12×", "FAST"],
          ]) {
            await changeSpeed(companyName, label, speed, `tap ${button}`, () =>
              clock(page)
                .getByRole("button", { name: button, exact: true })
                .tap({ timeout: 3000 }),
            );
          }
          continue;
        }

        for (const [key, label, speed] of [
          ["1", "1×", "SLOW"],
          ["3", "12×", "FAST"],
          ["0", "Paused", "PAUSED"],
          ["3", "12×", "FAST"],
        ]) {
          await changeSpeed(companyName, label, speed, `key ${key}`, () =>
            page.keyboard.press(key),
          );
        }
        await changeSpeed(companyName, "3×", "NORMAL", "click 3x", () =>
          clickNormalSpeed(page),
        );
        await changeSpeed(companyName, "12×", "FAST", "key 3", () =>
          page.keyboard.press("3"),
        );
      }
      await expect.poll(frames).toBeGreaterThan(encodedBefore);
      expect(errors).toEqual([]);
      await test.info().attach("speed-response-under-video-load", {
        body: JSON.stringify(responses),
        contentType: "application/json",
      });
    } finally {
      await host.evaluate(() =>
        (window as MultiplayerWindow).videoWorkload?.stop(),
      );
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await cdp.detach();
    }
  },
);

test(
  "online companies build their own starting grids",
  { tag: "@territorial" },
  async ({ newIsolatedContext }, testInfo) => {
    const width = testInfo.project.use.viewport?.width ?? 1280;
    const campaign = new V2Campaign(newIsolatedContext);
    const [host, guest] = await campaign.addPlayers([width, width]);
    await campaign.join(host, [guest], await campaign.create(host));
    const ready = guest.getByRole("button", { name: "I'm ready", exact: true });
    await expect(setupMode(host, "Standard")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(startingGrid(host)).toHaveCount(0);
    await expect(
      host.getByRole("combobox", { name: "Starting year" }),
    ).toHaveCount(0);
    await expect(guest.getByText("Standard", { exact: true })).toBeVisible();
    await ready.click();
    await expect(
      host.getByRole("button", { name: "Start", exact: true }),
    ).toBeEnabled();
    await setupMode(host, "Custom").click();
    await expect(
      guest.getByText(
        "Custom games don’t count toward high scores or achievements.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      host.getByRole("button", { name: "Waiting for players", exact: true }),
    ).toBeDisabled();
    await expect(startingGridChoice(host, "own")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(startingGridChoice(guest, "own")).toBeDisabled();
    await expect(startingGridChoice(guest, "own")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await ready.click();
    await expect(
      host.getByRole("button", { name: "Start", exact: true }),
    ).toBeEnabled();
    await startingGridChoice(host, "blend").click();
    await expect(startingGridChoice(guest, "blend")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      host.getByRole("button", { name: "Waiting for players", exact: true }),
    ).toBeDisabled();
    await startingGridChoice(host, "own").click();
    await expect(startingGridChoice(guest, "own")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(ready).toBeEnabled();
    await reviewScreenshot(host.locator(".customSetupSettings"), {
      path: testInfo.outputPath("starting-grid-setup.png"),
    });
    await ready.click();
    await host.getByRole("button", { name: "Start", exact: true }).click();

    const complete = (page: Page) =>
      page.getByRole("button", { name: "Ready to start", exact: true });
    for (const page of [host, guest]) {
      await expect(complete(page)).toBeVisible();
      expect((await projection(page))?.game?.facilities).toEqual([]);
    }
    const opening = (await projection(host))!.game!;
    const site = multiplayerTerritoryTiles(opening).find(
      (tile) =>
        opening.multiplayer!.territorial!.startingTileIds.includes(tile.id) &&
        tileFitsFacility(tile, { fuel: "Wind", peakW: sliderTickToW(10) }),
    )!;
    expect(site).toBeDefined();
    await selectTerritoryMapTile(host, site, territorialMap(host));
    await host.getByRole("button", { name: "Build here", exact: true }).click();
    await host
      .getByRole("button", { name: "Review purchase of Wind", exact: true })
      .click();
    await expect(host.getByText("Immediately", { exact: true })).toBeVisible();
    await expect(
      host.getByRole("button", { name: "Loan", exact: true }),
    ).toHaveCount(0);
    await reviewScreenshot(host.locator(".projectCandidateContent"), {
      path: testInfo.outputPath("starting-grid-purchase.png"),
    });
    const buildNow = host.getByRole("button", {
      name: "Build now",
      exact: true,
    });
    const raised = await buildNow.evaluate(
      (button) => getComputedStyle(button).boxShadow,
    );
    await buildNow.focus();
    await host.keyboard.down("Space");
    try {
      await expect(buildNow).not.toHaveCSS("box-shadow", raised);
      expect((await projection(host))?.game?.facilities).toEqual([]);
    } finally {
      await host.keyboard.up("Space");
    }
    await expect
      .poll(
        async () =>
          (await projection(host))?.game?.facilities[0]?.yearsToBuildLeft,
      )
      .toBe(0);
    expect((await projection(host))?.game?.facilities).toHaveLength(1);
    expect((await projection(host))?.game?.date.minute).toBe(
      opening.date.minute,
    );
    const countdown = (page: Page) =>
      page.getByRole("timer", { name: "Starting grid countdown" });
    const keepBuilding = host.getByRole("button", {
      name: "Keep building",
      exact: true,
    });
    await complete(host).click();
    await expect(keepBuilding).toBeVisible();
    for (const page of [host, guest])
      await expect(countdown(page)).toHaveText(
        /^Game starts in (?:60|59|58)s$/,
      );
    await reviewScreenshot(guest.locator("#appbar"), {
      path: testInfo.outputPath("starting-grid-countdown.png"),
    });
    await keepBuilding.click();
    for (const page of [host, guest])
      await expect(countdown(page)).toHaveCount(0);
    expect((await projection(guest))?.game?.date.minute).toBe(
      opening.date.minute,
    );
    await complete(host).click();
    await expect(countdown(guest)).toBeVisible();
    await complete(guest).click();
    await expect
      .poll(async () => (await projection(host))?.game?.date.minute)
      .toBeGreaterThan(opening.date.minute);
    expect(campaign.errors).toEqual([]);
  },
);

for (const width of [1280, 360]) {
  test(`online co-op opens custom setup without a catalog at ${width}px`, async ({
    newIsolatedContext,
  }) => {
    const names = ["W".repeat(20), "M".repeat(20)];
    const campaign = new V2Campaign(
      newIsolatedContext,
      [[cooperativeMod(width === 1280)], []],
      names,
    );
    const [host, guest] = await campaign.addPlayers([width, width], {
      beforeLoad: async (page) => {
        await page.addInitScript(() =>
          localStorage.setItem("interfaceScale", "1.25"),
        );
      },
    });
    const invite = await campaign.create(host);
    await campaign.requestJoin(guest, invite);
    await campaign.waitForGuest(host, guest);
    await host.getByRole("combobox", { name: "Logo: Random" }).click();
    await host.getByRole("option", { name: "Sunburst", exact: true }).click();

    await setupMode(host, "Custom").click();
    await expect(
      guest.getByText(
        "Custom games don’t count toward high scores or achievements.",
        { exact: true },
      ),
    ).toBeVisible();
    for (const page of campaign.players) {
      const setup = page.getByRole("heading", { name: "Co-op setup" });
      await expect(setup).toBeVisible();
      const action = page.getByRole("button", {
        name: page === host ? "Waiting for players" : "I'm ready",
        exact: true,
      });
      await expect(action).toBeInViewport({ ratio: 1 });
      const grid = startingGrid(page);
      await grid.scrollIntoViewIfNeeded();
      expect(
        await grid.evaluate(
          (control) => control.scrollWidth - control.clientWidth,
        ),
        "The full starting-grid choice fits in its row",
      ).toBeLessThanOrEqual(1);
      const settings = page.locator(".customSetupSettings");
      const [actionBox, gridBox, settingsBox] = await Promise.all([
        action.boundingBox(),
        grid.boundingBox(),
        settings.boundingBox(),
      ]);
      expect(actionBox!.y).toBeGreaterThan(gridBox!.y + gridBox!.height);
      const actionCenter = actionBox!.x + actionBox!.width / 2;
      const settingsCenter = settingsBox!.x + settingsBox!.width / 2;
      expect(Math.abs(actionCenter - settingsCenter)).toBeLessThan(24);
      if (page === host) {
        const clipTop = Math.max(0, Math.floor(gridBox!.y) - 12);
        await reviewScreenshot(page, {
          path: test.info().outputPath(`online-setup-footer-${width}.png`),
          clip: {
            x: 0,
            y: clipTop,
            width,
            height: Math.ceil(actionBox!.y + actionBox!.height) + 4 - clipTop,
          },
          scale: "css",
        });
      }
      await expect(page.getByTestId("community-scenarios")).toHaveCount(0);
      await expect(page.getByTestId("mission-row-106")).toHaveCount(0);
      const roster = page.getByRole("list", { name: "Players", exact: true });
      await expect(roster).toContainText(names[0]);
      await expect(roster).toContainText(names[1]);
      const hostChip = roster
        .getByRole("listitem")
        .filter({ hasText: names[0] });
      await expect(
        hostChip.locator('[data-utility-logo="sunburst"]'),
      ).toBeVisible();
      expect(
        await roster.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      expect(
        await roster.evaluate(
          (node) => node.getBoundingClientRect().right - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await expect(
        page.locator("#gameSetupTable tr").filter({ hasText: /^Customers/ }),
      ).toHaveCount(0);
      // Cash and seed are still solo controls. Both rows stay hidden in co-op.
      for (const label of [/^Cash/, /^Seed/]) {
        const row = page
          .locator("#gameSetupTable tr")
          .filter({ hasText: label });
        await expect(row).toHaveAttribute("hidden");
        await expect(row).toBeHidden();
      }
      await expect(
        page.locator("#gameSetupTable tr").filter({ hasText: /^Difficulty/ }),
      ).toBeVisible();
    }
    const status = guest
      .getByRole("region", { name: "Playing together" })
      .getByRole("status");
    const difficulty = host.getByRole("combobox", {
      name: "Difficulty",
      exact: true,
    });
    const currentDifficulty = (await difficulty.innerText()).trim();
    await expect(status).toHaveText(`Custom co-op on ${currentDifficulty}`);
    const nextDifficulty =
      currentDifficulty === "Beginner" ? "Easy" : "Beginner";
    await difficulty.click();
    await host
      .getByRole("option", { name: nextDifficulty, exact: true })
      .click();
    await expect(status).toHaveText(`Custom co-op on ${nextDifficulty}`);
    await campaign.start();
    expect((await campaign.fixture.checkpoint())?.spec).toMatchObject({
      scenarioId: 999,
      customScenario: {
        locationId: "SF",
        startingCustomers: 384_194,
        cash: 76_838_800,
      },
    });
    expect(campaign.errors).toEqual([]);
  });
}

for (const [scenarioId, width] of [
  [106, 1280],
  [107, 390],
] as const) {
  test(`native ${scenarioId} companies choose independently and resume the same V2 campaign at ${width}px`, async ({
    newIsolatedContext,
    advanceWorldSave,
  }) => {
    test.setTimeout(240000);
    const campaign = new V2Campaign(newIsolatedContext);
    const [host, guest] = await campaign.addPlayers([width, width], {
      legacyScenario: scenarioId,
      beforeLoad: observeNativeForecasts,
    });
    const invite = await campaign.create(host);
    await campaign.requestJoin(guest, invite);
    await campaign.waitForGuest(host, guest);
    await campaign.start();

    const opening = await captureState(guest);
    expect(opening).toMatchObject({
      scenarioId,
      ...(scenarioId === 107 && { seed: 268107 }),
    });
    // Both campaigns top out at the menu's largest buildable peaker; the shared slider no
    // longer offers the old 1 GW request, which no technology in the menu can reach.
    const peak = 50e6;
    const rate = scenarioId === 106 ? 0.12 : 0.048;
    const goal =
      scenarioId === 106 ? "Retain the community" : "Keep the power flowing";
    const target =
      scenarioId === 106
        ? "Keep ≥90% of customer baseline by Dec 2035"
        : "Don't leave more than 5% of demand unserved in each of 3 consecutive months.";
    const showGoal = async (page: Page) => {
      const panel = page.getByRole("region", { name: "Scenario", exact: true });
      await openPane(
        panel,
        page.getByRole("button", { name: "Scenario", exact: true }),
      );
      await expect(panel).toContainText(goal);
      await expect(panel.getByRole("region", { name: "Goals" })).toContainText(
        target,
      );
      await expect(panel).not.toContainText("Modded");
      await page.keyboard.press("Escape");
    };
    for (const page of campaign.players) {
      await buyNativeBackup(page, peak, rate);
      await showGoal(page);
    }
    await leaveMatch(guest);
    await leaveMatch(host);
    const world = await campaign.fixture.checkpoint();
    expect(
      world?.grids.every((game) =>
        game.facilities.some(
          (facility) =>
            facility.name === "Natural Gas Peaker" && facility.peakW === peak,
        ),
      ),
    ).toBe(true);
    const due = scenarioId === 106 ? 48 : 36;
    const advanced = await advanceWorldSave(
      world!,
      due - 1,
      test.info().outputPath("native-world.json"),
    );
    await campaign.fixture.replaceCheckpoint(advanced);
    await campaign.resume(host);
    for (const page of campaign.players) await selectSpeed(page, "ultra speed");

    const title =
      scenarioId === 106
        ? /Negotiate the data-center connection/
        : /Prepare for the deep freeze/;
    const dialogs = campaign.players.map((page) =>
      page.getByRole("dialog", { name: title }),
    );
    // A fresh baseline between votes asks the first voter for consent again.
    // Keep the original dialog deadline running while responding to live prompts.
    const observeClocks = observeRunningClocks(campaign.players);
    await Promise.all([
      expect(dialogs[0]).toBeVisible({ timeout: 120000 }),
      expect
        .poll(
          async () => {
            if (await dialogs[0].isVisible()) return true;
            await observeClocks();
            return false;
          },
          { timeout: 120000 },
        )
        .toBe(true),
    ]);
    await expect(dialogs[1]).toBeVisible();
    await expect.poll(async () => (await captureState(guest)).month).toBe(due);
    const names = await Promise.all(campaign.players.map(matchCompanyName));
    for (const [index, dialog] of dialogs.entries()) {
      await expect(dialog).toContainText(`Your company: ${names[index]}`);
      await expect(dialog).toContainText(
        "Each company chooses for its own grid.",
      );
      for (const button of await dialog.getByRole("button").all()) {
        const bounds = (await button.boundingBox())!;
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      }
    }
    await guest.keyboard.press("Escape");
    await expect(dialogs[1]).toBeVisible();
    const key =
      scenarioId === 106
        ? "story:106:data-center-boom:connection"
        : "story:107:texas-deep-freeze:winterization";
    const options =
      scenarioId === 106 ? ["fast-track", "phased"] : ["winterize", "standard"];
    const buttons =
      scenarioId === 106
        ? [/^Accept funded connection$/, /^Require phased connections$/]
        : [/^Retrofit remaining plants/, /^Keep construction budget$/];
    await dialogs[0].getByRole("button", { name: buttons[0] }).click();
    await expect(dialogs[0]).toBeHidden();
    await expect(dialogs[1]).toContainText(`Still deciding: ${names[1]}`);
    await selectSpeed(host, "pause");
    await dialogs[1].getByRole("button", { name: buttons[1] }).click();
    await expect(dialogs[1]).toBeHidden();
    for (const [index, page] of campaign.players.entries()) {
      await openPane(
        page.locator(".insights"),
        page.getByRole("button", { name: "Insights", exact: true }),
      );
      await expect
        .poll(
          () =>
            page.evaluate(
              ({ key, option }) => {
                const target = window as MultiplayerWindow;
                return target.nativeForecasts?.findLast(
                  (request) =>
                    request.responses.some(
                      (response) =>
                        response.key === key && response.optionId === option,
                    ) && target.nativeForecastReplies?.includes(request.id),
                );
              },
              { key, option: options[index] },
            ),
          { timeout: 60000 },
        )
        .toMatchObject({
          scenarioId,
          seed: opening.seed,
          hasCustomScenario: false,
          ...(scenarioId === 106 && {
            loads:
              index === 0
                ? [expect.objectContaining({ peakW: 100e6, startsYear: 2026 })]
                : [
                    expect.objectContaining({ peakW: 50e6, startsYear: 2026 }),
                    expect.objectContaining({ peakW: 50e6, startsYear: 2028 }),
                  ],
          }),
        });
      await expect(
        page
          .locator(".insights:visible")
          .getByRole("img", {
            name: /^(Chart of|Monthly ranges of).*?(demand|supply)/i,
          })
          .first(),
      ).toBeVisible({ timeout: 60000 });
      await page.keyboard.press("Escape");
    }
    await leaveMatch(guest);
    await leaveMatch(host);
    const latest = await campaign.fixture.checkpoint();
    expect(
      latest?.grids.map(
        (game) =>
          game.worldEvents.occurrences.find((event) => event.key === key)
            ?.attributes.choice,
      ),
    ).toEqual(options);
    expect(
      latest?.grids.every(
        (game) =>
          game.scenarioId === scenarioId &&
          game.seed === opening.seed &&
          !game.customScenario &&
          !game.runIdentity,
      ),
    ).toBe(true);
    for (const [index, game] of latest!.grids.entries()) {
      const receipt = game.worldEvents.occurrences.find(
        (event) => event.key === key,
      )!;
      const retrofitPayments = game.worldEvents.occurrences.filter(
        (event) =>
          event.attributes.retrofit === true &&
          event.startsMinute === receipt.startsMinute,
      );
      expect(receipt.attributes.cost).toBe(0);
      expect(retrofitPayments.length > 0).toBe(
        scenarioId === 107 && index === 0,
      );
      expect(Number(receipt.attributes.retrofitCost ?? 0)).toBe(
        retrofitPayments.reduce(
          (sum, event) => sum + Number(event.attributes.cost),
          0,
        ),
      );
      expect(receipt.attributes.upfrontGrant).toBe(
        scenarioId === 106 && index === 0 ? 15e6 : 0,
      );
    }
    await campaign.resume(host);
    await showGoal(guest);
    expect((await captureState(guest)).seat).toBe(opening.seat);
    expect((await captureState(guest)).matchId).toBe(opening.matchId);
    expect(campaign.errors).toEqual([]);
  });
}

test("players can leave while saves are unavailable and the last checkpoint remains", async ({
  newIsolatedContext,
}) => {
  const campaign = await startCustom(newIsolatedContext, 2, false);
  const [host, guest] = campaign.players;
  const confirmed = await campaign.fixture.checkpoint();
  expect(confirmed?.matchId).toBeTruthy();

  campaign.fixture.failSaves("unavailable");
  await leaveMatch(guest);
  await expect(grid(host)).toBeVisible();
  const beforeHostLeaves = campaign.fixture.operations.length;
  await leaveMatch(host);
  expect(campaign.fixture.operations.slice(beforeHostLeaves)).toContainEqual(
    expect.objectContaining({
      page: host,
      operation: "save/publish",
      explicit: true,
      status: 503,
    }),
  );
  await expect(entry(host)).toBeVisible();
  await expect(entry(guest)).toBeVisible();
  expect(await campaign.fixture.checkpoint()).toEqual(confirmed);
  expect(campaign.errors).toEqual([]);
});
