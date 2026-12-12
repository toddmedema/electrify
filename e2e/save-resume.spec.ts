import { weatherLocationIds } from "../src/helpers/WeatherLocations";
import { expect, type Page, test } from "./fixtures";
import { readSaveRecords, waitForSavedGame } from "./save-fixture";

test.use({ serviceWorkers: "block" });

const workspaceChunk = /\/static\/js\/map-workspace(?:\.[^/]+)?\.chunk\.js$/;

async function waitForSimulationDownloads(page: Page, weatherIds: string[]) {
  await Promise.all(
    [
      "/data/EconomyRaw.csv",
      "/data/FuelPricesRaw.csv",
      ...weatherIds.map((id) => `/data/weather/${id}.bin`),
    ].map(async (path) => {
      const response = await page.waitForResponse(path);
      expect(response.ok(), `${path} downloads successfully`).toBe(true);
      expect(await response.finished()).toBeNull();
    }),
  );
}

async function saveAndQuitAfterPlaying(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
  });
  await page.goto("/?scenario=100");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const saveState = page.locator("#appbar [data-active-save-id]");
  const clock = page.getByRole("group", { name: "Game clock" });
  const pause = page.getByRole("button", { name: "pause", exact: true });
  await expect(saveState).toHaveAttribute("data-save-state", "saved");
  await page.getByRole("button", { name: "normal speed", exact: true }).click();
  await expect
    .poll(async () => Number(await clock.getAttribute("data-game-minute")))
    .toBeGreaterThan(0);
  await pause.click();
  const minute = Number(await clock.getAttribute("data-game-minute"));
  const saveId = await saveState.getAttribute("data-active-save-id");
  expect(saveId).toBeTruthy();

  await page.getByRole("button", { name: "menu", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Game menu" })
    .getByRole("button", { name: "Save & Quit", exact: true })
    .click();
  const resume = page.getByRole("button", { name: "Continue", exact: true });
  await expect(resume).toBeVisible();
  const savedGame = await waitForSavedGame(
    page,
    (game) => game.date.minute === minute,
    "Save & Quit persists the last played minute",
    saveId!,
  );
  return {
    clock,
    minute,
    resume,
    saveId: saveId!,
    saveState,
    weatherIds: weatherLocationIds(savedGame.location),
  };
}

test("cold Continue keeps the spinning plug up until the saved game is ready", async ({
  page,
}) => {
  const { clock, minute, resume, saveId, saveState, weatherIds } =
    await saveAndQuitAfterPlaying(page);

  // Start a fresh JavaScript runtime while keeping this real IndexedDB save. Hold
  // the workspace code rather than the weather, so it outlasts the data load.
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(workspaceChunk, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/");
  const visibleLoading = page
    .locator("main [role='status']")
    .filter({ hasText: /^Loading[. …]*$/ });
  // Record stray text even if it flashes for a single painted frame. Screen-reader-only
  // status is welcome; a text fallback in the upper corner is not.
  await page.evaluate(() => {
    const root = document.documentElement;
    const observe = () => {
      for (const status of document.querySelectorAll<HTMLElement>(
        "main [role=status]",
      )) {
        if (!/^Loading[. …]*$/.test(status.textContent?.trim() ?? "")) continue;
        const bounds = status.getBoundingClientRect();
        if (bounds.width > 1 && bounds.height > 1 && status.checkVisibility())
          root.dataset.strayLoading = "true";
      }
      if (!document.querySelector("#appbar")) requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  });
  try {
    await Promise.all([
      page.waitForRequest(workspaceChunk),
      waitForSimulationDownloads(page, weatherIds),
      resume.click(),
    ]);
    // Only the mission loader includes the logo. The workspace fallback shares the plug.
    await expect(
      page
        .locator("main:not([inert]) .missionLoading")
        .getByRole("img", { name: "Electrify", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".missionLoadingArt")).toBeVisible();
    await expect(clock).toHaveCount(0);
    await expect(visibleLoading).toHaveCount(1);
    await expect(visibleLoading).toHaveClass("srOnly");
    await expect
      .poll(() =>
        visibleLoading.evaluate((el) => el.getBoundingClientRect().width),
      )
      .toBeLessThanOrEqual(1);
  } finally {
    release();
  }
  await expect(clock).toHaveAttribute("data-game-minute", String(minute));
  await expect(saveState).toHaveAttribute("data-active-save-id", saveId);
  await expect(page.locator(".missionLoadingArt")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-stray-loading",
    "true",
  );
});

test("cold Continue handles a workspace download failure before opening the save", async ({
  page,
}) => {
  const { clock, minute, resume, saveId, saveState, weatherIds } =
    await saveAndQuitAfterPlaying(page);
  const savedRecord = async () =>
    (await readSaveRecords(page)).find(
      ({ metadata }) => metadata.id === saveId,
    );
  const before = await savedRecord();
  expect(before).toBeDefined();

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    workspaceChunk,
    async (route) => {
      await held;
      await route.abort();
    },
    { times: 1 },
  );
  await page.goto("/");
  try {
    // Exercise a late workspace failure after the simulation downloads finish.
    await Promise.all([
      page.waitForRequest(workspaceChunk),
      waitForSimulationDownloads(page, weatherIds),
      resume.click(),
    ]);
  } finally {
    release();
  }

  // The mission loader reports a failed preload through the save flow. A workspace
  // that suspends after the save opens can only report a screen download error.
  const failure = page.getByRole("dialog", {
    name: "Could not prepare this game",
  });
  await expect(failure).toContainText("Could not load the game screen.");
  // Opening a save advances its stored revision even before the game clock mounts.
  expect(await savedRecord()).toEqual(before);
  await failure.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("button", { name: "Load", exact: true }).click();

  await expect(clock).toHaveAttribute("data-game-minute", String(minute));
  await expect(saveState).toHaveAttribute("data-active-save-id", saveId);
});
