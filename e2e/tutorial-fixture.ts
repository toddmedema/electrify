import type { Locator } from "@playwright/test";
import { openMapProjectCatalogue, setMapProjectCapacity } from "./layout";
import { getTutorialStep, TUTORIALS } from "../src/data/Scenarios";
import type { TutorialBuildGuide } from "../src/data/TutorialMap";
import { tutorialGuideSite } from "../src/helpers/TutorialGuide";
import { emptyRecord, mergeRecords } from "../src/achievements/Progress";
import { expect, type Page } from "./fixtures";
import { decodeSave } from "../src/SaveEncoding";
import { SAVE_DATABASE_NAME } from "../src/SaveRepository";
import type { GameType, SaveGameType } from "../src/Types";

export function tutorialJournal(tutorials: number[]) {
  return {
    key: "electrify-achievements-v1",
    value: JSON.stringify({
      version: 1,
      guest: mergeRecords({ ...emptyRecord(), tutorials }),
      accounts: {},
    }),
  };
}

// The catalog no longer lists lessons: the campaign is one game, reached from the main
// menu. The journal the caller pre-records makes the requested lesson the next one, so the
// button starts it; a stored checkpoint instead resumes, which the label names.
export async function selectTutorialLesson(page: Page, id: number) {
  void id;
  await page.getByRole("button", { name: /^(Resume )?tutorial$/i }).click();
  await expect(page.locator(".tutorialHud")).toBeVisible();
}

export async function startTutorialMission(
  page: Page,
  id: number,
  theme?: "light" | "dark",
) {
  const ids = TUTORIALS.map((mission) => mission.id);
  await page.addInitScript(
    ({ journal, theme }) => {
      localStorage.setItem("audioEnabled", "false");
      if (theme) localStorage.setItem("theme", theme);
      localStorage.setItem(journal.key, journal.value);
    },
    { journal: tutorialJournal(ids.slice(0, ids.indexOf(id))), theme },
  );
  await page.goto("/");
  await selectTutorialLesson(page, id);
  await expect(page.locator(".tutorialHud")).toBeVisible();
}

export async function openTutorialChapterMenu(page: Page, action: string) {
  await page.getByRole("button", { name: "menu", exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

export async function skipTutorialChapter(page: Page) {
  await openTutorialChapterMenu(page, "Skip chapter");
  await page
    .getByRole("dialog", { name: "Skip this chapter?" })
    .getByRole("button", { name: "Skip chapter" })
    .click();
}

export async function startTutorialCampaignChapter(
  page: Page,
  scenarioId: number,
  theme: "light" | "dark",
) {
  await page.addInitScript((theme) => {
    localStorage.setItem("audioEnabled", "false");
    localStorage.setItem("theme", theme);
  }, theme);
  await page.goto("/");
  await page.getByRole("button", { name: "Tutorial", exact: true }).click();
  for (const mission of TUTORIALS) {
    await expect(page.locator(".tutorialHud")).toContainText(
      mission.name.replace(/^Mission /, "Chapter "),
    );
    if (mission.id === scenarioId) return;
    await skipTutorialChapter(page);
  }
  throw new Error(
    `Tutorial campaign has no chapter for scenario ${scenarioId}`,
  );
}

/**
 * The tutorial's own checkpoint: a lesson is not a saved game, so its board is read from the
 * campaign record the app writes when the page hides.
 */
async function readTutorialCheckpoint(
  page: Page,
): Promise<GameType | undefined> {
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  const record = await page.evaluate(
    (databaseName) =>
      new Promise<{ current?: unknown } | undefined>((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const read = db
            .transaction("sync", "readonly")
            .objectStore("sync")
            .get("tutorial-campaign");
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve(read.result?.value);
          };
        };
      }),
    SAVE_DATABASE_NAME,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  return record?.current
    ? (decodeSave(record.current) as SaveGameType).game
    : undefined;
}

/** The lesson's board once its checkpoint reaches the step that teaches this project. */
async function tutorialGameAtGuide(
  page: Page,
  guide: TutorialBuildGuide,
): Promise<GameType> {
  let game: GameType | undefined;
  await expect
    .poll(
      async () => {
        game = await readTutorialCheckpoint(page);
        return (
          game !== undefined && getTutorialStep(game)?.buildGuide === guide
        );
      },
      { message: `the tutorial checkpoint reaches the ${guide.name} step` },
    )
    .toBe(true);
  return game!;
}

export const tutorialMap = (page: Page) =>
  page.getByRole("region", { name: "Regional map workspace", exact: true });

export const tutorialCoal = (page: Page) =>
  tutorialMap(page).locator('[data-map-facility="Coal"][data-owned="true"]');

export async function openTutorialFleet(page: Page) {
  const coal = tutorialCoal(page);
  // The map can accept input before loading has enabled the tutorial objective.
  await expect(coal).toHaveClass(/tutorialTarget/);
  await coal.click();
  await expect(
    page.getByRole("dialog", { name: "Coal", exact: true }),
  ).toBeVisible();
  await page
    .locator(".tutorialHud")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  const fleet = page.getByRole("button", { name: "Fleet", exact: true });
  await expect(fleet).toHaveAttribute("aria-expanded", "false");
  await fleet.click();
  await expect(page.locator("#chartSupplyDemand")).toBeVisible();
}

export async function readTutorialSupplyChart(page: Page) {
  await openTutorialFleet(page);
  const hud = page.locator(".tutorialHud");
  await expect(hud).toContainText("Find the supply and demand chart");
  await hud.getByRole("button", { name: "Next", exact: true }).click();
  await expect(hud).toContainText("Pan the map");
  await hud.getByRole("button", { name: "Next", exact: true }).click();
  await expect(hud).toContainText("Zoom the map");
  await hud.getByRole("button", { name: "Next", exact: true }).click();
  await expect(hud).toContainText("Explore Map layers");
  await hud.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "slow speed", exact: true }),
  ).toBeVisible();
}

