import { expect, test as base, Page, Locator, TestInfo } from "./fixtures";
import { tutorialJournal } from "./tutorial-fixture";
import path from "node:path";
import { exposeValleyShortage } from "./layout";
import { verifyMenuKeyboard, waitForDesktopInput } from "./menu-keyboard";
import { expectReadableText, foregroundContrast } from "./contrast";
import { emptyPolicies } from "../src/helpers/Policies";
import { decodeSave } from "../src/SaveEncoding";
import type { GameType, SaveGameType, TerritoryTileId } from "../src/Types";
import {
  regionalConnectionTerrain,
  regionalMapViews,
  regionalTileCoordinates,
} from "../src/helpers/RegionalMap";
import type { TerritoryTileView } from "../src/helpers/TerritoryMapState";
import {
  purchaseRegionalConnection,
  regionalConnectionQuote,
} from "../src/helpers/RegionalConnections";
import { HEX_NEIGHBORS } from "../src/helpers/HexNeighbors";
import { TERRAIN_LABELS } from "../src/data/TerrainLabels";
import { loadSimData } from "../src/testing/SimData";
import type { TerritoryTileDefinition } from "../src/data/TerritoryTiles";
import { hexStepToward } from "../src/components/base/TerritoryHexGeometry";
import type {
  DesktopInputAction as InputAction,
  DesktopInputFrame as InputFrame,
  DesktopState,
} from "../src/Desktop";
import type { InstalledMod } from "../src/mods/Types";
import type { LobbyState } from "../src/multiplayer/SessionTransport";
import { editSavedGame, readSavedGame, readSaveRecords } from "./save-fixture";
import { holdTopBarForecast, releaseTopBarForecast } from "./top-bar-forecast";

const test = base.extend<{ initialInterfaceScale: string | undefined }>({
  initialInterfaceScale: [undefined, { option: true }],
});

const glyphs: InputFrame["glyphs"] = {
  up: { label: "D-pad up" },
  down: { label: "D-pad down" },
  left: { label: "D-pad left" },
  leftStick: { label: "Left stick" },
  right: { label: "D-pad right" },
  confirm: { label: "A" },
  back: { label: "B" },
  select: { label: "View" },
  pause: { label: "Y" },
  speedUp: { label: "RB" },
  speedDown: { label: "LB" },
  previousPane: { label: "LT" },
  nextPane: { label: "RT" },
  build: { label: "X" },
  previousChart: { label: "Left stick click" },
  nextChart: { label: "Right stick click" },
  rightStick: { label: "Right stick" },
};

function mockInputFrame(
  action?: InputAction | InputAction[],
  connection?: Pick<InputFrame, "connected" | "disconnected">,
): InputFrame {
  return {
    connected: true,
    glyphs,
    actions: action ? (Array.isArray(action) ? action : [action]) : [],
    ...connection,
  };
}

async function input(
  page: Page,
  action?: InputAction | InputAction[],
  connection?: Pick<InputFrame, "connected" | "disconnected">,
  useStick = false,
) {
  const frame = mockInputFrame(action, connection);
  if (
    useStick &&
    (action === "left" ||
      action === "right" ||
      action === "up" ||
      action === "down")
  ) {
    frame.actions = [];
    frame.sticks = {
      leftStick: {
        x: action === "left" ? -1 : action === "right" ? 1 : 0,
        y: action === "up" ? -1 : action === "down" ? 1 : 0,
      },
    };
  }
  await page.evaluate((detail) => {
    if (detail.sticks)
      window.dispatchEvent(
        new CustomEvent("mockSteamInput", {
          detail: { ...detail, sticks: {} },
        }),
      );
    window.dispatchEvent(new CustomEvent("mockSteamInput", { detail }));
    // Await the post-dispatch frame in this browser call. A second round trip
    // can wait behind another expensive map paint on software-rendered CI.
    // Each journey still awaits the action's observable result: a frame alone
    // does not establish dialog, native context, or text-entry readiness.
    return new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  }, frame);
}

/** Find controls using only the controller's normal focus traversal. */
async function select(
  page: Page,
  control: Locator,
  action: InputAction = "down",
  limit = 100,
) {
  // Entrance animations can expose controls while startup still owns an inert root.
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await expect(control).toBeVisible();
  await expect(control).toBeEnabled();
  // Resolve the target and inspect each controller stop in one browser call. Re-running
  // role queries across the map for every focus and geometry read dominates the journey on CI.
  const navigation = () =>
    control.evaluateAll((targets) => {
      const visibleSurfaces = Array.from(
        document.querySelectorAll(
          '[role="dialog"],[role="menu"],[role="listbox"]',
        ),
      ).filter((node) => {
        const bounds = node.getBoundingClientRect();
        return (
          bounds.width > 0 &&
          bounds.height > 0 &&
          node.checkVisibility({ visibilityProperty: true })
        );
      });
      const element = targets[0];
      const active = document.activeElement as HTMLElement | null;
      const focused = !!element && active === element;
      const controlledIds =
        focused && element.matches('[role="combobox"][aria-expanded="true"]')
          ? element.getAttribute("aria-controls")?.split(/\s+/)
          : undefined;
      const state = {
        count: targets.length,
        useStick:
          !visibleSurfaces.some(
            (node) => node.getAttribute("aria-modal") !== "false",
          ) &&
          !!Array.from(
            document.querySelectorAll(
              ".tileWorkspaceBuilding .constructionCapacitySlider input:not(:disabled)",
            ),
          ).find(
            (slider) =>
              !slider.closest('[aria-hidden="true"],[inert]') &&
              slider.checkVisibility({ visibilityProperty: true }),
          ),
        homeLoop:
          !!element?.closest("#menuCard") &&
          !document.querySelector(".couchSettingsPrompt"),
        roving:
          element?.getAttribute("tabindex") === "-1" &&
          !!element.parentElement?.matches('[role="group"],[role="tablist"]'),
        surfaces: visibleSurfaces.map((node) => [
          node.getAttribute("role"),
          node.id,
          node.getAttribute("aria-label"),
        ]),
        ownedListbox: visibleSurfaces.findIndex(
          (node) =>
            node.getAttribute("role") === "listbox" &&
            !!node.id &&
            controlledIds?.includes(node.id) &&
            document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1,
        ),
        focused,
      };
      if (!element || !active || active === document.body || state.focused)
        return { ...state, directions: ["down"], key: "body" };
      const geography =
        ".worldMapMarker,.territoryTileTarget,.territoryMapViewport";
      if (active.matches(geography) && !element.matches(geography)) {
        // Every arrow belongs to map geography. Back returns to its toolbar.
        return { ...state, directions: [], key: "map" };
      }
      const target = element.getBoundingClientRect();
      const from = active.getBoundingClientRect();
      const sameRow =
        Math.min(from.bottom, target.bottom) >
        Math.max(from.top, target.top) +
          Math.min(from.height, target.height) / 2;
      const horizontalDirection = target.left > from.left ? "right" : "left";
      const verticalDirection = target.top > from.top ? "down" : "up";
      const horizontal =
        sameRow &&
        !active.matches(
          'input[type="range"],select,[role="combobox"],.accessibleChart > [role="img"]',
        );
      // If the nearest row leads back here, try the other axis toward the
      // destination before exploring directions that take us farther away.
      const directions = horizontal
        ? [horizontalDirection, verticalDirection]
        : [verticalDirection, horizontalDirection];
      // Roving groups consume arrows on their own axis. To leave one, try
      // the perpendicular directions before exploring the other routes.
      const group = active.parentElement;
      if (
        active.matches("button[tabindex]") &&
        group?.matches('[role="group"],[role="tablist"]') &&
        !group.contains(element) &&
        group.querySelector(':scope > button[tabindex="-1"]')
      ) {
        const orientation =
          group.getAttribute("aria-orientation") ??
          (group.matches(".MuiToggleButtonGroup-vertical")
            ? "vertical"
            : group.matches('.MuiToggleButtonGroup-horizontal,[role="tablist"]')
              ? "horizontal"
              : undefined);
        if (orientation === "vertical")
          directions.unshift(
            horizontalDirection,
            horizontalDirection === "left" ? "right" : "left",
          );
        if (orientation === "horizontal")
          directions.unshift(
            verticalDirection,
            verticalDirection === "up" ? "down" : "up",
          );
      }
      return {
        ...state,
        directions,
        key: `${active.tagName}/${active.id}/${active.getAttribute("aria-label")}/${active.textContent?.slice(0, 50)}/${active.parentElement?.textContent?.slice(0, 60)}`,
      };
    });
  let movement = await navigation();
  expect(movement.count, "unique control at the start of navigation").toBe(1);
  const roving = movement.roving;
  if (roving) {
    // Roving groups expose one vertical tab stop. Enter it before moving within
    // the group, just as a player does with the D-pad.
    const group = control.locator("..");
    const entry = group.locator('button[tabindex="0"]');
    await expect(entry).toHaveCount(1);
    await select(page, entry, "down", limit);
    const forward = await control.evaluate(
      (element) =>
        !!(
          document.activeElement!.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ),
    );
    const vertical =
      (await group.getAttribute("aria-orientation")) === "vertical";
    action = vertical ? (forward ? "down" : "up") : forward ? "right" : "left";
    movement = await navigation();
  }

  if (movement.homeLoop) {
    for (let attempt = 0; attempt < limit; attempt++) {
      if (
        await control.evaluate((element) => element === document.activeElement)
      )
        return;
      await input(page, action);
    }
    await expect(control, "reachable through the home menu loop").toBeFocused();
    return;
  }
  const expectedSurfaces = movement.surfaces;
  const visited = new Map<string, number>();
  for (let attempt = 0; attempt <= limit; attempt++) {
    expect(
      movement.count,
      "the target must remain available during navigation",
    ).toBe(1);
    // A combobox may open its own listbox on focus. Every other popup, including
    // ones already open before traversal, must still match the starting state.
    const surfaces =
      movement.surfaces.length === expectedSurfaces.length + 1
        ? movement.surfaces.filter(
            (_, index) => index !== movement.ownedListbox,
          )
        : movement.surfaces;
    expect(
      surfaces,
      "directional focus traversal must not open or dismiss a popup",
    ).toEqual(expectedSurfaces);
    if (movement.focused || attempt === limit) break;
    const count = visited.get(movement.key) ?? 0;
    visited.set(movement.key, count + 1);
    // Reaching the same stop again means the preceding choice led back here.
    // Try a different direction before repeating that route.
    const directions = [
      ...new Set([
        ...(roving ? [action] : []),
        ...movement.directions,
        "down",
        "right",
        "up",
        "left",
      ]),
    ];
    // Even on a repeat visit, arrows only move the map.
    await input(
      page,
      movement.key === "map"
        ? "back"
        : (directions[count % directions.length] as InputAction),
      undefined,
      movement.useStick,
    );
    movement = await navigation();
  }
  expect(
    movement.focused,
    "reachable through the rendered control positions",
  ).toBe(true);
}

async function reorderFirstFleetRow(page: Page) {
  const rows = page.locator(".facilities:visible .facilityRow");
  const firstId = (await rows.first().getAttribute("data-rfd-draggable-id"))!;
  const grip = rows.first().getByRole("button", { name: /^Reorder / });
  await select(page, grip);
  await input(page, "confirm");
  await expect(page.locator(".facilityRow.dragging")).toHaveCount(1);

  await input(page, "down");
  await expect
    .poll(async () => {
      const row = await page.locator(".facilityRow.dragging").boundingBox();
      const above = await rows.nth(1).boundingBox();
      return Math.abs(row!.y - above!.y - above!.height);
    }, "lifted row covers the second dispatch slot")
    .toBeLessThan(2);
  await input(page, "confirm");
  await expect(page.locator(".facilityRow.dragging")).toHaveCount(0);
  await expect(rows.nth(1)).toHaveAttribute("data-rfd-draggable-id", firstId);
  return { rows, firstId };
}

async function reopenReorderedFleetChart(
  page: Page,
  rows: Locator,
  firstId: string,
) {
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  const charts = fleet.locator('.accessibleChart > [role="img"][tabindex="0"]');
  await expect(charts.first()).toBeHidden();
  await input(page, "nextChart");
  await expect(charts.first()).toBeVisible();
  const chart = charts.and(page.locator(":focus"));
  await expect(chart).toBeFocused();
  await expect(rows.nth(1)).toHaveAttribute("data-rfd-draggable-id", firstId);
  return chart;
}

/** Enter the roving map stop, then let D-pad movement reveal virtualized cells. */
async function selectMapTile(page: Page, id: TerritoryTileId) {
  const target = page.locator(`[data-map-target="${id}"]`);
  if (
    !(await page
      .locator(".territoryMapViewport:focus, [data-map-target]:focus")
      .count())
  ) {
    const entry = page.getByRole("button", {
      name: "Map layers",
      exact: true,
    });
    await expect(page.locator("html")).toHaveAttribute(
      "data-mock-input-context",
      "Gameplay",
    );
    if (
      !(await entry.evaluate((element) => element === document.activeElement))
    ) {
      await input(page, "previousPane");
      await expect(
        page.getByRole("region", { name: "Scenario", exact: true }),
      ).toBeVisible();
      await input(page, "nextPane");
      await expect(entry).toBeFocused();
    }
    await input(page, "up");
    await expect(page.locator('[data-map-target][tabindex="0"]')).toBeFocused();
  }
  const game = await readSavedGame(page);
  expect(game).toBeDefined();
  await navigateMapTiles(
    page,
    id,
    regionalMapViews(game!).map(({ tile }) => tile),
  );
  return target;
}

