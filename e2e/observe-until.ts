/** Keep consenting to fresh baselines while the host assertion owns the deadline. */
export async function observeUntil(
  visible: Promise<void>,
  observe: () => Promise<unknown>,
) {
  let stopped = false;
  let wake: (() => void) | undefined;
  const delay = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 250);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  const watching = (async () => {
    while (!stopped) {
      await observe();
      if (stopped) return;
      await delay();
    }
  })();
  try {
    await Promise.race([visible, watching]);
  } finally {
    stopped = true;
    wake?.();
    // Don't leave clicks running or lose a late clock assertion.
    await watching;
  }
}
