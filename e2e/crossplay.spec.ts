/* eslint-disable testing-library/prefer-screen-queries -- Playwright owns browser queries. */
import { expect, test, type Page, type TestInfo } from "./fixtures";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { crossplayFixture, installSteamBridge } from "./crossplay-fixture";
import { createCouchFixture } from "./couch-fixture";
import { reviewScreenshot } from "./review-screenshot";
import {
  observeRunningClocks,
  settleSharedClock,
  sharedClock as clock,
} from "./shared-clock";

const lobby = (page: Page) => page.getByRole("dialog", { name: "Play online" });
const mainEntry = (page: Page) =>
  page.getByRole("button", { name: "Play online", exact: true });

const localCoopEntry = (page: Page) =>
  page.getByRole("button", { name: "Local Co-op", exact: true });

async function enter(page: Page, { localCoop = false } = {}) {
  // Both 3D maps stay live while the test drives the clocks, saves and TURN data channel.
  // Reduced motion keeps decorative animation from competing with those operations.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(mainEntry(page)).toBeVisible();
  if (localCoop) await expect(localCoopEntry(page)).toBeVisible();
  else await expect(localCoopEntry(page)).toHaveCount(0);
  await mainEntry(page).click();
  await expect(lobby(page)).toBeVisible();
  await expect(
    lobby(page).getByRole("button", { name: "Local Co-op", exact: true }),
  ).toHaveCount(0);
}