async function navigateMapTiles(
  page: Page,
  id: TerritoryTileId,
  tiles: readonly Pick<TerritoryTileDefinition, "id" | "q" | "r">[],
) {
  const cursor = page.locator(
    '[data-map-target][data-controller-hovered="true"]',
  );
  const current = (await cursor.count())
    ? cursor
    : page.locator("[data-map-target]:focus");
  const currentId = (await current.getAttribute(
    "data-map-target",
  )) as TerritoryTileId;
  // Plan over revealed geography, including cells outside the mounted viewport.
  // The map's flattened hexes can make vertical movement skip a staggered row.
  const positions = new Map(
    tiles.map((tile) => [`${tile.q},${tile.r}`, tile.id]),
  );
  const board = new Set(positions.keys());
  const directions = [
    ["left", -1, 0],
    ["right", 1, 0],
    ["up", 0, -1],
    ["down", 0, 1],
  ] as const;
  const routes = new Map<TerritoryTileId, InputAction[]>([[currentId, []]]);
  const queue = [currentId];
  for (const fromId of queue) {
    if (routes.has(id)) break;
    const from = tiles.find((tile) => tile.id === fromId)!;
    for (const [action, x, y] of directions) {
      const step = hexStepToward(from, board, { x, y });
      const next = step && positions.get(`${step.q},${step.r}`);
      if (!next || routes.has(next)) continue;
      routes.set(next, [...routes.get(fromId)!, action]);
      queue.push(next);
    }
  }
  expect(routes.has(id), "tile is reachable through the D-pad map graph").toBe(
    true,
  );
  for (const action of routes.get(id)!) await input(page, action);
  await expect(
    page.locator(
      `[data-map-target="${id}"]:is(:focus,[data-controller-hovered="true"])`,
    ),
    "reachable through map geography",
  ).toHaveCount(1);
}

test.beforeEach(async ({ page, initialInterfaceScale }, info) => {
  const showPrompt = info.title.startsWith("TV first launch");
  const setup = {
    glyphs,
    initialInterfaceScale,
    showPrompt,
    connected: !showPrompt || info.title.includes("connected-controller"),
  };
  await page.addInitScript((setup) => {
    const { glyphs, initialInterfaceScale, showPrompt, connected } = setup;
    if (sessionStorage.getItem("mockKeepPreferencesOnReload") !== "true")
      localStorage.clear();
    if (initialInterfaceScale !== undefined)
      localStorage.setItem("interfaceScale", initialInterfaceScale);
    if (!showPrompt) localStorage.setItem("couchPromptShown", "true");
    // Keep game hazards independent of retries, wall time and worker scheduling.
    Math.random = () => 0.25;
    localStorage.setItem("audioEnabled", "false");
    // A returning learner can choose a challenge from the real New Game catalog.
    localStorage.setItem(
      "plays",
      JSON.stringify({
        plays: [{ scenarioId: 1, date: "2026-01-01", timesPlayed: 1 }],
      }),
    );
    const noop = () => () => {};
    const display = {
      fullscreen: false,
      width: 1280,
      height: 800,
      resolutions: [{ width: 1280, height: 800 }],
    };
    const frame = {
      connected,
      actions: [],
      glyphs,
    };
    const selfId = "76561198000000001";
    let entries: InstalledMod[] = [
      {
        key: "workshop:777",
        source: "workshop",
        workshopId: "777",
        enabled: true,
        pack: {
          schemaVersion: 1,
          gameApi: 1,
          id: "deck-grid",
          title: "Deck Grid",
          creator: "QA",
          version: "1.0.0",
          description: "A small grid for controller checks.",
          seed: 42,
          baseScenarioId: 999,
        },
      },
    ];
    const joinedLobby: LobbyState = {
      available: true,
      lobbyId: "fe2b3691-dbef-4db3-bc2c-87760dddbc56",
      hostId: "friend-host",
      selfId,
      members: [
        { id: "friend-host", name: "Friend" },
        { id: selfId, name: "Deck player" },
      ],
      connected: [],
    };
    window.electrifyDesktop = {
      apiVersion: 1,
      steamEdition: true,
      getState: async () => ({
        display,
        steam: {
          available: true,
          online: true,
          cloudEnabled: false,
          steamId: selfId,
          displayName: "Deck player",
          presentation: JSON.parse(
            sessionStorage.getItem("mockSteamPresentation") || "null",
          ) as DesktopState["steam"]["presentation"],
        },
      }),
      setDisplay: async () => display,
      mods: async (request) => {
        document.documentElement.dataset.mockModRequest = request.kind;
        if (request.kind === "enable")
          entries = entries.map((entry) =>
            entry.key === request.key
              ? { ...entry, enabled: request.enabled }
              : entry,
          );
        return { entries };
      },
      crossplayRequest: async (operation, body, _requestId, userAction) => {
        if (operation === "room/state")
          return { ok: true, value: { lobby: joinedLobby, authority: null } };
        if (
          operation === "room/join" &&
          userAction &&
          body &&
          typeof body === "object" &&
          "invite" in body &&
          typeof body.invite === "string"
        ) {
          document.documentElement.dataset.mockJoinedInvite = body.invite;
          return { ok: true, value: { lobby: joinedLobby, authority: null } };
        }
        return { ok: false, code: "unavailable" };
      },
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
      submitScore: async () => {},
      openFriends: async () => {},
      setActivity: async () => {},
      addTimelineEvent: async () => {},
      setInputContext: async (context) => {
        document.documentElement.dataset.mockInputContext = context;
        return frame;
      },
      onInput: (callback) => {
        const handler = (event: Event) =>
          callback((event as CustomEvent<InputFrame>).detail);
        window.addEventListener("mockSteamInput", handler);
        return () => window.removeEventListener("mockSteamInput", handler);
      },
      showTextInput: (request) => {
        document.documentElement.dataset.mockTextInput =
          JSON.stringify(request);
        return new Promise((resolve) => {
          window.addEventListener(
            "mockSteamTextResult",
            (event: Event) => {
              resolve((event as CustomEvent).detail);
            },
            { once: true },
          );
        });
      },
    };
  }, setup);
});

test("desktop keyboard navigation waits for native display state", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    sessionStorage.setItem("mockKeepPreferencesOnReload", "true");
    localStorage.setItem("musicVolume", "0.5");
  });
  await page.reload();
  await waitForDesktopInput(page);
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeFocused();
  await page.evaluate(() => {
    const desktop = window.electrifyDesktop!;
    const getState = desktop.getState;
    desktop.getState = async () => {
      // Delay native replies after startup so Settings first renders disabled.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return getState();
    };
  });

  const fullscreen = page.getByRole("switch", {
    name: "Fullscreen",
    exact: true,
  });
  const step = "ArrowDown focuses Fullscreen after native display state loads";
  await test.step(step, async () => {
    await Promise.all([
      expect(fullscreen).toBeDisabled(),
      verifyMenuKeyboard(page, "desktop"),
    ]);
    await test.info().attach(`repair-proof:${step}`, {
      body: "passed",
      contentType: "text/plain",
    });
  });
});

test("desktop home buttons share a width and Escape returns from menu pages @short-deck", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await waitForDesktopInput(page);
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Achievements", exact: true }),
  ).toHaveCount(0);
  const bounds = (await play.boundingBox())!;
  for (const button of await page.locator("#centeredMenu button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.width, await button.innerText()).toBeCloseTo(bounds.width, 0);
    expect(box.x, await button.innerText()).toBeCloseTo(bounds.x, 0);
  }
  if (
    process.env.REVIEW_SCREENSHOT_DIR &&
    testInfo.project.name === "deck-800-light"
  ) {
    await page.getByRole("button", { name: "Manual", exact: true }).focus();
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        "menu-steam-desktop.png",
      ),
      animations: "disabled",
    });
  }
  for (const title of ["Manual", "Settings", "Mods"]) {
    await page.getByRole("button", { name: title, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.keyboard.press("Escape");
    await expect(play).toBeVisible();
    await expect(page.locator(".screenPage")).toHaveCount(0);
  }
});

test("menu movement under a stationary pointer preserves keyboard navigation @docked-controller", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await page.locator("#centeredMenu").evaluate(async (menu) => {
    await Promise.all(
      menu
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished),
    );
  });
  const play = page.getByRole("button", { name: "Play", exact: true });
  // Tutorial sits directly below Play, ahead of the friends and settings group.
  const tutorials = page.getByRole("button", { name: /Tutorial/ });
  const friends = page.getByRole("button", {
    name: "Play online",
    exact: true,
  });
  const mods = page.getByRole("button", { name: "Mods", exact: true });
  await waitForDesktopInput(page);

  await friends.hover();
  await expect(friends).toBeFocused();
  await play.focus();
  await page.keyboard.press("ArrowDown");
  await expect(tutorials).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(friends).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(mods).toBeFocused();

  // Like the desktop entrance, move controls away and back beneath an unmoved mouse.
  await friends.evaluate((button) => {
    button.addEventListener(
      "pointerout",
      () => {
        button.dataset.pointerBoundary = "left";
      },
      { once: true },
    );
    button.addEventListener(
      "pointerover",
      () => {
        button.dataset.pointerBoundary = "returned";
      },
      { once: true },
    );
    document.getElementById("centeredMenu")!.style.transform =
      "translateX(10000px)";
  });
  // Observe both boundary events on the target button. A menu-wide :hover
  // check alone does not establish that this button will receive pointerover.
  await expect(friends).toHaveAttribute("data-pointer-boundary", "left");
  await expect(page.locator("#centeredMenu:hover")).toHaveCount(0);
  await page.locator("#centeredMenu").evaluate((menu) => {
    menu.style.transform = "none";
  });
  await expect(friends).toHaveAttribute("data-pointer-boundary", "returned");
  await expect(mods).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(friends).toBeFocused();

  // Moving the mouse intentionally still selects the hovered control.
  await mods.hover();
  await expect(mods).toBeFocused();
});

test("D-pad reaches the Settings footer and hands off to the keyboard @docked-controller", async ({
  page,
}) => {
  await page.goto("/");
  await waitForDesktopInput(page);
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const shortcuts = page.locator("#keyboard-shortcuts-summary");
  await expect(shortcuts).toHaveAttribute("aria-expanded", "false");
  await shortcuts.focus();
  await expect(shortcuts).toBeFocused();

  const credits = page.getByRole("button", { name: "Credits and licenses" });
  await test.step("one D-pad Down focuses Credits from the last Settings row", async () => {
    await input(page, "down");
    await expect(credits).toBeFocused();
    await test
      .info()
      .attach(
        "repair-proof:one D-pad Down focuses Credits from the last Settings row",
        { body: "passed", contentType: "text/plain" },
      );
  });

  // A physical arrow still uses the Settings row navigation after controller input.
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-controller-input", "true");
  await shortcuts.focus();
  await page.keyboard.press("ArrowDown");
  await expect(root).not.toHaveAttribute("data-controller-input");
  await expect(shortcuts).toBeFocused();
});

test("TV home controller navigation includes every footer icon and wraps", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("interfaceScale", "1.5");
  });
  await page.goto("/");
  await waitForDesktopInput(page);
  await expect(page.locator("html")).toHaveAttribute(
    "data-interface-scale",
    "1.5",
  );
  const actions = page.locator("#menuCard button,#menuCard a[href]");
  await select(page, actions.first(), "up");
  const count = await actions.count();
  await expect(actions.first()).toBeFocused();
  for (const direction of ["down", "right"] as const) {
    for (let index = 1; index <= count; index++) {
      await input(page, direction);
      const selected = actions.nth(index % count);
      await expect(selected).toBeFocused();
      if (
        await selected.evaluate(
          (element) => !!element.closest(".mainMenuFooter"),
        )
      ) {
        await expect(page.getByRole("tooltip")).toHaveText(
          (await selected.getAttribute("aria-label"))!,
        );
      } else {
        await expect(page.getByRole("tooltip")).toHaveCount(0);
      }
    }
  }
  for (const direction of ["up", "left"] as const) {
    for (let index = count - 1; index >= 0; index--) {
      await input(page, direction);
      await expect(actions.nth(index)).toBeFocused();
    }
  }
  const manual = page
    .locator(".mainMenuFooter")
    .getByRole("button", { name: "Manual", exact: true });
  await select(page, manual);
  await expect(page.getByRole("tooltip")).toHaveText("Manual");
  await input(page, "confirm");
  await expect(
    page.getByRole("heading", { name: "Manual", exact: true }),
  ).toBeVisible();
  await input(page, "back");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeFocused();
});

test("TV footer tooltips follow controller selection after mouse input @controller-palette @docked-controller", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Controller focus visibility differs by browser; exercise the fallback explicitly.
    const matches = Element.prototype.matches;
    Element.prototype.matches = function (this: Element, selector: string) {
      return selector === ":focus-visible" && this.closest(".mainMenuFooter")
        ? false
        : matches.call(this, selector);
    };
  });
  await page.goto("/");
  await waitForDesktopInput(page);
  await page.getByRole("button", { name: "Play", exact: true }).hover();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-controller-input",
    "true",
  );
  const manual = page
    .locator(".mainMenuFooter")
    .getByRole("button", { name: "Manual", exact: true });
  await select(page, manual);
  expect(
    await manual.evaluate((element) => element.matches(":focus-visible")),
  ).toBe(false);
  await expect(page.getByRole("tooltip")).toHaveText("Manual");
  await input(page, "back");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(manual).toBeFocused();
  await input(page, "right");
  await expect(page.getByRole("tooltip")).toHaveText(
    "Join the Electrify Discord",
  );
  await input(page, "left");
  await expect(page.getByRole("tooltip")).toHaveText("Manual");
});

