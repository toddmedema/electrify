import { expect, test, Page } from "@playwright/test";
import type {
  DesktopInputAction,
  DesktopInputContext,
  DesktopInputFrame,
} from "../src/Desktop";
import { createWorld, roomViewBuilder } from "../src/multiplayer/World";
import { COOP_TEST_SPEC } from "../src/testing/MultiplayerFixtures";
import { loadSimData } from "../src/testing/SimData";
import { expectBuildChartFocusClearance } from "./build-chart-focus";
import {
  closeDesktop,
  createDesktopProfile,
  DesktopSession,
  launchDesktop,
  removeDesktopProfile,
} from "./desktop-fixture";

// Selected by desktop.playwright.config.ts's desktop*.spec.ts pattern. Like the
// other native specs, this runs in CI or with an explicit --headed local opt-in.
let desktop: DesktopSession;
let profile: string;
type Backdrop = {
  kind: "overlay-backdrop";
  owner: string;
  version: number;
  captureId: number;
  viewport: { width: number; height: number };
  snapshots: {
    seatId: string;
    generation: number;
    bounds: { x: number; y: number; width: number; height: number };
    image: string;
  }[];
};

type NativeLayout = { kind: "layout"; layout: { fits: boolean } };

type InputPhase =
  "baseline" | "overlayVisible" | "overlayHidden" | "afterClear";
type InputProbe = Record<InputPhase, { keyboard: number; mouse: number }>;
const inputMarkers = {
  baseline: { keyCode: "K", mouseModifier: undefined },
  overlayVisible: { keyCode: "O", mouseModifier: "alt" },
  overlayHidden: { keyCode: "L", mouseModifier: "control" },
  afterClear: { keyCode: "Z", mouseModifier: "shift" },
} as const;

async function seatPage(seatId: string): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(async () => {
      for (const page of desktop.app.context().pages()) {
        const id = await page
          .evaluate(() => window.electrifyCouch?.seatId)
          .catch(() => undefined);
        if (id === seatId) found = page;
      }
      return !!found;
    })
    .toBe(true);
  return found!;
}

test.beforeEach(async () => {
  profile = await createDesktopProfile();
  desktop = await launchDesktop(profile);
});

test.afterEach(async ({}, info) => {
  try {
    if (desktop)
      await closeDesktop(desktop, {
        force: info.status !== info.expectedStatus,
      });
  } finally {
    if (profile) await removeDesktopProfile(profile);
  }
});

type NativeController = DesktopInputFrame & { id: string };
type InputDriver = typeof globalThis & {
  couchInputDriver?: {
    inputFrame(frames: NativeController[]): void;
    seats: Map<
      string,
      {
        context?: DesktopInputContext;
        view: { webContents: { focus(): void } };
      }
    >;
  };
};
type SpeedReceipt = { seatId: string; speed: string };

