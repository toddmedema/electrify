import type { Page } from "@playwright/test";

/**
 * The header's notice and risk warnings wait for the forecast worker, so they land after the map
 * is already up. Holding that reply gives a settled "before" to compare the arrival against.
 */
export async function holdTopBarForecast(page: Page) {
  await page.addInitScript(() => {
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

export async function releaseTopBarForecast(page: Page) {
  await page.evaluate(() =>
    (
      window as unknown as { releaseTopBarForecast: () => void }
    ).releaseTopBarForecast(),
  );
}