test("controller text entry searches the manual, cancels and restores field focus", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  const manual = page.getByRole("button", { name: "Manual", exact: true });
  await select(page, manual);
  await input(page, "confirm");
  const search = page.getByRole("textbox", { name: "Search the manual" });
  await select(page, search);
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-text-input",
    /Search the manual/,
  );
  // Direction and Back belong to the Steam keyboard until it dismisses.
  await input(page, "down");
  await input(page, "back");
  await expect(search).toBeFocused();
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("mockSteamTextResult", {
        detail: { status: "submitted", text: "blackouts" },
      }),
    );
  });
  await expect(search).toHaveValue("blackouts");
  await expect(search).toBeFocused();
  // Filtered results prove the React state received the native edit.
  await expect(page.locator("#manual-blackouts-header")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-text-input",
    /"text":"blackouts"/,
  );
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    window.dispatchEvent(
      new CustomEvent("mockSteamTextResult", {
        detail: { status: "cancelled" },
      }),
    );
  });
  await expect(search).toHaveValue("blackouts");
  await expect(search).toBeFocused();
  await input(page, "down");
  await expect(search).not.toBeFocused();
});

async function startControllerCarbonFee(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem("interfaceScale", "1.25"),
  );
  await page.goto("/");
  await waitForDesktopInput(page);
  // The controller can be ready before startup releases the home controls.
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeFocused();
  // A one-shot selection must survive a simultaneous held-direction repeat.
  await input(page, ["down", "confirm"]);
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Available games" })
      .locator("button")
      .first(),
  ).toBeFocused();
  const scenario = page.getByRole("button", {
    name: "View Carbon Fee details",
    exact: true,
  });
  await select(page, scenario);
  await input(page, "confirm");
  const start = page.getByRole("button", { name: "Start game", exact: true });
  await expect(start).toBeFocused();
  await input(page, "confirm");
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Gameplay",
  );
}

test("semantic actions play, build, adjust pricing, inspect charts and save at 125% interface scale", async ({
  page,
}, testInfo) => {
  await startControllerCarbonFee(page);
  await expect.poll(async () => (await readSaveRecords(page)).length).toBe(1);
  const original = decodeSave(
    (await readSaveRecords(page))[0].save,
  ) as SaveGameType;

  await input(page, "build");
  const build = page.getByRole("region", { name: "Build", exact: true });
  await expect(build).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const review = build.getByRole("button", {
    name: "Select site for Solar",
    exact: true,
  });
  await select(page, review);
  await input(page, "confirm");
  const purchase = page.getByRole("dialog");
  await expect(purchase.getByText("Choose a highlighted site.")).toBeVisible();
  const site = page.locator('[data-project-site="owned"]').first();
  await site.focus();
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-controller-input",
    "true",
  );
  await expect(
    purchase.getByRole("button", { name: "Loan", exact: true }),
  ).toBeVisible();
  const cash = purchase.getByRole("button", { name: "Cash", exact: true });
  const loan = purchase.getByRole("button", { name: "Loan", exact: true });
  await expect((await cash.isEnabled()) ? cash : loan).toBeFocused();
  await select(page, loan);
  await input(page, "confirm");
  await expect(purchase).toHaveCount(0);
  await expect(build).toHaveCount(0);

  // Open Fleet directly. The map's tile buttons make a single pane step
  // depend on whichever dock control last held the roving tab.
  const fleetNav = page
    .getByRole("navigation", { name: "Game actions" })
    .getByRole("button", { name: "Fleet", exact: true });
  await fleetNav.focus();
  await input(page, "confirm");
  await expect(
    page.getByRole("region", { name: "Fleet", exact: true }),
  ).toBeVisible();
  // A frontmost construction receipt can draw D-pad focus out of Fleet.
  // Check the front as it is now, since the receipt can expire or be queued.
  const constructionNotice = page
    .locator("[data-notification-front]")
    .filter({ hasText: /Construction started: solar plant/ });
  const dismissed = await constructionNotice
    .getByRole("button", { name: "Dismiss notification", exact: true })
    .evaluateAll((buttons, detail) => {
      const button = buttons[0];
      if (!(button instanceof HTMLButtonElement)) return false;
      button.focus();
      if (document.activeElement !== button) return false;
      window.dispatchEvent(new CustomEvent("mockSteamInput", { detail }));
      return true;
    }, mockInputFrame("confirm"));
  if (dismissed)
    await expect(constructionNotice).toHaveCount(0, { timeout: 3000 });

  const { rows, firstId } = await reorderFirstFleetRow(page);
  await input(page, "confirm");
  await expect(page.locator(".facilityRow.dragging")).toHaveCount(1);
  await input(page, "up");
  await input(page, "back");
  await expect(page.locator(".facilityRow.dragging")).toHaveCount(0);
  await expect(rows.nth(1)).toHaveAttribute("data-rfd-draggable-id", firstId);

  await input(page, "build");
  await expect(build).toBeVisible();
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  for (const destination of ["Fleet", "Agreements", "Programs"]) {
    await input(page, "nextPane");
    await expect(
      page.getByRole("region", { name: destination, exact: true }),
    ).toBeVisible();
  }
  const rate = programs.getByRole("slider", {
    name: "The rate you charge for electricity generation",
    exact: true,
  });
  await select(page, rate);
  await expect(programs.locator(".MuiSlider-thumb:focus-within")).toHaveCSS(
    "outline-style",
    "solid",
  );
  const initialRate = Number(await rate.getAttribute("aria-valuenow"));
  await input(page, "right");
  await expect(rate).not.toHaveAttribute("aria-valuenow", String(initialRate));
  const changedRate = Number(await rate.getAttribute("aria-valuenow"));
  await expect(
    page.getByRole("complementary", { name: "Controller controls" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  if (process.env.REVIEW_SCREENSHOT_DIR) {
    await expect(page.locator(".MuiSnackbar-root")).toHaveCount(0);
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `steam-input-${testInfo.project.name}.png`,
      ),
      animations: "disabled",
    });
  }
  for (const destination of ["Insights", "Events", "Scenario"]) {
    await input(page, "nextPane");
    await expect(
      page.getByRole("region", { name: destination, exact: true }),
    ).toBeVisible();
  }
  await input(page, "nextPane");
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(0);
  await expect(programs).toHaveCount(0);
  const chart = await reopenReorderedFleetChart(page, rows, firstId);
  await input(page, "confirm");
  await expect(chart.locator("..").getByRole("status")).not.toBeEmpty();
  await input(page, "right");
  await input(page, "back");

  const paused = page.getByRole("button", { name: "pause", exact: true });
  const wasPaused = (await paused.getAttribute("aria-pressed")) === "true";
  await input(page, "pause");
  await expect(paused).toHaveAttribute("aria-pressed", String(!wasPaused));
  await input(page, "speedUp");
  await expect(paused).toHaveAttribute("aria-pressed", "false");
  await input(page, undefined, { connected: false, disconnected: true });
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("status").filter({ hasText: "Controller disconnected" }),
  ).toBeVisible();
  await input(page);
  await expect(paused).toHaveAttribute("aria-pressed", "true");

  await input(page, "back");
  await expect(
    page.getByRole("region", { name: "Fleet", exact: true }),
  ).toBeHidden();
  await input(page, "back");
  const quit = page
    .getByRole("dialog", { name: "Game menu" })
    .getByRole("button", { name: "Save & Quit", exact: true });
  await select(page, quit);
  await input(page, "confirm");
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeVisible();
  const saved = decodeSave(
    (await readSaveRecords(page))[0].save,
  ) as SaveGameType;
  expect(saved.game.facilities).toHaveLength(
    original.game.facilities.length + 1,
  );
  expect(
    saved.game.facilities.some((facility) => facility.name === "Solar"),
  ).toBe(true);
  expect(saved.game.dollarsPerkWh).toBe(changedRate);
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  await select(page, page.getByRole("button", { name: "Saves", exact: true }));
  await input(page, "confirm");
  await select(
    page,
    page.getByRole("button", { name: /^Actions for / }).first(),
  );
  await input(page, "confirm");
  await select(
    page,
    page.getByRole("menuitem", { name: "Rename", exact: true }),
  );
  await input(page, "confirm");
  const saveName = page.getByRole("textbox", {
    name: "Save name",
    exact: true,
  });
  // The actions menu can still be exiting while the rename dialog is visible.
  // Begin directional traversal only once that earlier popup has left the input surface.
  await expect(page.locator('[role="menu"]:visible')).toHaveCount(0);
  await select(page, saveName);
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-text-input",
    /Save name/,
  );
  await submitText(page, "Deck renamed save", saveName);
  await select(page, page.getByRole("button", { name: "Rename", exact: true }));
  await input(page, "confirm");
  await expect(
    page.getByRole("article", { name: "Deck renamed save", exact: true }),
  ).toBeVisible();
});

test("controller restores the program decision Back button after Settings", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Math.random = () => 0.25;
  });
  await page.goto("/?scenario=106");
  await select(
    page,
    page.getByRole("button", { name: "Start game", exact: true }),
  );
  await input(page, "confirm");
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await editSavedGame(page, ({ game }) => {
    game.policies ??= emptyPolicies(game.date.monthsElapsed);
    Object.assign(game.policies.programs.timeOfUse, {
      tier: "On",
      startHour: 17,
    });
  });
  await page.goto("/");
  await select(
    page,
    page.getByRole("button", { name: "Continue", exact: true }),
  );
  await input(page, "confirm");
  await expect(page.locator("#programsNav")).toBeVisible();
  await page.locator("#programsNav").focus();
  await input(page, "confirm");
  const programs = page.getByRole("region", { name: "Programs", exact: true });
  const tariff = programs.getByRole("button", {
    name: "Time-of-use tariff · On",
    exact: true,
  });
  await tariff.focus();
  await input(page, "confirm");
  const footer = programs.locator(".customerProgramsActions");
  const turnOff = footer.getByRole("button", { name: "Turn off next month" });
  await expect(turnOff).toBeEnabled();
  await expect(turnOff).toBeFocused();
  const back = footer.getByRole("button", { name: "Back", exact: true });
  await back.focus();
  await expect(back).toBeFocused();

  // Jump directly to the app bar so no other tool control replaces the remembered Back.
  await page.locator(".gameMenuButton").focus();
  await input(page, "confirm");
  const menu = page.getByRole("dialog", { name: "Game menu" });
  await select(
    page,
    menu.getByRole("button", { name: "Settings", exact: true }),
  );
  await input(page, "confirm");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".gameWorkspace")).toHaveCount(0);
  await input(page, "back");
  await expect(turnOff).toBeEnabled();
  await expect(back).toBeFocused();
});