async function start(host: Page, guest: Page) {
  await lobby(host).getByRole("button", { name: "Host a game" }).click();
  await expect(
    host.getByRole("heading", { name: "Co-op setup" }),
  ).toBeVisible();
  await host
    .getByRole("group", { name: "Game mode" })
    .getByRole("button", { name: "Custom", exact: true })
    .click();
  await host
    .getByRole("button", { name: "Regional blend", exact: true })
    .click();
  const code = await host.locator(".coopInviteDigits").innerText();
  expect(code).toMatch(/^[a-z0-9]{6}$/);
  await lobby(guest).getByRole("textbox", { name: "Invite code" }).fill(code);
  await lobby(guest).getByRole("button", { name: "Join", exact: true }).click();

  await expect(
    guest.getByRole("button", { name: "Regional blend", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const ready = guest.getByRole("button", { name: "I'm ready", exact: true });
  await expect(ready).toBeEnabled();
  await ready.click();
  const roster = host
    .getByRole("list", { name: "Players", exact: true })
    .last();
  await expect(
    roster.getByRole("img", { name: "Ready", exact: true }),
  ).toBeVisible();
  await host.getByRole("button", { name: "Start", exact: true }).click();
  await Promise.all(
    [host, guest].map((player) => expect(clock(player)).toBeVisible()),
  );
  for (const player of [host, guest]) {
    await clock(player)
      .getByRole("button", { name: "slow speed", exact: true })
      .click({ timeout: 20_000 });
  }
  await settleSharedClock([host, guest], "SLOW", 20_000);
  for (const player of [host, guest])
    await expect(clock(player)).toHaveAttribute("data-active-speed", "SLOW");
}

async function attachOperations(
  info: TestInfo,
  fixture: ReturnType<typeof crossplayFixture>,
  host: Page | undefined,
) {
  const file = info.outputPath("room-operations.json");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    JSON.stringify(
      fixture.operations.slice(-80).map(({ page, ...operation }) => ({
        ...operation,
        role: page === host ? "host" : "guest",
      })),
      null,
      2,
    ),
  );
  await info.attach("room-operations", {
    contentType: "application/json",
    path: file,
  });
}

async function leaveMatch(page: Page) {
  await page.getByRole("button", { name: "menu", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Game menu" });
  // The dialog scales into place and can move an action during the click.
  await expect(menu).toHaveCSS("transform", "none");
  await menu.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(mainEntry(page)).toBeVisible();
}

async function loadCampaign(page: Page) {
  await mainEntry(page).click();
  await lobby(page).getByRole("button", { name: "Host a game" }).click();
  await page
    .getByRole("button", { name: "Load multiplayer save", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Multiplayer saves", exact: true })
    .getByRole("button", { name: "Load", exact: true })
    .click();
}

async function saveAndResume(
  host: Page,
  guest: Page,
  fixture: ReturnType<typeof crossplayFixture>,
) {
  await leaveMatch(guest);
  const beforeQuit = fixture.elapsedMs();
  await leaveMatch(host);
  await expect
    .poll(() =>
      fixture.operations.some(
        ({ operation, status, startedMs, explicit }) =>
          startedMs >= beforeQuit &&
          explicit &&
          operation === "save/publish" &&
          status === 200,
      ),
    )
    .toBe(true);
  const confirmed = await fixture.checkpoint();
  expect(confirmed?.matchId).toBeTruthy();

  // A reload removes the active session. Both players reclaim their original seats.
  await Promise.all([host.reload(), guest.reload()]);
  await loadCampaign(host);
  const resume = lobby(host).getByRole("button", {
    name: "Resume campaign",
    exact: true,
  });
  await expect(resume).toBeDisabled();
  await loadCampaign(guest);
  await expect(resume).toBeEnabled();
  await resume.click();
  for (const player of [host, guest])
    await expect(clock(player)).toHaveAttribute("data-active-speed", "PAUSED");
  // The resumed match saves under a new epoch; it is the same match.
  await expect
    .poll(() => {
      const resumed = fixture.checkpoint();
      return resumed && resumed.epoch !== confirmed?.epoch
        ? resumed.matchId
        : undefined;
    })
    .toBe(confirmed?.matchId);
}

for (const steamHost of [false, true]) {
  test(`${steamHost ? "Steam" : "web"} hosts cross-play through TURN (simulated)`, async ({
    page,
    newIsolatedContext,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chromium" ||
        process.env.CROSSPLAY_WEB_ONLY === "1",
      "Mixed desktop bridge coverage runs with the desktop renderer.",
    );
    const fixture = crossplayFixture();
    await fixture.prepareCheckpoints();
    const otherContext = await newIsolatedContext({ ...testInfo.project.use });
    let host: Page | undefined;
    try {
      const other = await otherContext.newPage();
      const steam = steamHost ? page : other;
      const web = steamHost ? other : page;
      host = steamHost ? steam : web;
      await Promise.all([
        fixture.install(web, "web"),
        fixture.install(steam, "steam"),
      ]);
      await Promise.all([enter(web), enter(steam, { localCoop: true })]);
      await expect(
        lobby(steam).getByRole("button", { name: "Steam friends" }),
      ).toHaveCount(0);
      if (steamHost) {
        await reviewScreenshot(lobby(steam), {
          path: testInfo.outputPath("steam-crossplay.png"),
          animations: "disabled",
        });
      }

      const guest = steamHost ? web : steam;
      await start(host, guest);

      const operations = fixture.operations
        .filter(({ status }) => status === 200)
        .map(({ operation }) => operation);
      expect(operations).toEqual(
        expect.arrayContaining([
          "auth/firebase",
          "auth/steam",
          "room/join",
          "room/lock",
          "signal/describe",
          "signal/turn",
          "save/publish",
          "transfer/put",
          "transfer/get",
        ]),
      );
      expect(operations.indexOf("save/publish")).toBeLessThan(
        operations.indexOf("transfer/put"),
      );
      await saveAndResume(host, guest, fixture);
      if (!steamHost) {
        fixture.loseAuthority();
        await expect(
          guest.getByRole("dialog", {
            name: "Multiplayer connection",
            exact: true,
          }),
        ).toContainText(/connection|reconnect/i);
      }
    } catch (error) {
      await attachOperations(testInfo, fixture, host);
      throw error;
    } finally {
      await otherContext.close();
    }
  });
}

test("two browsers can start, rejoin and resume a shared game through TURN (simulated)", async ({
  page,
  newIsolatedContext,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-390px", "Phone hosting journey.");
  const fixture = crossplayFixture();
  await fixture.prepareCheckpoints();
  const guestContext = await newIsolatedContext({ ...testInfo.project.use });
  try {
    const guest = await guestContext.newPage();
    await Promise.all([
      fixture.install(page, "web"),
      fixture.install(guest, "web"),
    ]);
    await Promise.all([enter(page), enter(guest)]);
    await start(page, guest);
    const guestSeat = fixture.seatId(guest);
    const hostSeat = fixture.seatId(page);
    const firstGuestLeave = fixture.operations.length;
    // A fresh baseline normally replaces the disconnect reason with "Synchronizing".
    // Capture the real pause request so we can also exercise late delivery after rejoin.
    const replayDisconnect = await page.evaluateHandle((seat) => {
      const send = Worker.prototype.postMessage;
      let replay: (() => void) | undefined;
      Worker.prototype.postMessage = function (message, options?) {
        if (message?.kind === "disconnect" && message.sender === seat) {
          Worker.prototype.postMessage = send;
          replay = () => this.postMessage(message);
        }
        Reflect.apply(send, this, [message, options]);
      };
      return () => {
        if (!replay) throw new Error("No guest disconnect captured");
        replay();
      };
    }, guestSeat);
    await leaveMatch(guest);
    expect(
      fixture.operations
        .slice(firstGuestLeave)
        .some(
          ({ operation, explicit }) => operation === "save/publish" && explicit,
        ),
    ).toBe(false);
    await expect(clock(page)).toHaveAttribute("data-active-speed", "PAUSED");
    const disconnected =
      "The clock never confirms a speed while the guest is disconnected";
    await test.step(disconnected, async () => {
      await expect(clock(page)).toHaveAttribute("data-resume", "true");
      await expect(clock(page)).toHaveAttribute(
        "data-themed-tooltip",
        /disconnected/i,
      );
      expect(await observeRunningClocks([page])()).toEqual([
        expect.stringMatching(/disconnected/i),
      ]);
      await expect(clock(page)).toHaveAttribute("data-active-speed", "PAUSED");
      await expect(
        page.getByText("Wait for every player to reconnect"),
      ).toHaveCount(0);
      await testInfo.attach(`repair-proof:${disconnected}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await loadCampaign(guest);
    await expect(clock(guest)).toBeVisible();
    expect(fixture.seatId(guest)).toBe(guestSeat);
    expect(fixture.hostSeat(guest)).toBe(hostSeat);
    const recovered = "A reconnected clock accepts the host's pending consent";
    await test.step(recovered, async () => {
      const slow = (player: Page) =>
        clock(player).getByRole("button", { name: "slow speed", exact: true });
      await expect(clock(guest)).toHaveAttribute("data-resume", "true");
      await replayDisconnect.evaluate((replay) => replay());
      for (const player of [page, guest])
        await expect(clock(player)).toHaveAttribute(
          "data-themed-tooltip",
          /disconnected/i,
        );
      await slow(guest).click();
      await expect(clock(guest)).not.toHaveAttribute("data-resume", "true");
      await expect(slow(guest)).toHaveAttribute("aria-pressed", "true");
      await expect(clock(page)).toHaveAttribute(
        "data-themed-tooltip",
        /disconnected/i,
      );
      await expect(clock(page)).toHaveAttribute("data-resume", "true");
      await expect(slow(page)).toBeEnabled();
      await expect(slow(page)).toHaveAttribute("aria-pressed", "true");
      await settleSharedClock([page, guest], "SLOW", 20_000);
      await testInfo.attach(`repair-proof:${recovered}`, {
        body: "passed",
        contentType: "text/plain",
      });
    });
    await saveAndResume(page, guest, fixture);
  } catch (error) {
    await attachOperations(testInfo, fixture, page);
    throw error;
  } finally {
    await guestContext.close();
  }
});

test("a lost initial checkpoint reply still lets both players start", async ({
  page,
  newIsolatedContext,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "mobile-360px",
    "Checkpoint recovery does not depend on the layout.",
  );
  const fixture = crossplayFixture();
  await fixture.prepareCheckpoints();
  const otherContext = await newIsolatedContext({ ...testInfo.project.use });
  try {
    const guest = await otherContext.newPage();
    await Promise.all([
      fixture.install(page, "web"),
      fixture.install(guest, "web"),
    ]);
    fixture.dropNextSaveReply(page);
    await Promise.all([enter(page), enter(guest)]);
    await start(page, guest);
    expect(fixture.checkpoint()?.matchId).toBeTruthy();
    expect(
      fixture.operations.some(({ operation }) => operation === "room/unlock"),
    ).toBe(false);
  } catch (error) {
    await attachOperations(testInfo, fixture, page);
    throw error;
  } finally {
    await otherContext.close();
  }
});

test("the unified web lobby keeps the join and host controls visible", async ({
  page,
}, testInfo) => {
  await crossplayFixture().install(page, "web", { provider: "apple.com" });
  await enter(page);
  await expect(
    lobby(page).getByRole("button", { name: "Host a game" }),
  ).toBeInViewport();
  await expect(
    lobby(page).getByRole("textbox", { name: "Invite code" }),
  ).toBeInViewport();
  await expect(
    lobby(page).getByRole("button", { name: "Join", exact: true }),
  ).toBeDisabled();
  const code = lobby(page).getByRole("textbox", { name: "Invite code" });
  await code.fill("0123456789abcdefghij");
  await expect(
    lobby(page).getByRole("button", { name: "Join", exact: true }),
  ).toBeDisabled();
  await code.fill("a1b2z3");
  await expect(
    lobby(page).getByRole("button", { name: "Join", exact: true }),
  ).toBeEnabled();
  await code.clear();
  if (testInfo.project.name === "mobile-360px")
    await reviewScreenshot(lobby(page), {
      path: testInfo.outputPath("web-crossplay.png"),
      animations: "disabled",
    });
});

test("a copied web invite opens the join prompt and admits the guest directly", async ({
  page,
  newIsolatedContext,
}, info) => {
  const fixture = crossplayFixture();
  const guestContext = await newIsolatedContext({ ...info.project.use });
  try {
    const guest = await guestContext.newPage();
    await Promise.all([
      fixture.install(page, "web"),
      fixture.install(guest, "web", { provider: "apple.com" }),
    ]);
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await enter(page);
    await lobby(page).getByRole("button", { name: "Host a game" }).click();
    await expect(
      page.getByRole("heading", { name: "Co-op setup" }),
    ).toBeVisible();
    const code = page.getByRole("button", { name: "Copy code", exact: true });
    const share = page.getByRole("button", { name: "Copy link", exact: true });
    const shareRow = page.locator(".coopInviteCodeWithLink");
    await expect(shareRow).toContainText(/invite code/i);
    await expect(shareRow.getByRole("button")).toHaveCount(2);
    await expect(code).toBeInViewport();
    await expect(share).toBeInViewport();
    expect(
      await shareRow.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await reviewScreenshot(shareRow, {
      path: info.outputPath("host-invite-actions.png"),
      animations: "disabled",
    });
    await expect(code).toHaveClass(/MuiButton-outlined/);
    await expect(share).toHaveClass(/MuiButton-contained/);
    await share.click();
    const link = new URL(
      await page.evaluate(() => navigator.clipboard.readText()),
    );
    expect(link.origin).toBe("https://electrifygame.com");
    expect(link.pathname).toBe("/");
    await guest.goto(link.pathname + link.hash);
    await expect(lobby(guest)).toBeVisible();
    await expect(lobby(guest).getByRole("textbox")).toHaveCount(0);
    expect(
      await lobby(guest).evaluate((element) => element.outerHTML),
    ).not.toContain(link.hash.slice("#invite=".length));
    await expect(
      lobby(guest).getByRole("button", { name: "Host a game" }),
    ).toHaveCount(0);
    const join = lobby(guest).getByRole("button", {
      name: "Join",
      exact: true,
    });
    await expect(join).toBeEnabled();
    await reviewScreenshot(lobby(guest), {
      path: info.outputPath("guest-join-prompt.png"),
      animations: "disabled",
    });
    await join.click();
    await expect(
      guest.getByRole("heading", { name: "Co-op setup" }),
    ).toBeVisible();
    expect(fixture.seatId(guest)).toBeTruthy();
  } finally {
    await guestContext.close();
  }
});

test("offline desktop cannot start online play", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium" ||
      process.env.CROSSPLAY_WEB_ONLY === "1",
    "Offline desktop bridge coverage runs with the desktop renderer.",
  );
  await installSteamBridge(page, false);
  await enter(page);
  await expect(
    lobby(page).getByRole("button", { name: "Host a game" }),
  ).toBeDisabled();
});

test("Steam players with older rules can quit to update or play locally", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium" ||
      process.env.CROSSPLAY_WEB_ONLY === "1",
    "The update action uses the desktop bridge.",
  );
  await createCouchFixture(context, page);
  await page.route("https://electrifygame.com/package.json", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { multiplayerCompatibilityId: "coop-2-" + "b".repeat(64) },
    }),
  );
  await page.goto("/");
  await page.evaluate(() => {
    window.electrifyDesktop!.quit = async () => {
      document.body.dataset.steamQuitRequested = "true";
    };
  });
  await expect(localCoopEntry(page)).toBeVisible();
  await mainEntry(page).click();
  const update = page.getByRole("dialog", { name: "Update required" });
  await expect(
    update.getByText(/choose Local Co-op on the main menu/),
  ).toBeVisible();
  await expect(update.getByRole("button", { name: "Local Co-op" })).toHaveCount(
    0,
  );
  await update.getByRole("button", { name: "Quit to update" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-steam-quit-requested",
    "true",
  );
  await update.getByRole("button", { name: "Back", exact: true }).click();
  await expect(update).toHaveCount(0);
  await localCoopEntry(page).click();
  await expect(
    page.getByRole("heading", { name: "Co-op game", exact: true }),
  ).toBeVisible();
  const players = page.getByRole("group", { name: "Co-op players" });
  await expect(players.getByText("to join", { exact: false })).toHaveCount(2);
});

/** Reports the tab hidden or visible the way the browser does when the player changes desktop. */
async function setVisibility(page: Page, state: "hidden" | "visible") {
  await page.evaluate((next) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => next,
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => next === "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

test("a host who leaves the tab for 30 seconds keeps the match and its lease", async ({
  page,
  newIsolatedContext,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium",
    "Hiding a tab does not depend on the layout.",
  );
  const fixture = crossplayFixture();
  await fixture.prepareCheckpoints();
  const guestContext = await newIsolatedContext({ ...testInfo.project.use });
  try {
    const guest = await guestContext.newPage();
    await Promise.all([
      fixture.install(page, "web"),
      fixture.install(guest, "web"),
    ]);
    await Promise.all([enter(page), enter(guest)]);
    await start(page, guest);

    const hidden = fixture.operations.length;
    await setVisibility(page, "hidden");
    await page.waitForTimeout(30_000);
    await expect(clock(guest)).toHaveAttribute("data-active-speed", "SLOW");
    await setVisibility(page, "visible");
    // A full lease later, a host who stopped renewing on return would have lost the match.
    await page.waitForTimeout(16_000);

    const since = fixture.operations.slice(hidden);
    const states = since.filter(
      ({ page: from, operation }) =>
        from === page && operation === "room/state",
    );
    expect(states.length).toBeGreaterThan(0);
    expect(states.every(({ status }) => status === 200)).toBe(true);
    expect(states.at(-1)?.leaseRemainingMs).toBeGreaterThan(0);
    expect(since.map(({ operation }) => operation)).not.toContain(
      "room/reconnect",
    );
    for (const player of [page, guest]) {
      await expect(player.getByRole("dialog")).toHaveCount(0);
      await expect(clock(player)).toBeVisible();
    }
  } catch (error) {
    await attachOperations(testInfo, fixture, page);
    throw error;
  } finally {
    await guestContext.close();
  }
});

test("everyone away pauses the match and a returning host recovers an expired lease", async ({
  page,
  newIsolatedContext,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium",
    "Hiding a tab does not depend on the layout.",
  );
  const fixture = crossplayFixture();
  await fixture.prepareCheckpoints();
  const guestContext = await newIsolatedContext({ ...testInfo.project.use });
  try {
    const guest = await guestContext.newPage();
    await Promise.all([
      fixture.install(page, "web"),
      fixture.install(guest, "web"),
    ]);
    await Promise.all([enter(page), enter(guest)]);
    await start(page, guest);

    await setVisibility(page, "hidden");
    await setVisibility(guest, "hidden");
    for (const player of [page, guest]) {
      await expect(clock(player)).toHaveAttribute(
        "data-active-speed",
        "PAUSED",
      );
      await expect(clock(player)).toHaveAttribute(
        "data-themed-tooltip",
        /away/i,
      );
    }
    await setVisibility(guest, "visible");
    const before = fixture.checkpoint();
    fixture.expireHost();
    await expect
      .poll(() =>
        fixture.operations.some(
          (o) =>
            o.page === page &&
            o.operation === "room/state" &&
            o.leaseRemainingMs === 0,
        ),
      )
      .toBe(true);
    // The guest also loses its presence if the host sleeps through a full lease.
    await page.waitForTimeout(13_000);
    await setVisibility(page, "visible");
    await expect
      .poll(() =>
        fixture.operations.some(
          (o) =>
            o.page === page &&
            o.operation === "room/reconnect" &&
            o.status === 200,
        ),
      )
      .toBe(true);
    await expect
      .poll(() => {
        const restored = fixture.checkpoint();
        return restored && restored.epoch !== before?.epoch
          ? restored.matchId
          : undefined;
      })
      .toBe(before!.matchId);
    for (const player of [page, guest]) {
      await expect(player.getByRole("dialog")).toHaveCount(0);
      await expect(clock(player)).toHaveAttribute(
        "data-themed-tooltip",
        /Your selection: Paused/,
      );
      await clock(player)
        .getByRole("button", { name: "slow speed", exact: true })
        .click();
    }
    await settleSharedClock([page, guest], "SLOW", 20_000);
  } catch (error) {
    await attachOperations(testInfo, fixture, page);
    throw error;
  } finally {
    await guestContext.close();
  }
});

test("Standard co-op hides custom rules until the host chooses Custom", async ({
  page,
}, info) => {
  const fixture = crossplayFixture();
  await fixture.install(page, "web");
  if (info.project.name === "mobile-360px")
    await page.addInitScript(() =>
      localStorage.setItem("interfaceScale", "1.5"),
    );
  await enter(page);
  await lobby(page).getByRole("button", { name: "Host a game" }).click();
  const mode = page.getByRole("group", { name: "Game mode" });
  const standard = mode.getByRole("button", { name: "Standard" });
  const custom = mode.getByRole("button", { name: "Custom" });
  await expect(standard).toHaveAttribute("aria-pressed", "true", {
    timeout: 60_000,
  });
  await expect(custom).toBeEnabled();
  expect(
    await mode.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(
    page.getByRole("combobox", { name: "Starting year" }),
  ).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Starting grid" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("region", { name: "Co-op high scores" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Custom games don’t count toward high scores or achievements.",
    ),
  ).toHaveCount(0);
  const settings = page.locator(".scrollable").filter({ has: mode });
  await reviewScreenshot(settings, {
    path: info.outputPath("standard-coop.png"),
    animations: "disabled",
    scale: "css",
  });
  await custom.click();
  await expect(
    page.getByText(
      "Custom games don’t count toward high scores or achievements.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Co-op high scores" }),
  ).toHaveCount(0);
  if (!info.project.use.hasTouch) await expect(custom).toBeFocused();
  await expect(
    page.getByRole("combobox", { name: "Starting year" }),
  ).toBeVisible();
  const grid = page.getByRole("group", { name: "Starting grid" });
  await grid.getByRole("button", { name: "Regional blend" }).click();
  await expect(
    grid.getByRole("button", { name: "Regional blend" }),
  ).toHaveAttribute("aria-pressed", "true");
  await reviewScreenshot(settings, {
    path: info.outputPath("custom-coop.png"),
    animations: "disabled",
    scale: "css",
  });
  await standard.click();
  await expect(grid).toHaveCount(0);
  await custom.click();
  await expect(
    grid.getByRole("button", { name: "Regional blend" }),
  ).toHaveAttribute("aria-pressed", "true");
});
