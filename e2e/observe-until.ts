import { expect } from "@playwright/test";

export async function observeUntil(
  visible: Promise<void>,
  observe: () => Promise<unknown>,
  isVisible: () => Promise<boolean>,
) {
  await Promise.all([
    visible,
    expect
      .poll(
        async () => {
          if (await isVisible()) return true;
          await observe();
          return false;
        },
        { timeout: 120000 },
      )
      .toBe(true),
  ]);
}