test("controller Build remembers Storage when reopened at 125% interface scale", async ({
  page,
}) => {
  await startControllerCarbonFee(page);
  const fleetNav = page
    .getByRole("navigation", { name: "Game actions" })
    .getByRole("button", { name: "Fleet", exact: true });
  await fleetNav.focus();
  await input(page, "confirm");
  await expect(
    page.getByRole("region", { name: "Fleet", exact: true }),
  ).toBeVisible();
  await input(page, "build");
  const build = page.getByRole("region", { name: "Build", exact: true });
  await expect(build).toBeVisible();
  await page.getByRole("tab", { name: "Storage", exact: true }).click();
  await input(page, "nextPane");
  await expect(build).toHaveCount(0);
  const heading = page.getByRole("heading", { name: "Fleet", exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await input(page, "previousPane");
  await input(page, "build");
  await expect(build).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Storage", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

test("connected controller keeps the focus ring after pointer input", async ({
  page,
}) => {
  await startControllerCarbonFee(page);
  await input(page, "build");
  const build = page.getByRole("region", { name: "Build", exact: true });
  const tab = build.getByRole("tab", { name: "Generators" });
  await tab.click();
  await expect(tab).toBeFocused();
  const step = "a connected controller keeps the pointer-focused tab ring";
  await test.step(step, async () => {
    await expect(tab).toHaveCSS("outline-style", "solid");
    await test.info().attach(`repair-proof:${step}`, {
      body: "passed",
      contentType: "text/plain",
    });
  });
  await input(page, undefined, { connected: false });
  await expect(tab).toBeFocused();
  await expect(tab).toHaveCSS("outline-style", "none");
});

test("controller hints follow the active device without blocking keyboard navigation @controller-touch", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  const hints = page.getByRole("complementary", {
    name: "Controller controls",
  });
  await expect(hints).toHaveCount(0);
  await input(page, "down");
  await expect(hints).toBeVisible();
  await expect(
    hints.getByRole("img", { name: "A", exact: true }),
  ).toBeVisible();
  await expect(hints).toContainText("Select");
  await page.keyboard.press("ArrowDown");
  await expect(hints).toHaveCount(0);
  await input(page, "up");
  await expect(hints).toBeVisible();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  if (testInfo.project.use.hasTouch) await settings.tap();
  else await settings.click();
  await expect(hints).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
});

async function submitText(page: Page, text: string, field: Locator) {
  await page.evaluate((text) => {
    window.dispatchEvent(
      new CustomEvent("mockSteamTextResult", {
        detail: { status: "submitted", text },
      }),
    );
  }, text);
  // Observe the real React edit and the controller's focus restoration before navigating.
  await expect(field).toHaveValue(text);
  await expect(field).toBeFocused();
}

async function chooseNewGame(page: Page) {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  await select(page, page.getByRole("button", { name: "Play", exact: true }));
  await input(page, "confirm");
  await expect(
    page.getByRole("heading", { name: "Choose a game", exact: true }),
  ).toBeVisible();
}

test("controller chooses an autocomplete city and starts a custom game", async ({
  page,
}) => {
  await chooseNewGame(page);
  await select(
    page,
    page.getByRole("button", { name: "View Custom Game details", exact: true }),
  );
  await input(page, "confirm");
  const search = page.getByRole("combobox", { name: "Search playable cities" });
  await select(page, search);
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-text-input",
    /Search playable cities/,
  );
  await submitText(page, "Paris", search);
  await expect(
    page.getByRole("option", { name: "Paris, France", exact: true }),
  ).toBeVisible();
  await input(page, "down");
  await input(page, "confirm");
  await expect(search).toHaveValue("Paris, France");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(search).not.toBeFocused();
  await expect(page.locator('.worldMapMarker[tabindex="0"]')).toBeFocused();
  await select(page, page.locator('.worldMapMarker[tabindex="0"]'));
  await input(page, "back");
  await expect(
    page.getByRole("group", { name: "Map zoom controls" }).locator(":focus"),
  ).toHaveCount(1);
  await input(page, "up");
  await expect(search).toBeFocused();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  // A trusted keyboard or pointer can still open the picker after a D-pad pass.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(search).toBeFocused();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await input(page, "down");
  await expect(search).not.toBeFocused();
  await search.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  const start = page
    .locator("#topbar")
    .getByRole("button", { name: "Start", exact: true });
  await select(page, start);
  await expect(start).toBeFocused();
  await input(page, "confirm");
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await expect.poll(async () => (await readSaveRecords(page)).length).toBe(1);
  const save = decodeSave(
    (await readSaveRecords(page))[0].save,
  ) as SaveGameType;
  expect(save.game.location.name).toBe("Paris, France");
});

test("controller changes interface scale, keeps settings reachable and persists it @short-deck @controller-minimum", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  await select(
    page,
    page.getByRole("button", { name: "Settings", exact: true }),
  );
  await input(page, "confirm");
  const scale = page.getByRole("combobox", {
    name: "Interface scale",
    exact: true,
  });
  await select(page, scale);
  await input(page, "right");
  await expect(scale).toBeFocused();
  await expect(scale).toHaveValue("1.25");
  await expect(page.locator("html")).toHaveCSS("font-size", "20px");
  // This solo desktop bridge supports keyboard shortcuts alongside the controller.
  await expect(page.getByText(/F11 or Alt\+Enter/)).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Controller controls" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `text-size-${testInfo.project.name}.png`,
      ),
      animations: "disabled",
    });
  await input(page, "back");
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible();
  await select(
    page,
    page.getByRole("button", { name: "Settings", exact: true }),
  );
  await input(page, "confirm");
  await expect(scale).toHaveValue("1.25");
  await page.keyboard.press("Tab");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-controller-input",
  );
  await expect(page.getByText(/F11 or Alt\+Enter/)).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("interfaceScale")),
  ).toBe("1.25");
});

test("controller opens Workshop and enters a multiplayer invite with Steam text entry", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  await select(page, page.getByRole("button", { name: "Mods", exact: true }));
  await input(page, "confirm");
  const enabled = page.getByRole("switch", {
    name: "Deck Grid enabled",
    exact: true,
  });
  // Play appears once the mod's peak demand is prepared, after initial focus has settled below it.
  await select(
    page,
    page.getByRole("button", { name: "Play Deck Grid", exact: true }),
    "up",
  );
  await input(page, "right");
  await expect(enabled).toBeFocused();
  await input(page, "confirm");
  await expect(enabled).not.toBeChecked();
  await input(page, "confirm");
  await expect(enabled).toBeChecked();
  const browse = page.getByRole("button", {
    name: "Browse Workshop",
    exact: true,
  });
  await select(page, browse);
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-mod-request",
    "browse",
  );
  await input(page, "back");
  await select(
    page,
    page.getByRole("button", { name: "Play online", exact: true }),
  );
  await input(page, "confirm");
  await expect(
    page.getByRole("dialog", { name: "Play online", exact: true }),
  ).toBeVisible();
  const code = page.getByRole("textbox", {
    name: "Invite code",
    exact: true,
  });
  await select(page, code);
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-text-input",
    /Invite code/,
  );
  const invite = "a1b2z3";
  await submitText(page, invite, code);
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `controller-invite-${testInfo.project.name}.png`,
      ),
      animations: "disabled",
    });
  await select(page, page.getByRole("button", { name: "Join", exact: true }));
  await input(page, "confirm");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-joined-invite",
    invite,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Connecting to Friend…" }),
  ).toBeVisible();
});

async function confirmFocused(page: Page, control: Locator) {
  await expect(control).toBeFocused();
  await input(page, "confirm");
}

async function confirmProject(page: Page, name: string) {
  await confirmFocused(
    page,
    page.getByRole("button", { name: "Choose sites for " + name, exact: true }),
  );
  await confirmFocused(page, page.locator('[data-project-site="owned"]'));
  await confirmFocused(
    page,
    page
      .locator(".projectCandidateActions")
      .getByRole("button", { name: "Cash" }),
  );
}

async function resumeTutorial(page: Page, completed: number[]) {
  await page.addInitScript(
    ({ key, value }) => localStorage.setItem(key, value),
    tutorialJournal(completed),
  );
  await page.goto("/");
  await select(
    page,
    page.getByRole("button", { name: /^(Resume )?tutorial$/i }),
  );
  await input(page, "confirm");
}

test("controller moves from the tutorial rate slider to the growth challenge clock", async ({
  page,
}) => {
  await resumeTutorial(page, [0, 1, 2, 4]);
  await confirmFocused(
    page,
    page.getByRole("button", { name: "Programs", exact: true }),
  );
  const rate = page.locator("#rateSlider").getByRole("slider");
  await expect(rate).toBeFocused();
  // Lower the starting rate from 7 to 6 cents, one tenth of a cent at a time.
  for (let i = 0; i < 10; i++) await input(page, "left");
  const hud = page.locator(".tutorialHud");
  await expect(hud).toContainText("Find customer growth");
  await confirmFocused(
    page,
    hud.getByRole("button", { name: "Next", exact: true }),
  );
  await expect(hud).toContainText("Grow customers");
  await expect(
    page.getByRole("button", { name: "fast speed", exact: true }),
  ).toBeFocused();
});

test("controller builds the tutorial battery and reorders Coal", async ({
  page,
}) => {
  await resumeTutorial(page, [0, 1]);
  const hud = page.locator(".tutorialHud");
  const capacity = page.getByRole("slider", { name: "Storage capacity" });
  await expect(capacity).toBeFocused();
  await expect(capacity).toHaveAttribute("aria-valuetext", "100MWh");
  await input(page, "right");
  await confirmProject(page, "Battery");
  await confirmFocused(
    page,
    page.getByRole("button", { name: "Fleet", exact: true }),
  );
  await confirmFocused(
    page,
    hud.getByRole("button", { name: "Next", exact: true }),
  );
  await confirmFocused(page, page.getByLabel("Reorder Coal"));
  await input(page, "up");
  await input(page, "confirm");
  await expect(hud).toContainText("Watch storage charge");
  await confirmFocused(
    page,
    page.getByRole("button", { name: "slow speed", exact: true }),
  );
  await confirmFocused(
    page,
    hud.getByRole("button", { name: "Start final challenge" }),
  );
  await expect(hud).toContainText("Cover peak demand");
  await expect(
    page.getByRole("button", { name: "Choose sites for Battery" }),
  ).toBeFocused();
});

test("controller advances the first tutorial through inspection, chart and clock @controller-touch @controller-minimum", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.removeItem("plays"));
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  await select(
    page,
    page.getByRole("button", { name: "Tutorial", exact: true }),
  );
  await input(page, "confirm");
  const hud = page.locator(".tutorialHud");
  await expect(hud).toBeVisible();
  const prompt = hud.locator(".tutorialPrompt");
  await expect(
    prompt.getByRole("img", { name: "A", exact: true }),
  ).toBeVisible();
  const coal = page.locator('[data-map-facility="Coal"][data-owned="true"]');
  await expect(coal).toBeFocused();
  const aimAndBack = async () => {
    const map = page.locator(".territoryMapViewport");
    await input(page, "panRight");
    await expect(map).toBeFocused();
    await input(page, "back");
    await expect(map.locator('[data-controller-hovered="true"]')).toHaveCount(
      0,
    );
  };
  await aimAndBack();
  await expect(coal).toBeFocused();
  await input(page, "confirm");
  const inspector = page.getByRole("dialog", { name: "Coal", exact: true });
  await expect(inspector).toBeVisible();
  await expect(hud.locator(".tutorialHudAction")).toHaveText(
    "Read the plant’s output",
  );
  await expect(
    hud.getByRole("button", { name: "Next", exact: true }),
  ).toBeFocused();
  await aimAndBack();
  await expect(
    hud.getByRole("button", { name: "Next", exact: true }),
  ).toBeFocused();
  await input(page, "confirm");
  await expect(hud.locator(".tutorialHudAction")).toHaveText("Open Fleet");
  await expect(inspector).toBeHidden();
  for (const name of ["A", "LB", "RB"])
    await expect(prompt.getByRole("img", { name, exact: true })).toBeVisible();
  await expect(prompt).toContainText("Fleet shows plant output");
  await expect(
    page.getByRole("button", { name: "Fleet", exact: true }),
  ).toBeFocused();
  await input(page, "speedUp"); // The solo default right bumper sends Faster.
  const chartObjective = "Find the supply and demand chart";
  await expect(hud.locator(".tutorialHudAction")).toHaveText(chartObjective);
  for (const name of ["Right stick click", "A", "B"])
    await expect(prompt.getByRole("img", { name, exact: true })).toBeVisible();
  await expect(
    hud.getByRole("button", { name: "Next", exact: true }),
  ).toBeFocused();
  await input(page, "nextChart");
  const chart = page.locator('#chartSupplyDemand [role="img"][tabindex="0"]');
  await expect(chart).toBeFocused();
  await input(page, "confirm");
  await input(page, "right");
  await expect(page.locator(".chartTooltip:visible").first()).toBeVisible();
  await input(page, "back");
  await expect(page.locator(".chartTooltip:visible")).toHaveCount(0);
  const next = hud.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeFocused();
  await input(page, "confirm");
  await expect(hud).toContainText("Pan the map");
  await expect(
    prompt.getByRole("img", { name: "Right stick", exact: true }),
  ).toBeVisible();
  await expect(prompt).toContainText("to pan the map.");
  for (const name of ["B", "D-pad up"])
    await expect(prompt.getByRole("img", { name, exact: true })).toBeVisible();
  await expect(
    hud.getByRole("button", { name: "Next", exact: true }),
  ).toBeFocused();
  const returnToNext = async () => {
    await aimAndBack();
    await input(page, "up");
    await expect(
      hud.getByRole("button", { name: "Next", exact: true }),
    ).toBeFocused();
  };
  await returnToNext();
  await input(page, "confirm");
  await expect(hud).toContainText("Zoom the map");
  await expect(hud).toContainText("nothing to zoom");
  await returnToNext();
  await input(page, "confirm");
  await expect(hud).toContainText("Explore Map layers");
  await test.step("Map layers explains how to leave map aiming", async () => {
    await expect(prompt).toContainText("If the D-pad moves the map, press");
    await expect(prompt).toContainText("to return to the map tools.");
    await expect(
      prompt.getByRole("img", { name: "B", exact: true }),
    ).toHaveCount(2);
    await test
      .info()
      .attach("repair-proof:Map layers explains how to leave map aiming", {
        body: "passed",
        contentType: "text/plain",
      });
  });
  const viewport = page.locator(".territoryMapViewport");
  await input(page, "panRight");
  await expect(viewport).toBeFocused();
  await expect(
    viewport.locator('[data-controller-hovered="true"]'),
  ).toHaveCount(1);
  await input(page, "right");
  await expect(viewport).toBeFocused();
  await input(page, "back");
  await expect(
    page.getByRole("button", { name: "Map layers", exact: true }),
  ).toBeFocused();
  await input(page, "confirm");
  const panel = page.getByRole("dialog", { name: "Map layers" });
  const status = panel.getByRole("checkbox", { name: "Facility status" });
  await expect(status).toBeFocused();
  const checked = await status.isChecked();
  await input(page, "confirm");
  await expect(status).toBeChecked({ checked: !checked });
  await input(page, "back");
  await expect(panel).toBeHidden();
  await input(page, "up");
  await expect(next).toBeFocused();
  // Re-enter aim so reaching Next requires escaping the viewport, too.
  await input(page, "panLeft");
  await expect(viewport).toBeFocused();
  await select(page, hud.getByRole("button", { name: "Next", exact: true }));
  await input(page, "confirm");
  await expect(hud).toContainText("Start the clock");
  await expect(
    page.getByRole("button", { name: "slow speed", exact: true }),
  ).toBeFocused();
  await input(page, "confirm");
  await expect(hud).toContainText("Watch the grid until noon");
  // Tutorial-hidden actions must stay unavailable through controller shortcuts too.
  await input(page, "build");
  await expect(
    page.locator(".tileWorkspaceBuilding:visible, .desktopBuildRail:visible"),
  ).toHaveCount(0);
  await expect(
    prompt.getByRole("img", { name: "Y", exact: true }),
  ).toBeVisible();
  await input(page, "speedUp");
  await input(page, "speedUp");
  await expect(next).toBeFocused({ timeout: 30000 });
  await input(page, "confirm");
  for (const name of ["Pause Solar", "Resume Solar"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeFocused();
    await input(page, "confirm");
  }
  await expect(hud).toContainText("Read the year progress bar");
  await expect(next).toBeFocused();
  await input(page, "confirm");
  await expect(page.getByRole("button", { name: "fast speed" })).toBeFocused();
  await input(page, "confirm");
  const advance = page.getByRole("button", {
    name: "Next chapter",
    exact: true,
  });
  await expect(advance).toBeFocused({ timeout: 45000 });
  await input(page, "confirm");
  await expect(hud).toContainText("Chapter 2: Generators");
  if (!test.info().project.use.hasTouch) {
    await confirmFocused(
      page,
      page.getByRole("button", { name: "Build", exact: true }),
    );
    await confirmProject(page, "Natural Gas Peaker");
    await confirmFocused(
      page,
      page.getByRole("button", { name: "slow speed", exact: true }),
    );
    await expect(hud).toContainText("Build a second type of generator");
    await input(page, "pause");
    await confirmProject(page, "Solar");
    await expect(advance).toBeVisible();
  }
});

