import type { Locator } from "@playwright/test";
import { openMapProjectCatalogue, setMapProjectCapacity } from "./layout";
import { TUTORIALS } from "../src/data/Scenarios";
import { emptyRecord, mergeRecords } from "../src/achievements/Progress";
import { expect, type Page } from "./fixtures";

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
  await page.getByRole("button", { name: "Tutorials", exact: true }).click();
  await expect(page.locator(".tutorialHud")).toBeVisible();
}

export const tutorialMap = (page: Page) =>
  page.getByRole("region", { name: "Territory map workspace", exact: true });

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
  const fleet = page.getByRole("button", { name: "Fleet", exact: true });
  await expect(fleet).toHaveAttribute("aria-expanded", "false");
  await fleet.click();
  await expect(page.locator("#chartSupplyDemand")).toBeVisible();
}

export async function readTutorialSupplyChart(page: Page) {
  await openTutorialFleet(page);
  await page.locator("#chartSupplyDemand").click();
  await expect(
    page.getByRole("button", { name: "slow speed", exact: true }),
  ).toBeVisible();
}

export async function reachableTutorialTile(page: Page, tiles: Locator) {
  const reachableSite = () =>
    tiles.evaluateAll((elements) => {
      const reachable = elements.filter((node) => {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return node.contains(hit);
      });
      const preferred = reachable.find(
        (node) => node.getAttribute("data-terrain") === "plains",
      );
      return (preferred ?? reachable[0])?.getAttribute("data-map-target") ?? "";
    });
  await expect.poll(reachableSite).not.toBe("");
  return tutorialMap(page).locator(
    `[data-map-target="${await reachableSite()}"]`,
  );
}

export async function buildTutorialProject(
  page: Page,
  name: string,
  {
    storage = false,
    size,
    openMap,
    paymentCue,
    siteCue,
  }: {
    storage?: boolean;
    size?: string;
    openMap?: Locator;
    paymentCue?: "visible" | "absent";
    siteCue?: "visible" | "absent";
  } = {},
) {
  const catalogue = await openMapProjectCatalogue(page, openMap);
  const desktop = await catalogue
    .and(page.locator(".desktopBuildRail"))
    .isVisible();
  if (!desktop && storage) {
    await catalogue.getByRole("tab", { name: "Storage", exact: true }).click();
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
  if (paymentCue === "visible") {
    const picker = map.locator(".tileWorkspaceProject");
    await expect(picker.getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(
      picker.getByRole("button", { name: "Close project" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(
      picker.getByText("Choose a highlighted site.", { exact: true }),
    ).toBeInViewport({ ratio: 1 });
  }
  if (touch) await (await reachableTutorialTile(page, sites)).tap();
  else {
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
