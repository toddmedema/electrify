import { downloadJson } from "../helpers/DownloadJson";
import { getScenario } from "../data/Scenarios";
import { browserCheckpoints } from "./BrowserCheckpoints";
import { CrossplayApiError, type CrossplayApi } from "./CrossplayApi";
import type {
  CheckpointStore,
  SharedSaveLibrary,
  WireMessage,
} from "./SessionTransport";
import type { World } from "./Types";
import { encodeWire } from "./WireJson";
import type { EncodedSnapshot, SnapshotJob } from "./SnapshotCodec";

const ONLINE_AUTOSAVE_MS = 30_000;
const TRANSFER_KINDS = new Set(["baseline", "scenario"]);

interface TransferPeer {
  roomId: string;
  to: string;
  epoch: string;
  generation: string;
}

let queuedSnapshots = 0;
let snapshotQueue: Promise<unknown> = Promise.resolve();

async function runSnapshot(job: SnapshotJob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { createSnapshotWorker } = await import("./WorkerClient");
  signal?.throwIfAborted();
  const worker = createSnapshotWorker();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      abort = () => reject(new Error("Multiplayer transfer cancelled."));
      signal?.addEventListener("abort", abort, { once: true });
      deadline = setTimeout(
        () => reject(new Error("Multiplayer transfer took too long.")),
        5_000,
      );
      worker.onmessage = ({ data }) => {
        if (data.ok) resolve(data.value);
        else reject(new Error("Invalid multiplayer transfer."));
      };
      worker.onerror = () =>
        reject(new Error("Multiplayer transfer worker stopped."));
      worker.postMessage(job);
    });
  } finally {
    clearTimeout(deadline);
    if (abort) signal?.removeEventListener("abort", abort);
    worker.terminate();
  }
}

function queueSnapshot(job: SnapshotJob, signal?: AbortSignal) {
  if (queuedSnapshots >= 8)
    throw new Error("Multiplayer transfer capacity was reached.");
  queuedSnapshots++;
  const scheduled = snapshotQueue
    .then(() => runSnapshot(job, signal))
    .finally(() => queuedSnapshots--);
  snapshotQueue = scheduled.catch(() => undefined);
  return scheduled;
}

const encodeSnapshot = (value: unknown, signal?: AbortSignal) =>
  queueSnapshot({ kind: "encode", value }, signal) as Promise<EncodedSnapshot>;

const decodeSnapshot = (value: EncodedSnapshot, signal?: AbortSignal) =>
  queueSnapshot({ kind: "decode", value }, signal);

export async function storeTransfer(
  api: CrossplayApi,
  peer: TransferPeer,
  payload: WireMessage,
  signal: AbortSignal,
) {
  if (!TRANSFER_KINDS.has(payload.kind))
    throw new Error("Unsupported multiplayer transfer.");
  const { reference } = await api.request<{ reference: string }>(
    "transfer/put",
    {
      ...peer,
      ...(await encodeSnapshot(payload, signal)),
    },
    { signal },
  );
  return reference;
}

export async function readTransfer(
  api: CrossplayApi,
  peer: TransferPeer,
  reference: string,
  signal: AbortSignal,
) {
  const result = await api.request<EncodedSnapshot>(
    "transfer/get",
    {
      ...peer,
      reference,
    },
    { signal },
  );
  const payload = (await decodeSnapshot(result, signal)) as WireMessage;
  if (!payload || !TRANSFER_KINDS.has(payload.kind))
    throw new Error("Invalid multiplayer transfer.");
  return payload;
}

