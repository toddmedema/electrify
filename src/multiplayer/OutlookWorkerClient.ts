export function createCoopOutlookWorker(): Worker {
  return new Worker(
    new URL("../workers/CoopOutlook.worker.ts", import.meta.url),
  );
}