async function bindNativeTestControllers(seatIds: string[]) {
  // Supply controller samples to the native manager. Leave the IPC, port ownership,
  // per-view input routing and renderer code intact, even on builds without Steam.
  await desktop.app.evaluate(({ app }) => {
    const require = process
      .getBuiltinModule("module")
      .createRequire(`${app.getAppPath()}/package.json`);
    const { CouchViews } = require("./electron/couch.cjs");
    const status = CouchViews.prototype.status;
    CouchViews.prototype.status = function () {
      (globalThis as InputDriver).couchInputDriver = this;
      return status.call(this);
    };
  });
  await desktop.page.evaluate(() => {
    const audit = globalThis as typeof globalThis & { speeds: SpeedReceipt[] };
    audit.speeds = [];
    window.electrifyDesktop!.onCouchEvent!((event) => {
      const { kind, seatId, message } = event as {
        kind: string;
        seatId: string;
        message?: { kind: string; command?: { kind: string; speed: string } };
      };
      if (kind === "seat-message" && message?.command?.kind === "speed")
        audit.speeds.push({ seatId, speed: message.command.speed });
    });
    return window.electrifyDesktop!.couchRequest!({ kind: "status" });
  });
  const ids = seatIds.map((_, i) => String(i + 1));
  const input = (
    player?: number,
    actions: DesktopInputAction[] = [],
    context: DesktopInputContext = "Gameplay",
    sticks?: DesktopInputFrame["sticks"],
  ) =>
    desktop.app.evaluate(
      (_, { ids, player, actions, context, sticks }) => {
        (globalThis as InputDriver).couchInputDriver!.inputFrame(
          ids.map((id, index) => ({
            id,
            connected: true,
            context: index === player ? context : "Gameplay",
            glyphs: {},
            actions: index === player ? actions : [],
            sticks: index === player ? sticks : undefined,
          })),
        );
      },
      { ids, player, actions, context, sticks },
    );
  const inputContext = (seatId: string) =>
    desktop.app.evaluate(
      (_, id) =>
        (globalThis as InputDriver).couchInputDriver!.seats.get(id)?.context,
      seatId,
    );
  const focusSeat = (seatId: string) =>
    desktop.app.evaluate(({ BrowserWindow }, id) => {
      BrowserWindow.getAllWindows()[0].focus();
      (globalThis as InputDriver)
        .couchInputDriver!.seats.get(id)!
        .view.webContents.focus();
    }, seatId);
  await input();
  await desktop.page.evaluate(
    async (bindings) => {
      for (const { seatId, controllerId } of bindings)
        await window.electrifyDesktop!.couchRequest!({
          kind: "bind",
          seatId,
          controllerId,
        });
    },
    seatIds.map((seatId, i) => ({ seatId, controllerId: ids[i] })),
  );
  return { input, inputContext, focusSeat };
}

async function openNativeCouchMatch() {
  const seats = [
    { id: "local-p1", name: "North Power" },
    { id: "local-p2", name: "South Power" },
  ];
  loadSimData("SF");
  const viewFor = roomViewBuilder(
    createWorld(
      { ...COOP_TEST_SPEC, territorialVersion: 2 },
      seats,
      "native-offline",
      "opening",
    ),
  );
  const controls = await bindNativeTestControllers(seats.map(({ id }) => id));
  await desktop.page.evaluate(
    (seats) => window.electrifyDesktop!.couchRequest!({ kind: "open", seats }),
    seats,
  );

  const pages = await Promise.all(seats.map(({ id }) => seatPage(id)));
  const publish = async () => {
    for (const [index, { id }] of seats.entries()) {
      const generation = await pages[index].evaluate(() =>
        window.electrifyCouch!.getGeneration(),
      );
      expect(
        await desktop.page.evaluate(
          ({ id, generation, view }) =>
            window.electrifyDesktop!.couchRequest!({
              kind: "send",
              seatId: id,
              generation,
              message: { kind: "view", generation, delivery: 1, view },
            }),
          { id, generation, view: viewFor(id) },
        ),
      ).toBe(true);
    }

    for (const page of pages) {
      await expect(page.locator(".gameWorkspace")).toBeVisible();
      await expect(page.locator("#appbar")).toBeVisible();
    }
  };
  return { ...controls, seats, pages, publish };
}