export function onlineCheckpoints(
  api: CrossplayApi,
  scope: () => { roomId?: string; seatId?: string },
  saved: (timestamp: number) => void,
  checkStartupHead: (checkpoint: {
    roomId: string;
    seatId: string;
    epoch: string;
    digest: string;
  }) => Promise<"confirmed" | "missing" | undefined>,
): CheckpointStore {
  let localWrite:
    | (Pick<World, "matchId" | "revision" | "epoch"> & { seatId: string })
    | undefined;
  let published:
    { roomId: string; epoch: string; revision: number; at: number } | undefined;
  const list = async (sync: boolean): Promise<SharedSaveLibrary> => {
    if (!sync) return { slots: [], cloudState: "ready" };
    const { slots } = await api.request<Pick<SharedSaveLibrary, "slots">>(
      "room/list",
      {},
      { userAction: true },
    );
    return { slots, cloudState: "ready" };
  };
  return {
    async list(sync) {
      return list(sync);
    },
    async read(id) {
      const roomId = id ?? scope().roomId;
      if (!roomId) return null;
      const result = await api.request<EncodedSnapshot>("save/read", {
        roomId,
      });
      return (await decodeSnapshot(result)) as World;
    },
    async export() {
      const { roomId, seatId } = scope();
      if (!roomId)
        throw new Error("There is no multiplayer campaign to export.");
      let world: unknown;
      let filename = "electrify-multiplayer-campaign.json";
      try {
        world = await decodeSnapshot(
          await api.request<EncodedSnapshot>("save/download", {
            roomId,
          }),
        );
      } catch (error) {
        const local = seatId
          ? await browserCheckpoints(seatId)
              .read()
              .catch(() => null)
          : null;
        if (!local || scope().roomId !== roomId || scope().seatId !== seatId)
          throw error;
        if (
          !window.confirm(
            "The confirmed online save could not be downloaded. Download this device’s checkpoint instead? It may be older.",
          )
        )
          return;
        world = local;
        filename = "electrify-multiplayer-device-checkpoint.json";
      }
      downloadJson(filename, {
        format: "electrify-multiplayer",
        world: JSON.parse(encodeWire(world)),
      });
    },
    async remove(id) {
      await api.request("room/withdraw", { roomId: id });
      return list(true);
    },
    async write(world, source, explicit = false, isStartupCurrent) {
      const { roomId, seatId } = scope();
      if (!roomId || !seatId)
        throw new Error("Multiplayer room is no longer active.");
      try {
        const cache = browserCheckpoints(seatId);
        const superseded =
          source &&
          localWrite?.seatId === seatId &&
          localWrite.matchId === source.matchId &&
          localWrite.epoch === source.epoch &&
          localWrite.revision >= source.revision
            ? localWrite
            : source;
        await cache.write(world, superseded);
        localWrite = {
          seatId,
          matchId: world.matchId,
          epoch: world.epoch,
          revision: world.revision,
        };
        const current = scope();
        if (current.roomId === roomId && current.seatId === seatId)
          saved(Date.now());
      } catch {
        // Durable saves still work with an unavailable or full local store.
      }
      if (
        !explicit &&
        published?.roomId === roomId &&
        published.epoch === world.epoch &&
        (published.revision === world.revision ||
          performance.now() - published.at < ONLINE_AUTOSAVE_MS)
      )
        return;
      const name = getScenario(
        world.spec.scenarioId,
        world.spec.customScenario,
      )?.name;
      const body = {
        roomId,
        ...(await encodeSnapshot(world)),
        explicit,
        ...(name && { name: name.slice(0, 72) }),
      };
      const stillStarting = () => {
        const current = scope();
        return (
          isStartupCurrent?.() &&
          current.roomId === roomId &&
          current.seatId === seatId
        );
      };
      if (isStartupCurrent && !stillStarting())
        throw new CrossplayApiError("authority_changed");

      try {
        await api.request("save/publish", body);
      } catch (error) {
        if (
          !(error instanceof CrossplayApiError) ||
          error.code !== "unavailable" ||
          !stillStarting()
        )
          throw error;

        const startupHead = async () => {
          const checkpoint = {
            roomId,
            seatId,
            epoch: world.epoch,
            digest: body.digest,
          };
          for (let attempt = 0; attempt < 2 && stillStarting(); attempt++) {
            try {
              const head = await checkStartupHead(checkpoint);
              return stillStarting() ? head : undefined;
            } catch (readError) {
              if (
                !(readError instanceof CrossplayApiError) ||
                readError.code !== "unavailable"
              )
                return;
            }
          }
        };

        // The server may have committed before the response was lost. Retry
        // the exact payload only if the current host has no head in this epoch.
        const head = await startupHead();
        if (head === "missing" && stillStarting()) {
          try {
            await api.request("save/publish", body);
          } catch (retryError) {
            if ((await startupHead()) !== "confirmed") throw retryError;
          }
        } else if (head !== "confirmed") throw error;
      }
      published = {
        roomId,
        epoch: world.epoch,
        revision: world.revision,
        at: performance.now(),
      };
    },
  };
}