export async function continueAfterTutorialNoon(
  page: Page,
  activate: (button: Locator) => Promise<void> = (button) => button.click(),
) {
  await expect(page.locator("#appbar [data-game-minute]")).toHaveAttribute(
    "data-game-minute",
    "9360",
  );
  const next = page.locator(".tutorialHud").getByRole("button", {
    name: "Next",
    exact: true,
  });
  await expect(next).toBeEnabled();
  await activate(next);
}

export async function completeTutorialSolarDemonstration(
  page: Page,
  activate: (button: Locator) => Promise<void> = (button) => button.click(),
) {
  const hud = page.locator(".tutorialHud");
  const solar = page.locator('.facilityRow[data-facility="Solar"]');
  const pause = solar.getByRole("button", { name: "Pause Solar", exact: true });
  const resume = solar.getByRole("button", {
    name: "Resume Solar",
    exact: true,
  });
  await expect(pause).toBeVisible();
  await expect(pause).toHaveClass(/tutorialTarget/);
  await expect(page.locator("#appbar [data-game-minute]")).toHaveAttribute(
    "data-game-minute",
    "9360",
  );
  await activate(pause);
  await expect(resume).toBeVisible();
  await expect(resume).toHaveClass(/tutorialTarget/);
  await expect(hud).toContainText("short of demand");
  await expect(page.locator("#appbar [data-game-minute]")).toHaveAttribute(
    "data-game-minute",
    "9360",
  );
  await activate(resume);
  await expect(hud).toContainText("Read the year progress bar");
  const calendar = page.getByRole("progressbar", {
    name: "Year 2019 elapsed",
  });
  await expect(calendar).toBeVisible();
  await expect(calendar).toHaveText("");
  await expect(calendar).toHaveCSS("height", "3px");
  await expect(calendar).not.toHaveCSS("box-shadow", "none");
  const insets = await calendar.evaluate((bar) => {
    const bounds = bar.getBoundingClientRect();
    const header = bar.parentElement!.getBoundingClientRect();
    return [
      bounds.left - header.left,
      header.right - bounds.right,
      header.bottom - bounds.bottom,
    ];
  });
  expect(insets).toEqual([0, 0, 0]);
  await expect(calendar).toHaveClass(/tutorialTarget/);
  await activate(hud.getByRole("button", { name: "Next", exact: true }));
  await expect(hud).toContainText("Reach midnight without a blackout");
}

