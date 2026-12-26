import {
  Browser,
  BrowserContext,
  type Page,
  Request,
  test as base,
} from "@playwright/test";
import { isolateFirebase } from "./firebase-isolation";
import { loadPhysicalWaterFromDisk } from "../src/testing/PhysicalWater";

export * from "@playwright/test";

/** Use the map fallback when a test measures UI independently of WebGL drawing. */
export async function enableMapFallback(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      contextId: string,
      options?: unknown,
    ) {
      if (contextId === "webgl2") return null;
      return getContext.call(this, contextId, options);
    } as typeof getContext;
  });
}

/** Tests must never report usage to the production Analytics stream. Page routes can supply
 * a local Google tag stub when a spec needs observable analytics behavior. */
async function isolateAnalytics(context: BrowserContext): Promise<void> {
  await context.route(
    /^https:\/\/(?:[^/]+\.)?(?:googletagmanager|google-analytics)\.com\//,
    (route) => route.abort(),
  );
}

/** Emulate a production visit only where the spec intercepts the Google tag. */
export async function emulateAnalyticsOrigin(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "origin", {
      value: "https://electrifygame.com",
    });
    Object.defineProperty(navigator, "webdriver", { value: false });
  });
}

export type NewIsolatedContext = Browser["newContext"];

export const test = base.extend<
  {
    showCloudSaveInvitation: boolean;
    cloudSaveInvitationSetup: void;
    networkDiagnostics: void;
    newIsolatedContext: NewIsolatedContext;
  },
  { regionalWater: void }
>({
  // Geometry helpers also run in the Playwright worker, outside the page's bootstrap.
  regionalWater: [
    async ({}, use) => {
      loadPhysicalWaterFromDisk();
      await use();
    },
    { auto: true, scope: "worker" },
  ],
  showCloudSaveInvitation: [false, { option: true }],
  newIsolatedContext: [
    async ({ browser, context }, use) => {
      const checks: (() => void)[] = [];
      const isolate = async (target: BrowserContext) => {
        await isolateAnalytics(target);
        // Fixture builds can differ from the live Steam release. The update
        // journey supplies its own published version with a page route.
        await target.route("https://electrifygame.com/package.json", (route) =>
          route.fulfill({
            status: 404,
            headers: { "Access-Control-Allow-Origin": "*" },
          }),
        );
        checks.push(await isolateFirebase(target));
      };
      await isolate(context);
      await use(async (options) => {
        const additional = await browser.newContext(options);
        await isolate(additional);
        return additional;
      });
      for (const check of checks) check();
    },
    { auto: true },
  ],
  networkDiagnostics: [
    async ({ context, baseURL }, use, info) => {
      const failures: string[] = [];
      const record = (request: Request) => {
        const url = new URL(request.url());
        const error = request.failure()?.errorText;
        // Aborted requests are normal during navigation; deliberate offline/error
        // tests also keep their expected status. Print transport evidence only on failure.
        if (
          baseURL &&
          url.origin === new URL(baseURL).origin &&
          error &&
          error !== "net::ERR_ABORTED"
        )
          failures.push(
            `Network failure: ${request.method()} ${url.pathname} (${request.resourceType()}): ${error}`,
          );
      };
      context.on("requestfailed", record);
      await use();
      context.off("requestfailed", record);
      if (info.status !== info.expectedStatus && failures.length) {
        const evidence = [...new Set(failures)].join("\n");
        console.error(evidence);
        await info.attach("network-failures", {
          body: evidence,
          contentType: "text/plain",
        });
      }
    },
    { auto: true },
  ],
  cloudSaveInvitationSetup: [
    async ({ context, showCloudSaveInvitation }, use) => {
      if (!showCloudSaveInvitation) {
        await context.addInitScript(() => {
          let deviceStorage: Storage;
          try {
            deviceStorage = window.localStorage;
          } catch {
            return;
          }
          const markSeen = () => {
            try {
              deviceStorage.setItem("electrify-cloud-save-prompt-seen", "true");
            } catch {
              // Storage-failure tests must still exercise the unavailable storage.
            }
          };
          const clear = Storage.prototype.clear;
          Storage.prototype.clear = function () {
            clear.call(this);
            if (this === deviceStorage) markSeen();
          };
          // Specs reset preferences in their own init scripts. Preserve only this
          // unrelated invitation marker, regardless of init-script execution order.
          markSeen();
        });
      }
      await use();
    },
    { auto: true },
  ],
});

/** Let a targeted page route hold or fail the actual weather response even after offline installation. */
export const weatherRequestTest = test.extend({ serviceWorkers: "block" });
