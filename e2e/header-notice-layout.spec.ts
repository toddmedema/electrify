import { expect, test, type Page } from "./fixtures";
import { editSavedGame, readSavedGame } from "./save-fixture";

/**
 * The header's notice and risk warnings wait for the forecast worker, so they land after the map
 * is already up. Holding that reply gives a settled "before" to compare the arrival against.
 */
async function holdTopBarForecast(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("audioEnabled", "false");
    let released = false;
    const held: (() => void)[] = [];
    Object.assign(window, {
      releaseTopBarForecast: () => {
        released = true;
        held.splice(0).forEach((deliver) => deliver());
      },
    });
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private readonly topBar = new Set<number>();
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        // Registered first, so it runs before the app's onmessage handler.
        this.addEventListener("message", (event) => {
          if (released || !this.topBar.has(event.data.requestId)) return;
          event.stopImmediatePropagation();
          held.push(() =>
            this.dispatchEvent(
              new MessageEvent("message", { data: event.data }),
            ),
          );
        });
      }
      postMessage(message: { scope?: string; requestId: number }) {
        if (message.scope === "top-bar") this.topBar.add(message.requestId);
        super.postMessage(message);
      }
    };
  });
}

const header = (page: Page) => page.locator("#appbar");

async function headerLayout(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return header(page).evaluate((bar) => {
    const goal = bar.querySelector(".missionSummaryHeadline")!;
    return {
      height: bar.getBoundingClientRect().height,
      goalHeight: bar.querySelector(".missionTerm")!.getBoundingClientRect()
        .height,
      goalTruncated: goal.scrollWidth > goal.clientWidth,
    };
  });
}

async function expectStableArrival(page: Page, arrival: RegExp) {
  await expect(header(page).locator(".missionTerm")).toBeVisible();
  await expect(header(page)).not.toContainText(arrival);
  const before = await headerLayout(page);
  expect(before.goalTruncated).toBe(false);
  await page.evaluate(() =>
    (
      window as unknown as { releaseTopBarForecast: () => void }
    ).releaseTopBarForecast(),
  );
  await expect(header(page)).toContainText(arrival);
  expect(await headerLayout(page)).toEqual(before);
  // Leave room for the first letters of the event after its prefix, or
  // the word Cash on a warning, even with an ellipsis at the end.
  const label = header(page).locator(".missionRiskText");
  expect(
    await label.evaluate((el) => {
      const range = document.createRange();
      const text = el.firstChild!;
      const start =
        text.textContent!.match(/^(Upcoming|Next): /)?.[0].length ?? 0;
      range.setStart(text, 0);
      range.setEnd(text, start + 4);
      return el.clientWidth >= range.getBoundingClientRect().width;
    }),
  ).toBe(true);
}

/** The phone projects run their own size; one desktop project walks the wider layouts. */
function headerSizes(page: Page, project: string) {
  if (project.startsWith("mobile-")) return [page.viewportSize()!];
  return [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
    { width: 1120, height: 800 },
    { width: 768, height: 1024 },
    { width: 600, height: 900 },
  ];
}

test.beforeEach(({}, info) => {
  test.skip(
    !/^(mobile-|desktop-chromium)/.test(info.project.name),
    "One desktop project covers the wider header layouts",
  );
});

test("the header keeps its height when the upcoming notice arrives @phone @minimum-phone", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await holdTopBarForecast(page);
  for (const size of headerSizes(page, info.project.name)) {
    await test.step(`${size.width}x${size.height}`, async () => {
      await page.setViewportSize(size);
      await page.goto("/?scenario=116");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      await page.getByRole("button", { name: "pause", exact: true }).click();
      await expectStableArrival(page, /Upcoming:|Next:/);
    });
  }
});

test("the header keeps its height when a cash warning arrives @phone @minimum-phone", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await holdTopBarForecast(page);
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect.poll(async () => Boolean(await readSavedGame(page))).toBe(true);
  // Loan payments far above revenue put the cash runway a few months out.
  await editSavedGame(page, (save) => {
    save.game.speed = "PAUSED";
    for (const facility of save.game.facilities) {
      facility.loanAmountLeft = 2e9;
      facility.loanMonthlyPayment = 1e7;
    }
  });
  for (const size of headerSizes(page, info.project.name)) {
    await test.step(`${size.width}x${size.height}`, async () => {
      await page.setViewportSize(size);
      await page.reload();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expectStableArrival(page, /Cash out in/);
    });
  }
});