async function reachableTutorialSite(tiles: Locator) {
  const findReachable = () =>
    tiles.evaluateAll((elements) => {
      const reachable = elements.flatMap((node) => {
        const id = node.getAttribute("data-map-target");
        if (!id) return [];
        const { left, top, width, height } = node.getBoundingClientRect();
        // A hex can still be touchable when its center sits under the quote.
        const fractions = [0.5, 0.25, 0.75];
        for (const row of fractions) {
          for (const column of fractions) {
            const x = Math.round(left + width * column);
            const y = Math.round(top + height * row);
            if (node.contains(document.elementFromPoint(x, y)))
              return [{ id, x, y, terrain: node.getAttribute("data-terrain") }];
          }
        }
        return [];
      });
      return (
        reachable.find(({ terrain }) => terrain === "plains") ?? reachable[0]
      );
    });
  let site: Awaited<ReturnType<typeof findReachable>>;
  await expect
    .poll(async () => {
      site = await findReachable();
      return site;
    })
    .toBeDefined();
  return site!;
}

export async function reachableTutorialTile(page: Page, tiles: Locator) {
  const { id } = await reachableTutorialSite(tiles);
  return tutorialMap(page).locator(`[data-map-target="${id}"]`);
}

export async function setTutorialStorageEnergy(page: Page) {
  await expect(page.locator(".tutorialHud .tutorialHudAction")).toHaveText(
    "Set Storage to 200 MWh",
  );
  const touch = await page.evaluate(
    () => matchMedia("(pointer: coarse)").matches,
  );
  if (touch) {
    await page
      .getByRole("navigation", { name: "Game actions" })
      .getByRole("button", { name: "Build", exact: true })
      .click();
    await page.getByRole("tab", { name: "Storage", exact: true }).click();
  }
  const catalogue = page.locator(
    ".desktopBuildRail:visible, .tileWorkspaceBuilding:visible",
  );
  await expect(catalogue).toBeVisible();
  const sizing = catalogue.getByRole("button", { name: /^Storage:/ });
  if (await sizing.isVisible()) await sizing.click();
  const size = catalogue.getByRole("slider", { name: "Storage capacity" });
  await size.fill("18");
  await size.press("ArrowRight");
  await expect(page.locator(".tutorialHud .tutorialHudAction")).toHaveText(
    "Build a battery",
  );
  return catalogue;
}