test("both native couch views render an active local match offline", async () => {
  const { input, inputContext, seats, pages, publish } =
    await openNativeCouchMatch();
  const external: string[] = [];
  const trackExternal = (url: string) => {
    if (/^(https?|wss?):/i.test(url)) external.push(url);
  };
  for (const page of pages) {
    page.on("request", (request) => trackExternal(request.url()));
    page.on("websocket", (socket) => trackExternal(socket.url()));
  }

  await desktop.app.context().setOffline(true);
  try {
    for (const page of pages)
      await expect
        .poll(() => page.evaluate(() => navigator.onLine))
        .toBe(false);
    await publish();
    // Neither the shared window nor a company changes documents for a history update.
    for (const page of [desktop.page, ...pages])
      await page.evaluate(() => history.replaceState(null, "", "#local-game"));
    const poses = () =>
      Promise.all(
        pages.map((page) =>
          page
            .locator(".territoryMapStage")
            .evaluate((stage) => stage.style.transform),
        ),
      );
    const [p1, p2] = await poses();
    await input(0, ["panRight"]);
    await expect.poll(async () => (await poses())[0]).not.toBe(p1);
    expect((await poses())[1]).toBe(p2);
    await input(1, ["panDown"]);
    await expect.poll(async () => (await poses())[1]).not.toBe(p2);
    // Seat one's stick pan now hovers the centered tile, and A clicks it.
    const hovered = pages[0].locator(
      '[data-map-target][data-controller-hovered="true"]',
    );
    await expect(hovered).toHaveCount(1);
    await input(0, ["confirm"]);
    const inspector = pages[0].locator(".tileWorkspaceSurface");
    await expect(inspector).toBeVisible();
    await expect.poll(() => inputContext(seats[0].id)).toBe("Menu");
    await input(0, ["back"], "Menu");
    await expect(inspector).toBeHidden();
    await expect.poll(() => inputContext(seats[0].id)).toBe("Gameplay");

    await input(0, ["speedUp"]);
    await input(1, ["speedUp"]);
    await expect
      .poll(() =>
        desktop.page.evaluate(
          () =>
            (globalThis as typeof globalThis & { speeds: SpeedReceipt[] })
              .speeds,
        ),
      )
      .toEqual(
        expect.arrayContaining([
          { seatId: "local-p1", speed: "SLOW" },
          { seatId: "local-p2", speed: "SLOW" },
        ]),
      );
    expect(external).toEqual([]);
  } finally {
    await desktop.app.context().setOffline(false);
  }
});

test("both native couch seats show controller focus", async () => {
  const { input, inputContext, focusSeat, seats, pages, publish } =
    await openNativeCouchMatch();
  await publish();
  for (const { id } of seats)
    await expect.poll(() => inputContext(id)).toBe("Gameplay");
  // Playwright ordinarily forces every attached page to report keyboard focus.
  for (const page of pages) {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setFocusEmulationEnabled", {
      enabled: false,
    });
  }
  await focusSeat(seats[1].id);
  const [firstSeat, secondSeat] = pages;
  await expect
    .poll(() => secondSeat.evaluate(() => document.hasFocus()))
    .toBe(true);
  await expect
    .poll(() => firstSeat.evaluate(() => document.hasFocus()))
    .toBe(false);
  for (const index of [0, 1]) await input(index, ["build"]);
  const builds = pages.map((seat) =>
    seat.getByRole("region", { name: "Build", exact: true }),
  );
  const step =
    "both native seats show their Build focus with only one keyboard owner";
  const [firstCard, secondCard] = await test.step(step, async () => {
    const cards = [];
    for (const build of builds) {
      const action = build.locator("button.buy-button:enabled").first();
      await expect
        .poll(() =>
          action.evaluate((element) => element === document.activeElement),
        )
        .toBe(true);
      await expect(action).toHaveCSS("outline-style", "solid");
      const option = await action.evaluate(
        (element) =>
          element.closest<HTMLElement>("[data-build-option]")!.dataset
            .buildOption,
      );
      cards.push(
        build.locator(`[data-build-option=${JSON.stringify(option)}]`),
      );
    }
    await test.info().attach(`repair-proof:${step}`, {
      body: "passed",
      contentType: "text/plain",
    });
    return cards;
  });
  const firstReview = firstCard.locator("button.buy-button");
  const secondReview = secondCard.locator("button.buy-button");
  const [firstSlider, secondSlider] = builds.map((build) =>
    build.getByRole("slider", { name: "Generator capacity" }),
  );
  const firstCapacity = Number(await firstSlider.inputValue());
  const secondCapacity = Number(await secondSlider.inputValue());

  // Each seat must process its own size change, in opposite directions, over IPC.
  await input(0, ["up"]);
  await expect(firstSlider).toHaveValue(String(firstCapacity + 1));
  await expect(firstReview).toHaveCSS("outline-style", "solid");
  await input(1, ["down"]);
  await expect(secondSlider).toHaveValue(String(secondCapacity - 1));
  await expect(secondReview).toHaveCSS("outline-style", "solid");

  await input(0, [], "Gameplay", { leftStick: { x: 0, y: 1 } });
  const maxSize = firstCard.getByRole("button", {
    name: "Use max size for Solar",
    exact: true,
  });
  await expect
    .poll(() =>
      maxSize.evaluate((element) => element === document.activeElement),
    )
    .toBe(true);
  await expect(maxSize).toHaveCSS("outline-style", "solid");
  await input();
  await input(0, [], "Gameplay", { leftStick: { x: 0, y: 1 } });
  const chart = firstCard.getByRole("group", {
    name: "Typical monthly output",
  });
  await expect(chart).toHaveCSS("outline-style", "solid");
  await expect(chart).toBeInViewport();
  await expectBuildChartFocusClearance(chart);
  await expect(firstReview).toHaveCSS("outline-style", "none");
  await expect(secondReview).toHaveCSS("outline-style", "solid");
  await expect(firstSlider).toHaveValue(String(firstCapacity + 1));
  await expect(secondSlider).toHaveValue(String(secondCapacity - 1));
  await expect
    .poll(() => firstSeat.evaluate(() => document.hasFocus()))
    .toBe(false);
});