/** Burlington stands at the origin of the regional board, whatever the run's seed. */
const HOME_CITY = "frontier:0:0" as TerritoryTileId;
const ringOf = ({ q, r }: { q: number; r: number }) =>
  Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
const nearestFirst = (a: TerritoryTileView, b: TerritoryTileView) =>
  ringOf(a.tile) - ringOf(b.tile) || a.tile.id.localeCompare(b.tile.id);
/** A vacant building site the company owns, two rings out where possible, clear of the city's label. */
async function ownedSite(page: Page) {
  const views = regionalMapViews((await readSavedGame(page))!)
    .filter(
      ({ owned, buildSite, operatingFacility }) =>
        owned && buildSite && !operatingFacility,
    )
    .sort(nearestFirst);
  return (views.find(({ tile }) => ringOf(tile) === 2) ?? views[0]).tile;
}
/** The dry land beside the company's grid, nearest Burlington, that a connection can reach. */
async function connectableSite(page: Page) {
  return regionalMapViews((await readSavedGame(page))!)
    .filter(
      ({ route, tile }) =>
        route?.tileIds.length === 1 && !WATER.has(tile.terrain),
    )
    .sort(nearestFirst)[0].tile;
}

const WATER = new Set(["lake", "river", "ocean"]);
const positionKey = ({ q, r }: { q: number; r: number }) => `${q},${r}`;

/** The shortest run of connectable land from the company's wiring to ground beside the seller. */
function approachToSeller(
  game: GameType,
  targetId: string,
): TerritoryTileView[] | undefined {
  const views = regionalMapViews(game);
  const byPosition = new Map(
    views.map((view) => [positionKey(view.tile), view]),
  );
  const neighbors = (view: TerritoryTileView) =>
    HEX_NEIGHBORS.flatMap(([dq, dr]) => {
      const next = byPosition.get(
        positionKey({ q: view.tile.q + dq, r: view.tile.r + dr }),
      );
      return next ? [next] : [];
    });
  const vacant = (view: TerritoryTileView) =>
    !view.owned &&
    !view.reserved &&
    !view.acquisitionId &&
    !view.tile.city &&
    regionalConnectionTerrain(view.tile) &&
    !!regionalTileCoordinates(view.tile.id);
  const queue = views
    .filter(({ route }) => route?.tileIds.length === 1)
    .map((view) => ({ view, path: [view] }));
  const seen = new Set(queue.map(({ view }) => view.tile.id));
  for (const { view, path } of queue) {
    if (neighbors(view).some(({ acquisitionId }) => acquisitionId === targetId))
      return path;
    for (const next of neighbors(view)) {
      if (seen.has(next.tile.id) || !vacant(next)) continue;
      seen.add(next.tile.id);
      queue.push({ view: next, path: [...path, next] });
    }
  }
  return undefined;
}

test("controller reviews, cancels and confirms a utility acquisition", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?scenario=116");
  const start = page.getByRole("button", { name: "Start game", exact: true });
  await select(page, start);
  await input(page, "confirm");
  await expect(page.locator("#appbar:visible")).toBeVisible();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await input(page, "pause");
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  // Vergennes is the nearest town to sell: one connection brings Burlington's wiring to its
  // border. Pay for that in the save, then let the real clock finish the tower before the sale.
  const opening = (await readSavedGame(page))!;
  const approach = approachToSeller(opening, "vergennes-electric");
  expect(
    approach,
    "connectable land from Burlington to Vergennes Electric's border",
  ).toBeDefined();
  const seller = regionalMapViews(opening).find(
    ({ acquisitionId, tile }) =>
      acquisitionId === "vergennes-electric" && tile.city,
  )!.tile;
  await editSavedGame(page, ({ game }) => {
    for (const tick of game.timeline) tick.cash = 1e9;
    loadSimData(game.location);
    for (const { tile } of approach!) {
      const quote = regionalConnectionQuote(game, tile.id);
      expect(quote, `a connection quote for ${tile.id}`).toBeDefined();
      expect(
        purchaseRegionalConnection(game, {
          tileId: tile.id,
          quoteKey: quote!.quoteKey,
        }),
        `the connection at ${tile.id} is paid`,
      ).toBe(true);
    }
  });
  await page.goto("/");
  await select(
    page,
    page.getByRole("button", { name: "Continue", exact: true }),
  );
  await input(page, "confirm");
  await page.getByRole("button", { name: "fast speed", exact: true }).click();
  await expect
    .poll(
      async () =>
        regionalMapViews((await readSavedGame(page))!).some(
          ({ connection }) => connection,
        ),
      { timeout: 45_000 },
    )
    .toBe(false);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "pause", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await selectMapTile(page, seller.id);
  await input(page, "confirm");
  const dialog = page.getByRole("dialog", {
    name: "Acquire Vergennes Electric?",
    exact: true,
  });
  const line = page.locator(".tileWorkspaceSurface");
  const acquire = line.getByRole("button", {
    name: /^Acquire \(/,
  });
  await select(page, acquire);
  await input(page, "confirm");
  await expect(dialog).toHaveAccessibleName("Acquire Vergennes Electric?");
  await input(page, "back");
  await expect(dialog).toHaveCount(0);
  await expect(acquire).toBeFocused();
  await input(page, "confirm");
  await select(
    page,
    dialog.getByRole("button", { name: "Take loan", exact: true }),
  );
  await input(page, "confirm");
  await expect(dialog).toHaveCount(0);
  // The accessible dialog disappears before MUI's exit surface relinquishes Escape.
  await expect(page.locator(".MuiDialog-root:visible")).toHaveCount(0);
  await expect(line.getByRole("button", { name: /^Acquire \(/ })).toHaveCount(
    0,
  );
  await expect(
    line.getByRole("heading", { name: "Vergennes", exact: true }),
  ).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  await input(page, "back");
  await expect(line).toHaveCount(0);
  await expect(
    page.locator('[data-map-target][aria-pressed="true"]'),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Map layers", exact: true }),
  ).toBeFocused();
  const saved = await readSavedGame(page);
  expect(
    saved?.utilityExpansion?.acquisitions.some(
      (receipt) => receipt.targetId === "vergennes-electric",
    ),
  ).toBe(true);
});

test("first controller Confirm opens the keyboard-focused left bar @docked-controller", async ({
  page,
}) => {
  await page.goto("/?scenario=111");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const paused = page.locator('.speedToggles button[value="PAUSED"]');
  await paused.click();
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  const rail = page.locator("#buildNav");
  await expect(rail).toBeEnabled();
  await rail.focus();
  await expect(rail).toBeFocused();
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Gameplay",
  );
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-controller-input",
    "true",
  );
  const activations = await page.evaluateHandle(() => {
    const count = { build: 0 };
    document.addEventListener(
      "click",
      (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("#buildNav")
        )
          count.build++;
      },
      true,
    );
    return count;
  });
  await input(page, "confirm");
  expect(await activations.evaluate((count) => count.build)).toBe(1);
  await expect(
    page.getByRole("region", { name: "Build", exact: true }),
  ).toBeVisible();
});

test("controller cycles six tools around the persistent map", async ({
  page,
}) => {
  await cycleTools(page, true);
});