export async function buildTutorialProject(
  page: Page,
  name: string,
  {
    storage = false,
    size,
    openMap,
    openCatalogue,
    paymentCue,
    checkProjectDetails,
    siteCue,
    guide,
  }: {
    storage?: boolean;
    size?: string;
    openMap?: Locator;
    openCatalogue?: Locator;
    paymentCue?: "visible" | "absent";
    checkProjectDetails?: { heading: string };
    siteCue?: "visible" | "absent";
    /** The lesson's worked project: the board offers exactly the site it resolves to. */
    guide?: TutorialBuildGuide;
  } = {},
) {
  const catalogue =
    openCatalogue ?? (await openMapProjectCatalogue(page, openMap));
  const desktop = await catalogue
    .and(page.locator(".desktopBuildRail"))
    .isVisible();
  if (!desktop && storage) {
    await catalogue.getByRole("tab", { name: "Storage", exact: true }).click();
  }
  if (guide) {
    await expect(
      catalogue.getByRole("button", {
        name: /^(Choose sites|Select site) for /,
      }),
    ).toHaveCount(1);
    await expect(catalogue.getByRole("slider")).toHaveCount(0);
  }
  if (size) await setMapProjectCapacity(catalogue, storage, size);
  const choose = catalogue.getByRole("button", {
    name: `${desktop ? "Choose sites" : "Select site"} for ${desktop && name === "Lithium Battery" ? "Battery" : name}`,
    exact: true,
    disabled: false,
  });
  if (desktop) await choose.press("Enter");
  else await choose.click();
  const map = openMap ?? tutorialMap(page);
  const sites = map.locator('[data-project-site="owned"]:visible');
  if (guide) {
    // The lesson's site comes from the seeded board of its own city, not from a fixed ID.
    const site = tutorialGuideSite(
      await tutorialGameAtGuide(page, guide),
      guide,
    );
    expect(site, "a connected, vacant site for the lesson").toBeDefined();
    await expect(sites).toHaveCount(1);
    await expect(sites.first()).toHaveAttribute("data-map-target", site!);
  }
  if (storage || siteCue === "absent") {
    // These steps leave the map unringed: compatible sites stay visible, but no
    // tutorial frame may sit on them.
    await expect(sites.first()).toBeVisible();
    await expect(
      map.locator('[data-project-site="owned"].tutorialTarget'),
    ).toHaveCount(0);
  } else if (siteCue === "visible") {
    await expect(
      map.locator('[data-project-site="owned"].tutorialTarget').first(),
    ).toBeVisible();
  }
  const touch = await page.evaluate(
    () => matchMedia("(pointer: coarse)").matches,
  );
  const picker = map.locator(".tileWorkspaceProject");
  if (checkProjectDetails) {
    await expect(picker.getByRole("heading")).toHaveText(
      checkProjectDetails.heading,
    );
    await expect(
      picker.getByText(/^Estimated construction: \d/),
    ).toBeInViewport({ ratio: 1 });
  }
  if (paymentCue === "visible") {
    await expect(picker.getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(
      picker.getByRole("button", { name: "Close project" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(
      picker.getByText(/^Choose a highlighted site\./),
    ).toBeInViewport({ ratio: 1 });
  }
  if (touch) {
    // Tap the hit-tested point without scrolling the whole hex under the quote.
    const { x, y } = await reachableTutorialSite(sites);
    await page.touchscreen.tap(x, y);
  } else {
    // The project dialog takes focus when it opens. Let it finish before a
    // keyboard user moves focus to a site and presses Enter.
    await expect(
      map.locator(".tileWorkspaceProject").getByRole("heading"),
    ).toBeFocused();
    await sites.first().press("Enter");
  }
  const loan = map.getByRole("button", {
    name: "Loan",
    exact: true,
    disabled: false,
  });
  if (checkProjectDetails) {
    const timing = picker.locator(".projectQuoteTiming");
    for (const [label, value] of [
      ["Estimated online", /\w+ \d{4}/],
      ["Fuel cost", /.+\/MWh/],
      ["Direct emissions", /.+\/MWh/],
    ] as const) {
      const fact = timing.locator("div").filter({
        has: page.getByText(label, { exact: true }),
      });
      await expect(fact.getByText(label, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await expect(fact.locator("dd")).toHaveText(value);
      await expect(fact.locator("dd")).toBeInViewport({ ratio: 1 });
    }
    const comparison = picker.getByRole("table", {
      name: "Cash and loan comparison",
    });
    await expect(
      comparison.getByRole("rowheader", { name: "Due now" }),
    ).toBeInViewport({
      ratio: 1,
    });
    await expect(
      comparison.getByRole("row", { name: /^Loan terms/ }),
    ).toContainText(/%\/yr · \d+ yr/);
    await expect(
      comparison.getByRole("rowheader", { name: "Monthly payment" }),
    ).toBeInViewport({ ratio: 0.95 });
    expect(
      await picker.evaluate((panel) => ({
        panel: panel.scrollTop,
        details: panel.querySelector(".projectCandidateScroll")?.scrollTop,
      })),
    ).toEqual({ panel: 0, details: 0 });
  }
  if (paymentCue === "visible") {
    await expect(loan).toHaveClass(/\btutorialTarget\b/);
    const payments = map.getByRole("button", {
      name: /^(Cash|Loan)$/,
      disabled: false,
    });
    await expect(payments).toHaveCount(2);
    for (const payment of await payments.all()) {
      await expect(payment).toBeInViewport({ ratio: 1 });
      expect((await payment.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(payment).toHaveClass(/\btutorialTarget\b/);
    }
    const project = map.locator(".tileWorkspaceProject");
    const online = project.getByText("Estimated online", { exact: true });
    await online.scrollIntoViewIfNeeded();
    await expect(online).toBeInViewport({ ratio: 1 });
    const geometry = await project.evaluate((element) => {
      const panel = element.getBoundingClientRect();
      const map = element.closest(".territoryNetwork")!.getBoundingClientRect();
      const dock = document
        .querySelector("#navfooter")!
        .getBoundingClientRect();
      return {
        aboveMap: panel.top < map.top,
        belowDock: panel.bottom > Math.min(map.bottom, dock.top),
        outsideWidth: panel.left < 0 || panel.right > innerWidth,
      };
    });
    expect(geometry).toEqual({
      aboveMap: false,
      belowDock: false,
      outsideWidth: false,
    });
    await expect(
      page.locator(".tutorialTargetRing:visible").first(),
    ).toBeVisible();
  } else if (paymentCue === "absent") {
    await expect(page.getByTestId("tutorial-target-ring")).toHaveCount(0);
  }
  if (desktop) await loan.press("Enter");
  else await loan.click();
}