test("native couch views isolate roles, storage, ports and zoom and dispose on exit", async () => {
  await desktop.app.evaluate(async ({ app, BrowserWindow }) => {
    const nativeRequire = process
      .getBuiltinModule("module")
      .createRequire(`${app.getAppPath()}/package.json`);
    const { setFullscreen } = nativeRequire(
      `${app.getAppPath()}/electron/display.cjs`,
    );
    const window = BrowserWindow.getAllWindows()[0];
    await setFullscreen(window, false);
    window.setContentSize(1920, 1080);
  });
  await desktop.page.evaluate(() => {
    const audit = globalThis as unknown as { couchAudit: unknown[] };
    audit.couchAudit = [];
    window.electrifyDesktop!.onCouchEvent!((event) => {
      audit.couchAudit.push(event);
    });
  });
  await desktop.page.evaluate(() =>
    window.electrifyDesktop!.couchRequest!({
      kind: "open",
      seats: [
        { id: "local-p1", name: "North Power" },
        { id: "local-p2", name: "South Power" },
      ],
      zoom: 1.5,
      screenEdgePadding: 4,
      gutter: 8,
      bandHeight: 96,
    }),
  );
  const p1 = await seatPage("local-p1");
  const p2 = await seatPage("local-p2");
  await expect(p1.locator("html")).toHaveAttribute(
    "data-couch-seat",
    "local-p1",
  );
  await expect(p2.locator("html")).toHaveAttribute(
    "data-couch-seat",
    "local-p2",
  );
  for (const page of [p1, p2]) {
    expect(
      await page.evaluate(() => ({
        role: window.electrifyCouch?.role,
        shellControl: typeof window.electrifyDesktop?.couchRequest,
        accountSaves: typeof window.electrifyDesktop?.readSaveLibrary,
        require: typeof (globalThis as unknown as { require?: unknown })
          .require,
      })),
    ).toEqual({
      role: "seat",
      shellControl: "undefined",
      accountSaves: "undefined",
      require: "undefined",
    });
  }
  await p1.evaluate(() => localStorage.setItem("couch-isolation-probe", "P1"));
  expect(
    await p2.evaluate(() => localStorage.getItem("couch-isolation-probe")),
  ).toBeNull();
  expect(
    await desktop.page.evaluate(() =>
      localStorage.getItem("couch-isolation-probe"),
    ),
  ).toBeNull();

  const native = await desktop.app.evaluate(
    ({ BrowserWindow, WebContentsView }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const views = window.contentView.children.filter(
        (view): view is Electron.WebContentsView =>
          view instanceof WebContentsView &&
          view.webContents !== window.webContents,
      );
      return {
        contentSize: window.getContentSize(),
        shellZoom: window.webContents.getZoomFactor(),
        separateSessions:
          views[0].webContents.session !== views[1].webContents.session &&
          views.every(
            (view) => view.webContents.session !== window.webContents.session,
          ),
        seats: views.map((view) => ({
          id: view.webContents.id,
          persistent: view.webContents.session.isPersistent(),
          zoom: view.webContents.getZoomFactor(),
          mode: view.webContents.getZoomMode(),
          bounds: view.getBounds(),
          protocol: new URL(view.webContents.getURL()).protocol,
        })),
      };
    },
  );
  const inset = Math.ceil(Math.min(...native.contentSize) * 0.04);
  expect(native.separateSessions).toBe(true);
  expect(native.seats).toHaveLength(2);
  for (const seat of native.seats) {
    expect(seat.persistent).toBe(false);
    expect(seat.zoom).toBe(1.5);
    expect(seat.mode).toBe("isolated");
    expect(seat.protocol).toBe("electrify:");
    expect(seat.bounds.width / seat.zoom).toBeGreaterThanOrEqual(360);
    expect(seat.bounds.y).toBe(inset + 96);
    expect(seat.bounds.y + seat.bounds.height).toBe(
      native.contentSize[1] - inset,
    );
  }
  expect(native.seats[0].bounds.x).toBe(inset);
  expect(native.seats[1].bounds.x + native.seats[1].bounds.width).toBe(
    native.contentSize[0] - inset,
  );
  expect(
    native.seats[1].bounds.x -
      native.seats[0].bounds.x -
      native.seats[0].bounds.width,
  ).toBe(8);
  // The shell cannot paint over native child views. Its menu backdrop must be
  // captured from the actual paused pages and painted before those views hide.
  for (const page of [p1, p2])
    await page.evaluate((markers) => {
      const probe = globalThis as unknown as { couchInputProbe: InputProbe };
      probe.couchInputProbe = {
        baseline: { keyboard: 0, mouse: 0 },
        overlayVisible: { keyboard: 0, mouse: 0 },
        overlayHidden: { keyboard: 0, mouse: 0 },
        afterClear: { keyboard: 0, mouse: 0 },
      };
      window.addEventListener(
        "keydown",
        (event) => {
          const phase = Object.entries(markers).find(
            ([, marker]) => marker.keyCode === event.key.toUpperCase(),
          )?.[0] as InputPhase | undefined;
          if (phase) probe.couchInputProbe[phase].keyboard++;
        },
        true,
      );
      window.addEventListener(
        "mousedown",
        (event) => {
          const modifier = event.altKey
            ? "alt"
            : event.ctrlKey
              ? "control"
              : event.shiftKey
                ? "shift"
                : undefined;
          const phase = Object.entries(markers).find(
            ([, marker]) => marker.mouseModifier === modifier,
          )?.[0] as InputPhase | undefined;
          if (phase) probe.couchInputProbe[phase].mouse++;
        },
        true,
      );
    }, inputMarkers);
  const sendNativeInput = (id: number, phase: InputPhase) =>
    desktop.app.evaluate(
      ({ webContents }, { targetId, marker }) => {
        const contents = webContents.fromId(targetId)!;
        const modifiers = marker.mouseModifier ? [marker.mouseModifier] : [];
        contents.focus();
        contents.sendInputEvent({ type: "keyDown", keyCode: marker.keyCode });
        contents.sendInputEvent({ type: "keyUp", keyCode: marker.keyCode });
        contents.sendInputEvent({
          type: "mouseDown",
          x: 24,
          y: 24,
          button: "left",
          clickCount: 1,
          modifiers,
        });
        contents.sendInputEvent({
          type: "mouseUp",
          x: 24,
          y: 24,
          button: "left",
          clickCount: 1,
          modifiers,
        });
      },
      { targetId: id, marker: inputMarkers[phase] },
    );
  const inputProbe = (page: Page) =>
    page.evaluate(
      () =>
        (globalThis as unknown as { couchInputProbe: InputProbe })
          .couchInputProbe,
    );
  await sendNativeInput(native.seats[0].id, "baseline");
  await expect
    .poll(async () => (await inputProbe(p1)).baseline)
    .toEqual({ keyboard: 1, mouse: 1 });
  const initialOverlay = await desktop.page.evaluate(
    async () =>
      (await window.electrifyDesktop!.couchRequest!({
        kind: "overlay",
        seatId: "local-p2",
      })) as {
        overlay: { owner: string; version: number; captureId: number };
      },
  );
  const latestBackdrop = () =>
    desktop.page.evaluate(() =>
      (globalThis as unknown as { couchAudit: Backdrop[] }).couchAudit.findLast(
        (event) => event.kind === "overlay-backdrop" && !!event.owner,
      ),
    );
  await expect
    .poll(async () => (await latestBackdrop())?.captureId)
    .toBe(initialOverlay.overlay.captureId);
  const backdrop = (await latestBackdrop())!;
  expect(backdrop.snapshots).toHaveLength(2);
  expect(backdrop.snapshots.map((snapshot) => snapshot.bounds)).toEqual(
    native.seats.map((seat) => seat.bounds),
  );
  expect(backdrop.viewport).toEqual({
    width: native.contentSize[0],
    height: native.contentSize[1],
  });
  const inspectNativeImages = (snapshot: Backdrop) =>
    desktop.app.evaluate(
      ({ nativeImage }, images) =>
        images.map(({ image }) => {
          const decoded = nativeImage.createFromDataURL(image);
          return {
            empty: decoded.isEmpty(),
            size: decoded.getSize(),
            bytes: decoded.toPNG().length,
          };
        }),
      snapshot.snapshots,
    );
  for (const image of await inspectNativeImages(backdrop)) {
    expect(image.empty).toBe(false);
    expect(image.size.width).toBeGreaterThan(0);
    expect(image.size.height).toBeGreaterThan(0);
    expect(Math.max(image.size.width, image.size.height)).toBeLessThanOrEqual(
      2048,
    );
    expect(image.bytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  }
  const nativeVisibility = () =>
    desktop.app.evaluate(({ BrowserWindow, WebContentsView }) => {
      const window = BrowserWindow.getAllWindows()[0];
      return window.contentView.children
        .filter(
          (view): view is Electron.WebContentsView =>
            view instanceof WebContentsView,
        )
        .map((view) => view.getVisible());
    });
  expect(await nativeVisibility()).toEqual([true, true]);
  // Keep the visible-view attempt distinct from later hidden-view input and
  // post-clear receipts, so delayed leaks cannot count as successful sentinels.
  for (const seat of native.seats)
    await sendNativeInput(seat.id, "overlayVisible");
  expect(
    await desktop.page.evaluate(
      ({ version, captureId }) =>
        window.electrifyDesktop!.couchRequest!({
          kind: "overlay-ready",
          version,
          captureId,
        }),
      { version: backdrop.version, captureId: backdrop.captureId - 1 },
    ),
  ).toBe(false);
  expect(await nativeVisibility()).toEqual([true, true]);
  expect(
    await desktop.page.evaluate(
      ({ version, captureId }) =>
        window.electrifyDesktop!.couchRequest!({
          kind: "overlay-ready",
          version,
          captureId,
        }),
      backdrop,
    ),
  ).toBe(true);
  expect(await nativeVisibility()).toEqual([false, false]);
  for (const seat of native.seats)
    await sendNativeInput(seat.id, "overlayHidden");
  await desktop.page.evaluate(() =>
    window.electrifyDesktop!.couchRequest!({ kind: "refresh-overlay" }),
  );
  await expect
    .poll(async () => (await latestBackdrop())?.captureId)
    .toBeGreaterThan(backdrop.captureId);
  const refreshed = (await latestBackdrop())!;
  expect(refreshed.snapshots).toHaveLength(2);
  expect(
    (await inspectNativeImages(refreshed)).every((image) => !image.empty),
  ).toBe(true);
  expect(await nativeVisibility()).toEqual([false, false]);
  await desktop.page.evaluate(() =>
    window.electrifyDesktop!.couchRequest!({ kind: "overlay", seatId: null }),
  );
  expect(await nativeVisibility()).toEqual([true, true]);
  // Both event pipelines on both seats must deliver a later marker before any
  // negative assertion. Wait for each focused seat before focusing its sibling.
  for (const [index, page] of [p1, p2].entries()) {
    await sendNativeInput(native.seats[index].id, "afterClear");
    await expect
      .poll(async () => (await inputProbe(page)).afterClear)
      .toEqual({ keyboard: 1, mouse: 1 });
  }
  for (const page of [p1, p2]) {
    const probe = await inputProbe(page);
    expect(probe.overlayVisible).toEqual({ keyboard: 0, mouse: 0 });
    expect(probe.overlayHidden).toEqual({ keyboard: 0, mouse: 0 });
  }
  await p1.evaluate(() =>
    window.electrifyCouch!.post({ kind: "ack", delivery: 100000 }),
  );
  await expect
    .poll(() =>
      desktop.page.evaluate(() => {
        const events = (
          globalThis as unknown as {
            couchAudit: { kind: string; seatId?: string }[];
          }
        ).couchAudit;
        return events.some(
          (event) =>
            event.kind === "seat-message" && event.seatId === "local-p1",
        );
      }),
    )
    .toBe(true);
  // Unknown worker controls and caller-provided authority are never forwarded.
  await desktop.page.evaluate(() => {
    (globalThis as unknown as { couchAudit: unknown[] }).couchAudit = [];
  });
  await p1.evaluate(() => {
    window.electrifyCouch!.post({ kind: "restore", world: {} });
    window.electrifyCouch!.post({
      kind: "ack",
      delivery: 100001,
      sender: "local-p2",
    });
    window.electrifyCouch!.post({ kind: "ack", delivery: 100001 });
  });
  await expect
    .poll(() =>
      desktop.page.evaluate(() => {
        const events = (
          globalThis as unknown as {
            couchAudit: {
              kind: string;
              seatId?: string;
              message?: { kind: string; delivery?: number };
            }[];
          }
        ).couchAudit;
        return events.filter(
          (event) =>
            event.kind === "seat-message" &&
            event.message?.kind === "ack" &&
            event.message.delivery === 100001,
        ).length;
      }),
    )
    .toBe(1);
  // Native resize events hide seats when they no longer fit, then restore the
  // same renderer generations and port owners when the content area recovers.
  const generations = await Promise.all(
    [p1, p2].map((page) =>
      page.evaluate(() => window.electrifyCouch!.getGeneration()),
    ),
  );
  const latestFit = () =>
    desktop.page.evaluate(
      () =>
        (
          globalThis as unknown as { couchAudit: NativeLayout[] }
        ).couchAudit.findLast((event) => event.kind === "layout")?.layout.fits,
    );
  const resize = (width: number, height: number) =>
    desktop.app.evaluate(
      ({ BrowserWindow }, area) => {
        BrowserWindow.getAllWindows()[0].setContentSize(
          area.width,
          area.height,
        );
      },
      { width, height },
    );
  await resize(980, 760);
  await expect.poll(latestFit).toBe(false);
  expect(await nativeVisibility()).toEqual([false, false]);
  await resize(native.contentSize[0], native.contentSize[1]);
  await expect.poll(latestFit).toBe(true);
  expect(await nativeVisibility()).toEqual([true, true]);
  expect(
    await Promise.all(
      [p1, p2].map((page) =>
        page.evaluate(() => window.electrifyCouch!.getGeneration()),
      ),
    ),
  ).toEqual(generations);

  // Changing just one view's isolated zoom must not alter its sibling or shell.
  await desktop.app.evaluate(({ BrowserWindow, WebContentsView }, targetId) => {
    const window = BrowserWindow.getAllWindows()[0];
    const view = window.contentView.children.find(
      (child): child is Electron.WebContentsView =>
        child instanceof WebContentsView && child.webContents.id === targetId,
    )!;
    view.webContents.setZoomFactor(1.75);
  }, native.seats[0].id);
  const changedZoom = await desktop.app.evaluate(
    ({ BrowserWindow, WebContentsView }) => {
      const window = BrowserWindow.getAllWindows()[0];
      return {
        shell: window.webContents.getZoomFactor(),
        seats: window.contentView.children
          .filter(
            (view): view is Electron.WebContentsView =>
              view instanceof WebContentsView &&
              view.webContents !== window.webContents,
          )
          .map((view) => view.webContents.getZoomFactor()),
      };
    },
  );
  // Chromium stores zoom as a level; converting back can differ by one floating-point bit.
  expect(changedZoom.seats[0]).toBeCloseTo(1.75, 12);
  expect(changedZoom.shell).toBe(native.shellZoom);
  expect(changedZoom.seats[1]).toBe(native.seats[1].zoom);
  const oldGeneration = await p1.evaluate(() =>
    window.electrifyCouch!.getGeneration(),
  );
  await p1.reload();
  await expect(p1.locator("html")).toHaveAttribute(
    "data-couch-seat",
    "local-p1",
  );
  await expect
    .poll(() => p1.evaluate(() => window.electrifyCouch!.getGeneration()))
    .toBeGreaterThan(oldGeneration);
  expect(
    await desktop.page.evaluate(
      (generation) =>
        window.electrifyDesktop!.couchRequest!({
          kind: "send",
          seatId: "local-p1",
          generation,
          message: { kind: "closing", generation, closing: true },
        }),
      oldGeneration,
    ),
  ).toBe(false);
  expect(
    await p1.evaluate(() => localStorage.getItem("couch-isolation-probe")),
  ).toBe("P1");
  expect(
    await desktop.app.evaluate(({ BrowserWindow, WebContentsView }) => {
      const window = BrowserWindow.getAllWindows()[0];
      return window.contentView.children
        .filter(
          (view): view is Electron.WebContentsView =>
            view instanceof WebContentsView &&
            view.webContents !== window.webContents,
        )
        .map((view) => view.webContents.getZoomFactor());
    }),
  ).toEqual([1.5, 1.5]);
  await desktop.page.evaluate(() =>
    window.electrifyDesktop!.couchRequest!({ kind: "close" }),
  );
  await expect
    .poll(() =>
      desktop.app.evaluate(
        ({ webContents }, ids) => ids.every((id) => !webContents.fromId(id)),
        native.seats.map((seat) => seat.id),
      ),
    )
    .toBe(true);
  await expect
    .poll(() =>
      desktop.app.evaluate(
        ({ BrowserWindow, WebContentsView }) =>
          BrowserWindow.getAllWindows()[0].contentView.children.filter(
            (view) =>
              view instanceof WebContentsView &&
              view.webContents !== BrowserWindow.getAllWindows()[0].webContents,
          ).length,
      ),
    )
    .toBe(0);
});