test.describe(() => {
  test.use({ initialInterfaceScale: "1.5" });

  test("controller Build replaces Fleet in a compact workspace", async ({
    page,
  }) => {
    await page.goto("/?scenario=116");
    await select(
      page,
      page.getByRole("button", { name: "Start game", exact: true }),
    );
    await input(page, "confirm");
    await expect(
      page.getByRole("region", { name: "Regional map workspace", exact: true }),
    ).toBeVisible();
    await input(page, "nextPane");
    await expect(page.locator("#facilitiesPane")).toBeVisible();
    await input(page, "build");
    await expect(
      page.getByRole("region", { name: "Build", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".gameWorkspace")).not.toHaveAttribute(
      "data-map-windows",
      "true",
    );
    await expect(page.locator("#facilitiesPane")).toBeHidden();
  });

  test("controller cycles one tool at a time in a compact workspace", async ({
    page,
  }) => {
    await cycleTools(page, false);
  });
});

async function cycleTools(page: Page, floating: boolean) {
  if (floating) await holdTopBarForecast(page);
  await page.goto("/?scenario=116");
  if (!floating)
    await expect(page.locator("html")).toHaveAttribute(
      "data-interface-scale",
      "1.5",
    );
  await select(
    page,
    page.getByRole("button", { name: "Start game", exact: true }),
  );
  await input(page, "confirm");
  const map = page.getByRole("region", {
    name: "Regional map workspace",
    exact: true,
  });
  await expect(map).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Map", exact: true }),
  ).toHaveCount(0);
  const viewport = map.locator(".territoryMapViewport");
  const original = await viewport.elementHandle();
  await input(page, "nextPane");
  const firstPanel = page.getByRole("region", { name: "Fleet", exact: true });
  const title = firstPanel.getByRole("heading", { name: "Fleet", exact: true });
  await expect(title).toBeFocused();
  if (floating) {
    const bounds = () =>
      firstPanel.evaluate((panel) => panel.getAttribute("style"));
    const notice = page
      .locator("#appbar .missionRiskText")
      .filter({ hasText: /Upcoming:|Next:/ });
    await expect(notice).toHaveCount(0);
    const originalBounds = await bounds();
    await releaseTopBarForecast(page);
    await expect(notice).toBeVisible();
    await input(page, "down");
    await expect(title).not.toBeFocused();
    await expect(firstPanel.locator(":focus")).toHaveCount(1);
    const step = "Fleet bounds stay fixed when the notice arrives";
    await test.step(step, async () => {
      expect(await bounds()).toBe(originalBounds);
      await test.info().attach(`repair-proof:${step}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
  }
  const fleetRows = firstPanel.locator(".facilityRow");
  await fleetRows.first().locator(".facilityDisclosure").click();
  await fleetRows.nth(2).locator(".facilityDragHandle").focus();
  await input(page, "confirm");
  await expect(
    fleetRows.first().locator(".facilityDisclosure"),
  ).toHaveAttribute("aria-expanded", "false");
  await input(page, "down");
  await expect
    .poll(
      () =>
        fleetRows.evaluateAll((rows) => {
          const lifted = rows[2].getBoundingClientRect();
          const previous = rows[3].getBoundingClientRect();
          return Math.abs(lifted.top - previous.bottom);
        }),
      "lifted plant follows the gap after collapsing details",
    )
    .toBeLessThan(2);
  await input(page, "back");
  await expect(firstPanel.locator(".dragging")).toHaveCount(0);
  const { rows, firstId } = await reorderFirstFleetRow(page);
  await input(page, "previousPane");
  await expect(page.locator(".gameToolPanel:visible")).toHaveCount(0);
  for (const name of [
    "Fleet",
    "Agreements",
    "Programs",
    "Insights",
    "Events",
    "Scenario",
  ]) {
    await input(page, "nextPane");
    const panel = page.getByRole("region", { name, exact: true });
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-map-window-front", "true");
    await expect(panel.locator(":focus")).toHaveCount(1);
    if (floating) {
      await expect(page.locator(".gameToolPanel:visible")).toHaveCount(1);
      await expect(panel).toHaveAttribute("data-resizable", "true");
    } else {
      await expect(page.locator(".gameToolPanel:visible")).toHaveCount(1);
      await expect(panel).not.toHaveAttribute("data-resizable", "true");
    }
    await expect(map).toBeVisible();
    expect(
      await original!.evaluate(
        (element) =>
          element === document.querySelector(".territoryMapViewport"),
      ),
    ).toBe(true);
  }
  await input(page, "nextPane");
  await expect(page.locator(".gameToolPanel")).toHaveCount(0);
  await expect(map).toBeVisible();
  await selectMapTile(page, HOME_CITY);
  await input(page, "confirm");
  await expect(page.locator(".tileWorkspaceSurface")).toBeVisible();
  await input(page, "back");
  await expect(page.locator(".tileWorkspaceSurface")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Map layers", exact: true }),
  ).toBeFocused();
  // The right stick aims the map's hover at the centered tile, and the view follows it.
  const stage = map.locator(".territoryMapStage");
  const transform = await stage.evaluate((element) => element.style.transform);
  await input(page, "panRight");
  await expect(
    page.locator('[data-map-target][data-controller-hovered="true"]'),
  ).toHaveCount(1);
  await expect
    .poll(async () => stage.evaluate((element) => element.style.transform))
    .not.toBe(transform);
  await input(page, "confirm");
  await expect(page.locator(".tileWorkspaceSurface")).toBeVisible();
  await input(page, "back");
  await expect(page.locator(".tileWorkspaceSurface")).toHaveCount(0);
  await reopenReorderedFleetChart(page, rows, firstId);
  const fleet = page.getByRole("region", { name: "Fleet", exact: true });
  await expect(fleet).toBeVisible();
  await expect(fleet.locator('#chartSupplyDemand [role="img"]')).toBeFocused();
}

async function startControllerMapAtToolbar(page: Page) {
  await page.goto("/?scenario=116");
  await select(
    page,
    page.getByRole("button", { name: "Start game", exact: true }),
  );
  await input(page, "confirm");
  await expect(page.locator("#appbar:visible")).toBeVisible();
  const pause = page.getByRole("button", { name: "pause", exact: true });
  if ((await pause.getAttribute("aria-pressed")) !== "true")
    await input(page, "pause");
  await input(page, "previousPane");
  await expect(
    page.getByRole("region", { name: "Scenario", exact: true }),
  ).toBeVisible();
  await input(page, "nextPane");
  const layers = page.getByRole("button", {
    name: "Map layers",
    exact: true,
  });
  await expect(layers).toBeFocused();
  return layers;
}

test("controller toggles the map layers and returns from map geography to navigation", async ({
  page,
}) => {
  const layers = await startControllerMapAtToolbar(page);
  await selectMapTile(page, HOME_CITY);
  await input(page, "back");
  await expect(layers).toBeFocused();
  await input(page, "confirm");
  const panel = page.getByRole("dialog", { name: "Map layers" });
  await expect(page.locator(".territoryMapLayerToggle")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(
    panel.getByRole("checkbox", { name: "Facility status" }),
  ).toBeFocused();
  await input(page, "back");
  await expect(panel).toBeHidden();
  await expect(layers).toHaveAttribute("aria-expanded", "false");
  await expect(layers).toBeFocused();
  const site = (await connectableSite(page)).id;
  const tile = await selectMapTile(page, site);
  await input(page, "back");
  await expect(layers).toHaveAttribute("aria-expanded", "false");
  await expect(tile).toHaveAttribute("aria-pressed", "false");
  await expect(layers).toBeFocused();
  await select(
    page,
    page.getByRole("button", { name: "Programs", exact: true }),
  );
  await input(page, "confirm");
  await expect(
    page.getByRole("region", { name: "Programs", exact: true }),
  ).toBeVisible();
});

test("controller buys one map tile, saves its receipt and returns to navigation", async ({
  page,
}) => {
  const layers = await startControllerMapAtToolbar(page);
  const site = (await connectableSite(page)).id;
  const tile = await selectMapTile(page, site);
  const before = await readSavedGame(page);
  expect(before?.regionalConnections ?? []).toHaveLength(0);
  await expect(tile).not.toHaveAttribute("data-purchasable");
  await input(page, "confirm");
  const surface = page.locator(".tileWorkspaceSurface");
  await expect(surface).toBeVisible();
  const connect = surface.getByRole("button", { name: /^Connect \(/ });
  await select(page, connect);
  await input(page, "confirm");
  await expect(tile).toHaveAttribute("data-owned", "true");
  expect((await readSavedGame(page))?.regionalConnections).toEqual([
    expect.objectContaining({ tileId: site }),
  ]);
  await input(page, "back");
  await expect(surface).toHaveCount(0);
  await expect(tile).toHaveAttribute("aria-pressed", "false");
  await expect(layers).toBeFocused();
  await select(
    page,
    page.getByRole("button", { name: "Programs", exact: true }),
  );
  await input(page, "confirm");
  await expect(
    page.getByRole("region", { name: "Programs", exact: true }),
  ).toBeVisible();
});

test(
  "TV couch settings keep gameplay and controls readable with explicit device setup",
  { tag: "@tv-layout" },
  async ({ page }, info) => {
    await tvJourney(page, info, false);
  },
);
test(
  "TV maximum interface scale and screen-edge padding keep focused controls clear",
  { tag: "@tv-layout" },
  async ({ page }, info) => {
    await tvJourney(page, info, true);
  },
);

test("controller help accepts pointer and physical keyboard activation without a layout preference @controller-palette", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-mock-input-context",
    "Menu",
  );
  const help = page.getByRole("button", { name: "All controls", exact: true });
  const dialog = page.getByRole("dialog", {
    name: "Controller controls",
    exact: true,
  });
  await input(page, "down");
  await help.click();
  await expect(dialog).toBeVisible();
  await expectControllerGlyphScale(
    dialog.getByRole("img", { name: "A", exact: true }),
  );
  await dialog
    .getByRole("button", { name: "Close controls", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await input(page, "down");
  await help.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
});

async function setupTv(page: Page, maximum: boolean, theme: "light" | "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await waitForDesktopInput(page);
  await select(
    page,
    page.getByRole("button", { name: "Settings", exact: true }),
  );
  await input(page, "confirm");
  await page
    .getByRole("combobox", { name: "Interface scale", exact: true })
    .selectOption(maximum ? "2" : "1.5");
  if (maximum) {
    await select(
      page,
      page.getByRole("button", { name: "Advanced display", exact: true }),
    );
    await input(page, "confirm");
    await select(page, page.getByRole("button", { name: "4%", exact: true }));
    await input(page, "confirm");
  }
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `couch-settings-${theme}-${maximum ? "maximum" : "standard"}.png`,
      ),
      animations: "disabled",
    });
  await input(page, "back");
}

function skipNonTv(info: TestInfo) {
  test.skip(
    !info.project.name.startsWith("tv-"),
    "TV projects cover couch-scale layouts",
  );
}

async function captureTvPage(page: Page, info: TestInfo, name: string) {
  if (process.env.REVIEW_SCREENSHOT_DIR)
    await page.screenshot({
      path: path.join(
        process.env.REVIEW_SCREENSHOT_DIR,
        `${info.project.name}-max-${name}.png`,
      ),
      animations: "disabled",
    });
}

async function expectControllerGlyphScale(glyph: Locator) {
  const sizes = await glyph.evaluate((element) => {
    // Both sources describe the same binding: fallback SVGs must retain the
    // readable size of native Steam images as TV and text scaling change.
    const native = document.createElement("img");
    native.className = "controllerGlyph";
    native.alt = "";
    element.after(native);
    try {
      const actual = element.getBoundingClientRect();
      const expected = native.getBoundingClientRect();
      return {
        actual: { width: actual.width, height: actual.height },
        expected: { width: expected.width, height: expected.height },
      };
    } finally {
      native.remove();
    }
  });
  expect(sizes.actual).toEqual(sizes.expected);
  expect(sizes.actual.height).toBeGreaterThan(24);
}

test("TV saved display preferences style direct scenario links before play", async ({
  page,
}, info) => {
  skipNonTv(info);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const savedPrefs = () => {
      localStorage.setItem("interfaceScale", "2");
      localStorage.setItem("screenEdgePadding", "4");
    };
    // The shared bridge fixture clears preferences. Preserve these explicit display
    // preferences independently of init-script execution order, as the cloud-invitation
    // fixture does.
    const clear = Storage.prototype.clear;
    Storage.prototype.clear = function () {
      clear.call(this);
      if (this === localStorage) savedPrefs();
    };
    savedPrefs();
  });
  await page.goto("/?scenario=116");
  const start = page.getByRole("button", { name: "Start game", exact: true });
  await expect(start).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-interface-scale",
    "2",
  );
  const edge = await page.locator(".appFrame").evaluate((element) => ({
    actual: parseFloat(getComputedStyle(element).paddingTop),
    expected: Math.ceil(Math.min(innerWidth, innerHeight) * 0.04),
  }));
  expect(
    edge.actual,
    "TV geometry must be loaded on the first direct-link screen",
  ).toBeCloseTo(edge.expected, 1);
  // A rendered direct-link control can appear while startup still owns focus.
  await expect(page.locator("#appStartup")).toHaveCount(0);
  await start.focus();
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".gameStage")).toHaveAttribute(
    "data-layout",
    "map",
  );
  await expect(page.locator("#appbar:visible")).toBeVisible();
  await exposeValleyShortage(page);
  const warning = page.locator(".gridHealth.statusWarning");
  await expect(warning).toBeVisible();
  await expect(warning.locator(".gridStatusFuture")).toContainText("Short in");
  expect(
    await foregroundContrast(warning.locator(".gridStatusButton")),
    "actionable supply warning text keeps contrast on its amber surface",
  ).toBeGreaterThanOrEqual(4.5);
  const rail = page.getByRole("complementary", {
    name: "Build facilities",
    exact: true,
  });
  const buildEntry = (await rail.isVisible())
    ? rail.getByRole("button", { name: /^Generators:/ })
    : page.getByRole("button", { name: "Build", exact: true });
  await expect(buildEntry).toBeInViewport({ ratio: 1 });
  const site = await ownedSite(page);
  const tile = await selectMapTile(page, site.id);
  await expect(tile).toHaveAttribute("data-owned", "true");
  await input(page, "confirm");
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  const builder = page.getByRole("dialog", {
    name: TERRAIN_LABELS[site.terrain],
    exact: true,
  });
  await expect(builder).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Interties", exact: true }),
  ).toHaveCount(0);
  await expect(
    builder.getByRole("combobox", { name: /^Build (destination|tile)$/ }),
  ).toHaveCount(0);
  const technologyPreview = rail.getByRole("region", {
    name: "Wind technology preview",
    exact: true,
  });
  let metrics: Locator;
  if (await rail.isVisible()) {
    await expect(rail).toBeFocused();
    await rail
      .getByRole("button", { name: "Choose sites for Wind", exact: true })
      .hover();
    await expect(technologyPreview).toBeVisible();
    metrics = technologyPreview.getByRole("cell");
  } else {
    await builder
      .getByRole("button", { name: "Build here", exact: true })
      .click();
    metrics = page
      .getByRole("region", { name: "Build", exact: true })
      .getByRole("list", { name: "Generator options" })
      .locator(".buildOptionMetric");
  }
  await expect(metrics.first()).toBeVisible();
  const overflows = await metrics.evaluateAll((elements) =>
    elements.map((element) => element.scrollWidth - element.clientWidth),
  );
  expect(overflows.length).toBeGreaterThan(0);
  for (const overflow of overflows) {
    expect(
      overflow,
      "generator values stay within their own metric column",
    ).toBeLessThanOrEqual(1);
  }
  if (await technologyPreview.isVisible()) {
    await input(page, "back");
    await expect(technologyPreview).toHaveCount(0);
    await expect(builder).toBeVisible();
  }
  await input(page, "back");
  if ((await builder.count()) > 0) await input(page, "back");
  await expect(builder).toHaveCount(0);
  await page.getByRole("button", { name: "Events", exact: true }).click();
  const historyWidth = await page
    .locator(".operationsPane .eventHistory")
    .first()
    .evaluate((element) => ({
      history: element.getBoundingClientRect().width,
      pane: element.closest(".eventLog")!.getBoundingClientRect().width,
    }));
  expect(
    historyWidth.history,
    "history uses the TV reading column",
  ).toBeGreaterThan(historyWidth.pane * 0.9);
  await page.getByRole("button", { name: "Insights", exact: true }).click();
  await page.locator(".insightsTrackHeader .manual-link").first().click();
  const help = page.getByRole("dialog", { name: "Manual help", exact: true });
  await expect(
    help.getByRole("button", { name: "close", exact: true }),
  ).toBeVisible();
  // Opening animations can be replaced while the popover finds its final position.
  await expect
    .poll(() =>
      help.evaluate((element) =>
        element
          .getAnimations()
          .some(
            (animation) =>
              animation.pending || animation.playState === "running",
          ),
      ),
    )
    .toBe(false);
  const helpBounds = await help.boundingBox();
  const articleWidth = await help.evaluate(() =>
    Math.min(
      40 * parseFloat(getComputedStyle(document.documentElement).fontSize),
      innerWidth,
    ),
  );
  expect(
    helpBounds!.width,
    "help uses the chosen scale's article width within the screen inset",
  ).toBeGreaterThan(
    Math.min(articleWidth, page.viewportSize()!.width - 2 * edge.actual) * 0.9,
  );
  expect(helpBounds!.width).toBeLessThanOrEqual(articleWidth + 1);
  expect(
    helpBounds!.y,
    "help stays inside the screen inset",
  ).toBeGreaterThanOrEqual(edge.actual);
  const footer = page.locator(".controllerHints:visible");
  const bottomLimit = (await footer.count())
    ? (await footer.boundingBox())!.y
    : page.viewportSize()!.height - edge.actual;
  expect(
    helpBounds!.y + helpBounds!.height,
    "help clears the visible controller footer or screen inset",
  ).toBeLessThanOrEqual(bottomLimit + 1);
  await help.getByRole("button", { name: "close", exact: true }).click();
});

test("TV maximum tutorial keeps instruction and explanation on separate readable lines", async ({
  page,
}, info) => {
  skipNonTv(info);
  await setupTv(
    page,
    true,
    info.project.use.colorScheme === "dark" ? "dark" : "light",
  );
  // The home Tutorial button starts the single campaign; the game chooser no longer lists lessons.
  await page.getByRole("button", { name: /Tutorial/ }).press("Enter");
  const hud = page.locator(".tutorialHud");
  await expect(hud).toBeVisible();
  await input(page, "down");
  const geometry = await hud.evaluate((element) => {
    const action = element.querySelector(".tutorialHudAction")!;
    const prompt = element.querySelector(".tutorialPrompt")!;
    const textBounds = (node: Element) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    };
    const title = textBounds(action),
      body = textBounds(prompt);
    const style = getComputedStyle(prompt);
    return {
      gap: title.top - body.bottom,
      lineRatio: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
    };
  });
  expect(
    geometry.gap,
    "instruction and explanation glyphs must not overlap",
  ).toBeGreaterThanOrEqual(0);
  expect(
    geometry.lineRatio,
    "wrapped explanation needs readable leading",
  ).toBeGreaterThanOrEqual(1.2);
  await input(page);
  await captureTvPage(page, info, "tutorial");
});

test("TV maximum custom setup gives location and select values enough room", async ({
  page,
}, info) => {
  skipNonTv(info);
  await setupTv(
    page,
    true,
    info.project.use.colorScheme === "dark" ? "dark" : "light",
  );
  await page.getByRole("button", { name: "Play", exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "View Custom Game details", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Custom setup", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#location")).not.toHaveValue("");
  await input(page, "down");
  const geometry = await page.locator(".locationPicker").evaluate((element) => {
    const search = element.querySelector<HTMLInputElement>("input")!;
    const label = element.querySelector("label")!;
    const map = element.querySelector(".worldMap")!;
    const controls = element.querySelector(".worldMapControls")!;
    const count = element.querySelector(".locationPickerCount")!;
    const style = getComputedStyle(search);
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = style.font;
    const textWidth = context.measureText(search.value).width;
    const mapBounds = map.getBoundingClientRect(),
      controlsBounds = controls.getBoundingClientRect();
    const countStyle = getComputedStyle(count);
    return {
      inputRoom:
        search.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        textWidth,
      labelGap:
        search.getBoundingClientRect().top +
        parseFloat(style.paddingTop) -
        label.getBoundingClientRect().bottom,
      controlShare:
        (controlsBounds.width * controlsBounds.height) /
        (mapBounds.width * mapBounds.height),
      countLines:
        count.getBoundingClientRect().height /
        parseFloat(countStyle.lineHeight),
      widthShare:
        element.getBoundingClientRect().width /
        element.closest(".coopFieldset")!.getBoundingClientRect().width,
    };
  });
  expect(
    geometry.inputRoom,
    "selected city must fit without truncation",
  ).toBeGreaterThanOrEqual(0);
  expect(
    geometry.labelGap,
    "floating city label must clear input text",
  ).toBeGreaterThanOrEqual(0);
  expect(
    geometry.controlShare,
    "zoom controls must leave the map readable",
  ).toBeLessThan(0.25);
  expect(
    geometry.countLines,
    "location count must remain a compact line",
  ).toBeLessThanOrEqual(1.1);
  expect(
    geometry.widthShare,
    "custom setup must use the shared reading column at the chosen scale",
  ).toBeGreaterThan(0.8);
  await input(page);
  await captureTvPage(page, info, "custom");
  for (const name of ["Starting year", "Duration"]) {
    const selectControl = page.getByRole("combobox", { name, exact: true });
    // Only scroll the screen's reading pane; native scrollIntoView also moves the fixed shell.
    await selectControl.evaluate((element) => {
      const pane = element.closest<HTMLElement>(".scrollable")!;
      const view = pane.getBoundingClientRect(),
        control = element.getBoundingClientRect();
      const gap = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      if (control.bottom > view.bottom)
        pane.scrollTop += control.bottom - view.bottom + gap;
      else if (control.top < view.top)
        pane.scrollTop += control.top - view.top - gap;
    });
    const clearance = await selectControl.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const icon = element.parentElement!.querySelector(".MuiSelect-icon")!;
      return (
        icon.getBoundingClientRect().left - range.getBoundingClientRect().right
      );
    });
    expect(
      clearance,
      `${name}: selected text must clear the dropdown arrow`,
    ).toBeGreaterThan(0);
  }
  await captureTvPage(page, info, "custom-fields");
});

async function tvJourney(page: Page, testInfo: TestInfo, maximum: boolean) {
  // One real controller journey makes roughly 800 browser calls. A hosted runner needs 85 to
  // 95 seconds for them, so the shared 90 second budget timed out about half the time on a
  // runner that was only slightly slow. Keep every step's own deadline and give the whole walk
  // room to finish.
  test.setTimeout(180_000);
  // Exercise the complete D-pad route once at each scale. At the other TV
  // sizes and palettes, put focus on the same controls before exercising them.
  const fullJourney =
    testInfo.project.name === (maximum ? "tv-1080-light" : "tv-2160-dark");
  const theme = testInfo.project.use.colorScheme === "dark" ? "dark" : "light";
  const focusControl = async (control: Locator) => {
    if (fullJourney) {
      await select(page, control);
    } else {
      await expect(control).toBeVisible();
      await expect(control).toBeEnabled();
      await control.focus();
      await expect(control).toBeFocused();
    }
  };
  const step = fullJourney ? "Full TV controller route" : "TV layout and focus";
  await test.step(step, async () => {
    await setupTv(page, maximum, theme);
    await focusControl(page.getByRole("button", { name: "Play", exact: true }));
    await input(page, "confirm");
    await focusControl(
      page.getByRole("button", {
        name: "View Carbon Fee details",
        exact: true,
      }),
    );
    await input(page, "confirm");
    await focusControl(
      page.getByRole("button", { name: "Start game", exact: true }),
    );
    await input(page, "confirm");
    await expect(page.locator("#appbar:visible")).toBeVisible();
    await expect(page.locator(".gameStage")).toHaveAttribute(
      "data-layout",
      "map",
    );
    const capture = async (view: string) => {
      await expect(page.locator(".base_main")).toHaveCount(1);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      const focusBounds = async () =>
        page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          if (
            !active ||
            active === document.body ||
            active.matches("h1,h2,h3,h4,h5,h6")
          )
            return null;
          // MUI uses enlarged invisible inputs for slider/switch hit areas; measure the visible widget.
          const target =
            active.closest<HTMLElement>(".MuiSlider-root,.MuiSwitch-root") ??
            active;
          const rect = target.getBoundingClientRect();
          let left = 0,
            top = 0,
            right = innerWidth,
            bottom = innerHeight;
          for (
            let parent = target.parentElement;
            parent;
            parent = parent.parentElement
          ) {
            const style = getComputedStyle(parent);
            const bounds = parent.getBoundingClientRect();
            if (style.overflowX !== "visible") {
              left = Math.max(left, bounds.left);
              right = Math.min(right, bounds.right);
            }
            if (style.overflowY !== "visible") {
              top = Math.max(top, bounds.top);
              bottom = Math.min(bottom, bounds.bottom);
            }
          }
          return {
            label: active.getAttribute("aria-label") ?? active.textContent,
            left: rect.left - left,
            top: rect.top - top,
            right: right - rect.right,
            bottom: bottom - rect.bottom,
          };
        });
      await expect
        .poll(
          async () => {
            const bounds = await focusBounds();
            return bounds
              ? Math.min(bounds.left, bounds.top, bounds.right, bounds.bottom)
              : 0;
          },
          {
            message: `${view}: focused control settles inside its scroll viewport`,
          },
        )
        .toBeGreaterThanOrEqual(-1);
      const focusedBounds = await focusBounds();
      if (focusedBounds)
        for (const side of ["left", "top", "right", "bottom"] as const)
          expect(
            focusedBounds[side],
            `${view}: focused ${focusedBounds.label} clears ${side}`,
          ).toBeGreaterThanOrEqual(-1);
      if (process.env.REVIEW_SCREENSHOT_DIR) {
        await page.screenshot({
          path: path.join(
            process.env.REVIEW_SCREENSHOT_DIR,
            `${testInfo.project.name}-${maximum ? "max-" : ""}${view}.png`,
          ),
          animations: "disabled",
        });
      }
    };
    const fleet = page.getByRole("button", { name: "Fleet", exact: true });
    await fleet.focus();
    await expect(fleet).toBeFocused();
    const buildNav = page.getByRole("button", { name: "Build", exact: true });
    await input(page, "right");
    await expect(buildNav).toBeFocused();
    await input(page, "right");
    await expect(
      page.getByRole("button", { name: "Agreements", exact: true }),
    ).toBeFocused();
    await input(page, "left");
    await expect(buildNav).toBeFocused();
    await input(page, "left");
    await expect(fleet).toBeFocused();
    await input(page, "confirm");
    await expect(
      page.getByRole("region", { name: "Fleet", exact: true }),
    ).toBeVisible();
    await capture("fleet");
    const inspect = page.getByRole("button", {
      name: "Inspect Coal",
      exact: true,
    });
    await inspect.focus();
    await expect(inspect).toBeFocused();
    await input(page, "confirm");
    await expect(inspect).toHaveAttribute("aria-expanded", "true");
    await capture("fleet-expanded");
    await input(page, "build");
    const build = page.getByRole("region", { name: "Build", exact: true });
    await expect(page.locator(".gameMapStage")).toBeVisible();
    // Even at 200%, 1080p leaves 916 effective pixels after both 44px insets.
    // The heading holds focus only until the catalogue loads.
    await expect(
      build.getByRole("button", { name: /^Select site for / }).first(),
    ).toBeFocused();
    await expect(page.locator(".gameWorkspace")).toHaveAttribute(
      "data-map-windows",
      "true",
    );
    await expect(page.locator("#facilitiesPane")).toBeVisible();
    await expect(inspect).toHaveAttribute("aria-expanded", "true");
    await expect(build.locator("summary")).toHaveCount(0);
    const compareSolar = build.getByRole("button", {
      name: "Compare Solar",
      exact: true,
    });
    await focusControl(compareSolar);
    await input(page, "confirm");
    const comparison = build.getByRole("region", {
      name: "Generator comparison",
    });
    await expect(comparison).toContainText("Solar");
    await focusControl(
      comparison.getByRole("button", { name: "Clear", exact: true }),
    );
    await capture("comparison");
    const reviewSolar = build.getByRole("button", {
      name: "Select site for Solar",
      exact: true,
    });
    const menu = page.getByRole("button", { name: "menu", exact: true });
    if (fullJourney) {
      await focusControl(reviewSolar);
      await input(page, "nextPane");
      await expect(build).toHaveCount(0);
      await expect(page.locator(".gameMapStage")).toBeVisible();
      await input(page, "previousPane");
      await expect(page.locator(".gameToolPanel:visible")).toHaveCount(0);
      await input(page, "build");
      await expect(build).toBeVisible();
      await menu.focus();
      await expect(menu).toBeFocused();
      await input(page, "confirm");
      await focusControl(
        page
          .getByRole("dialog", { name: "Game menu" })
          .getByRole("button", { name: "Settings", exact: true }),
      );
      await input(page, "confirm");
      await expect(page.locator(".gameWorkspace")).toHaveCount(0);
      await expect(page.locator(".base_main")).toHaveCount(1);
      await input(page, "back");
      await expect(page.locator(".gameMapStage")).toBeVisible();
      await input(page, "build");
      await expect(build).toBeVisible();
    }
    await focusControl(reviewSolar);
    await input(page, "confirm");
    const purchase = page.getByRole("dialog");
    await expect(
      purchase.getByText("Choose a highlighted site."),
    ).toBeVisible();
    await capture("build-impact-forecast");
    const site = page.locator('[data-project-site="owned"]').first();
    await site.press("Enter");
    await expect(purchase.getByText("Online date")).toBeVisible();
    await capture("purchase");
    await input(page, "back");
    await expect(purchase).toHaveCount(0);
    if ((await build.count()) > 0) await input(page, "back");
    await expect(build).toHaveCount(0);
    if (!fullJourney) {
      await expect(inspect).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(page.locator("#facilitiesPane")).toBeHidden();
    }
    await focusControl(
      page.getByRole("button", { name: "Insights", exact: true }),
    );
    await input(page, "confirm");
    await expect(
      page.getByRole("region", { name: "Insights", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".gameToolPanel:visible")).toHaveCount(1);
    await expect(page.locator(".uplot:visible").first()).toBeVisible();
    const insightRows = await page
      .locator(".insights:visible")
      .evaluate((view) => {
        const bounds = (selector: string) =>
          view.querySelector(selector)!.getBoundingClientRect();
        const date = bounds(".insightsViewportDate");
        const buttons = bounds(".insightsViewportButtons");
        const control = bounds(".insightsViewportButtons button");
        const title = bounds(".insightEventTitle");
        const eventDate = bounds(".insightEventDate");
        const chart = bounds(".insightsTrack .accessibleChart > [role=img]");
        return {
          dateControlAlignment: Math.abs(
            date.top + date.height / 2 - (control.top + control.height / 2),
          ),
          controlOverflow: control.bottom - buttons.bottom,
          eventLineGap: eventDate.top - title.bottom,
          chartBottom: chart.bottom,
          paneBottom: view.closest(".gameToolBody")!.getBoundingClientRect()
            .bottom,
          textScale: parseFloat(
            getComputedStyle(document.documentElement).fontSize,
          ),
        };
      });
    const alignment = "range and graph controls share a row center";
    await test.step(alignment, async () => {
      expect(insightRows.dateControlAlignment, alignment).toBeLessThanOrEqual(
        1,
      );
      await testInfo.attach(`repair-proof:${alignment}`, {
        body: String(insightRows.dateControlAlignment),
        contentType: "text/plain",
      });
    });
    expect(
      insightRows.controlOverflow,
      "timeline controls fit their owning row",
    ).toBeLessThanOrEqual(1);
    expect(
      insightRows.eventLineGap,
      "event title and date have separate readable lines",
    ).toBeGreaterThanOrEqual(insightRows.textScale / 8);
    if (!maximum)
      expect(
        insightRows.chartBottom,
        "the first TV plot and time axis fit below the shared controls",
      ).toBeLessThanOrEqual(insightRows.paneBottom);
    await capture("insights");
    const chart = page
      .locator('.accessibleChart > [role="img"][tabindex="0"]:visible')
      .first();
    // Keep a scroll-sensitive target on the real D-pad path in every layout.
    await select(page, chart);
    await expect(chart).toBeFocused();
    const legendClearance = await chart.evaluate((element) => {
      const legend = element
        .closest(".insightsTrack")!
        .querySelector(".chartLegend")!;
      const contentBoxes = Array.from(legend.children)
        .filter((child) => child.textContent?.trim())
        .flatMap((child) => Array.from(child.getClientRects()))
        .filter((bounds) => bounds.width > 0 && bounds.height > 0);
      const contentBottom = Math.max(
        ...contentBoxes.map((bounds) => bounds.bottom),
      );
      const style = getComputedStyle(element);
      return {
        contentLines: contentBoxes.length,
        gap: element.getBoundingClientRect().top - contentBottom,
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
        outlineOffset: parseFloat(style.outlineOffset),
      };
    });
    expect(legendClearance.contentLines).toBeGreaterThan(0);
    expect(Number.isFinite(legendClearance.gap)).toBe(true);
    expect(legendClearance.outlineStyle).not.toBe("none");
    expect(legendClearance.outlineWidth).toBeGreaterThan(0);
    expect(
      legendClearance.gap,
      "legend content clears the focused chart's visible outline",
    ).toBeGreaterThanOrEqual(
      legendClearance.outlineWidth +
        Math.max(legendClearance.outlineOffset, 0) +
        1,
    );
    await input(page, "confirm");
    await input(page, "right");
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: /Supply|Demand/ })
        .first(),
    ).toBeVisible();
    const pointValues = page.locator(".chartTooltip:visible").first();
    await expect(pointValues).toBeVisible();
    await expect
      .poll(
        () =>
          pointValues.evaluate(
            (element) => element.scrollHeight - element.clientHeight,
          ),
        {
          message:
            "all selected chart values remain visible without pointer scrolling",
        },
      )
      .toBeLessThanOrEqual(1);
    await capture("chart-values");
    await input(page, "back");
    await input(page, "back");
    const programs = page.getByRole("button", {
      name: "Programs",
      exact: true,
    });
    await focusControl(programs);
    await input(page, "confirm");
    const rate = page.getByRole("slider", { name: /rate|price/i }).first();
    await focusControl(rate);
    await capture("pricing");
    await input(page, "back");
    await focusControl(
      page.getByRole("button", { name: "Events", exact: true }),
    );
    await input(page, "confirm");
    await capture("events");
    await input(page, "back");
    await focusControl(
      page.getByRole("button", { name: "All controls", exact: true }),
    );
    await input(page, "confirm");
    await expect(
      page.getByRole("dialog", { name: "Controller controls" }),
    ).toBeVisible();
    await expectControllerGlyphScale(
      page
        .getByRole("dialog", { name: "Controller controls" })
        .getByRole("img", { name: "A", exact: true }),
    );
    if (fullJourney) {
      await page.evaluate(
        (glyphs) =>
          window.dispatchEvent(
            new CustomEvent("mockSteamInput", {
              detail: {
                connected: true,
                actions: [],
                glyphs: { ...glyphs, confirm: { label: "Remapped select" } },
              },
            }),
          ),
        glyphs,
      );
      await expect(
        page.getByRole("dialog", { name: "Controller controls" }),
      ).toContainText("Remapped select");
    }
    await capture("controls");
    await input(page, "back");
    await expect(
      page.getByRole("dialog", { name: "Controller controls" }),
    ).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-mock-input-context",
      "Gameplay",
    );
    await input(page, undefined, { connected: false, disconnected: true });
    await expect(
      page.getByRole("status").filter({ hasText: "Controller disconnected" }),
    ).toBeVisible();
    await capture("disconnect");
    await input(page, undefined, { connected: true });
    await expect(
      page.getByRole("button", { name: "pause", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await menu.focus();
    await expect(menu).toBeFocused();
    await input(page, "confirm");
    await focusControl(
      page
        .getByRole("dialog", { name: "Game menu" })
        .getByRole("button", { name: "Settings", exact: true }),
    );
    await input(page, "confirm");
    const sound = page.getByRole("switch", { name: "Sound", exact: true });
    await focusControl(sound);
    const settingsHints = page.getByRole("complementary", {
      name: "Controller controls",
    });
    await expect(
      settingsHints.getByText("Select", { exact: true }),
    ).toBeVisible();
    await expect(settingsHints).not.toContainText("Edit text");
    await capture("settings");
    if (fullJourney) {
      await expect(sound).not.toBeChecked();
      await input(page, "confirm");
      await expect(sound).toBeChecked();
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-mock-text-input",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-mock-input-context",
        "Menu",
      );
      await input(page, "confirm");
      await expect(sound).not.toBeChecked();
    }
    await input(page, "back");
    // The exiting Settings screen owns input until the transition is finished.
    await expect(page.locator("#gameCard")).toHaveCount(0);
    const manual = page
      .getByRole("dialog", { name: "Game menu" })
      .getByRole("button", {
        name: "Manual",
        exact: true,
      });
    // Back leaves map geography before opening the game menu.
    for (let step = 0; step < 2 && !(await manual.isVisible()); step++) {
      await input(page, "back");
    }
    await focusControl(manual);
    await input(page, "confirm");
    const search = page.getByRole("textbox", { name: "Search the manual" });
    await focusControl(search);
    await input(page, "confirm");
    await expect(page.locator("html")).toHaveAttribute(
      "data-mock-text-input",
      /Search the manual/,
    );
    // The native text surface is replaced by the bridge; accepted Unicode must return to the actual field.
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent("mockSteamTextResult", {
          detail: { status: "submitted", text: "électricité" },
        }),
      ),
    );
    await expect(search).toHaveValue("électricité");
    await expect(search).toBeFocused();
    await capture("text-entry-return");
  });
}

test("TV first launch shares one focus selection with keyboard and controller", async ({
  page,
}, info) => {
  test.skip(!["tv-1080-light", "tv-1080-dark"].includes(info.project.name));
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "mockSteamPresentation",
      JSON.stringify({ bigPicture: true }),
    ),
  );
  await page.goto("/");
  await waitForDesktopInput(page);
  const prompt = page.getByRole("complementary", {
    name: "Couch settings suggestion",
    exact: true,
  });
  const play = page.getByRole("button", { name: "Play", exact: true });
  const accept = prompt.getByRole("button", {
    name: "Use couch settings",
    exact: true,
  });
  const dismiss = prompt.getByRole("button", { name: "Dismiss", exact: true });
  const transparent = "rgba(0, 0, 0, 0)";
  await expect(prompt).toBeVisible();
  await expect(play).toBeFocused();
  await expect(accept).not.toBeFocused();
  await expect(dismiss).not.toBeFocused();
  await expect(accept).toHaveCSS("background-color", transparent);
  await expect(dismiss).toHaveCSS("background-color", transparent);
  await expect(accept).toHaveCSS(
    "color",
    await dismiss.evaluate((element) => getComputedStyle(element).color),
  );
  const paletteFloor = info.project.name === "tv-1080-light" ? 3.5 : 4.5;
  await expectReadableText(accept, paletteFloor);
  await expectReadableText(dismiss, paletteFloor);
  const primaryFill = await play.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await expect(play).toHaveCSS("outline-style", "solid");
  for (const device of ["keyboard", "controller"] as const) {
    const direction = async (action: "up" | "down" | "left" | "right") => {
      if (device === "keyboard")
        await page.keyboard.press(
          `Arrow${action[0].toUpperCase()}${action.slice(1)}`,
        );
      else await input(page, action);
    };
    const reach = async (target: Locator, action: "up" | "down") => {
      for (let attempt = 0; attempt < 20; attempt++) {
        if (
          await target.evaluate((element) => document.activeElement === element)
        )
          break;
        await direction(action);
      }
      await expect(
        target,
        `${device} arrows reach the rendered action`,
      ).toBeFocused();
    };
    await reach(accept, "down");
    const promptFill = await accept.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(promptFill).not.toBe(transparent);
    await expectReadableText(accept, paletteFloor);
    await expect(dismiss).toHaveCSS("background-color", transparent);
    await expect(play).toHaveCSS("outline-style", "none");
    await expect(play).toHaveCSS("background-color", primaryFill);
    await direction("right");
    await expect(dismiss).toBeFocused();
    await expect(dismiss).toHaveCSS("background-color", promptFill);
    await expectReadableText(dismiss, paletteFloor);
    await expect(accept).toHaveCSS("background-color", transparent);
    await expect(play).toHaveCSS("outline-style", "none");
    await direction("left");
    await expect(accept).toBeFocused();
    await reach(play, "up");
    await expect(play).toHaveCSS("outline-style", "solid");
    await expect(accept).toHaveCSS("background-color", transparent);
    await expect(dismiss).toHaveCSS("background-color", transparent);
  }
});

for (const source of [
  "big-picture",
  "remote-play-tv",
  "connected-controller",
  "steam-deck",
] as const) {
  test(`TV first launch offers nonblocking couch settings for ${source} once`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "tv-1080-dark");
    await page.addInitScript((source) => {
      sessionStorage.setItem(
        "mockSteamPresentation",
        JSON.stringify({
          bigPicture: source === "big-picture" || source === "steam-deck",
          remotePlayTv: source === "remote-play-tv",
          steamDeck: source === "steam-deck",
        }),
      );
    }, source);
    await page.goto("/");
    await waitForDesktopInput(page);
    const prompt = page.getByRole("complementary", {
      name: "Couch settings suggestion",
      exact: true,
    });
    const play = page.getByRole("button", { name: "Play", exact: true });
    await expect(prompt).toBeVisible();
    await expect(play).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-interface-scale",
      "1",
    );
    expect(
      await page.evaluate(() => localStorage.getItem("couchPromptShown")),
    ).toBe("true");
    await input(page, "down");
    await expect(
      page.getByRole("complementary", {
        name: "Controller controls",
        exact: true,
      }),
    ).toBeVisible();
    const geometry = await prompt.evaluate((element) => {
      const prompt = element.getBoundingClientRect();
      const body = document
        .querySelector(".appFrameBody")!
        .getBoundingClientRect();
      const hints = document
        .querySelector(".controllerHints")
        ?.getBoundingClientRect();
      return {
        promptTop: prompt.top,
        promptBottom: prompt.bottom,
        bodyBottom: body.bottom,
        hintsTop: hints?.top,
        viewport: innerHeight,
      };
    });
    expect(geometry.promptTop).toBeGreaterThanOrEqual(geometry.bodyBottom - 1);
    expect(geometry.promptBottom).toBeLessThanOrEqual(
      geometry.hintsTop ?? geometry.viewport,
    );
    if (process.env.REVIEW_SCREENSHOT_DIR && source === "big-picture")
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "couch-prompt-1080-dark.png",
        ),
        animations: "disabled",
      });
    const accept = source === "big-picture" || source === "steam-deck";
    await select(
      page,
      prompt.getByRole("button", {
        name: accept ? "Use couch settings" : "Dismiss",
        exact: true,
      }),
    );
    await input(page, "confirm");
    await expect(prompt).toHaveCount(0);
    await expect(play).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute(
      "data-interface-scale",
      accept ? "1.5" : "1",
    );
    // Acceptance persists the applied choices; dismissal keeps defaults without writing them.
    expect(
      await page.evaluate(() => localStorage.getItem("screenEdgePadding")),
    ).toBeNull();
    await page.evaluate(() =>
      sessionStorage.setItem("mockKeepPreferencesOnReload", "true"),
    );
    await page.reload();
    await waitForDesktopInput(page);
    await expect(prompt).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-interface-scale",
      accept ? "1.5" : "1",
    );
  });
}
