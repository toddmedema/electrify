import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DesktopSaveStore } from "../electron/storage.cjs";
import { SteamService } from "../electron/steam.cjs";
import { CloudSaveSync } from "./CloudSaveSync";
import { deserialize, serialize } from "v8";
import { webcrypto } from "crypto";
import { DesktopBridge } from "./Desktop";
import {
  DesktopCloudRecord,
  DesktopSaveLibrary,
  DesktopSaveTransport,
  mergeDesktopLibraries,
  parseDesktopLibrary,
} from "./DesktopSaveTransport";
import { SaveRepository } from "./SaveRepository";
import { parseSave, serializeSave } from "./SaveGame";
import { encodeSaveFile } from "./SaveFile";
import { fakeSaveGame } from "./testing/SaveTestHelpers";

if (typeof structuredClone === "undefined")
  Object.defineProperty(globalThis, "structuredClone", {
    configurable: true,
    value: <T>(value: T): T => deserialize(serialize(value)),
  });
Object.defineProperty(globalThis, "crypto", {
  configurable: true,
  value: webcrypto,
});
const id = "a".repeat(32);
const v1 = "1".repeat(32);
const v2 = "2".repeat(32);
const v3 = "3".repeat(32);

function nativeBridge(local: DesktopSaveLibrary | null = null) {
  return {
    readSaveLibrary: jest.fn().mockResolvedValue({
      local,
      cloud: null,
      cloudCopies: [],
      cloudState: "ready",
    }),
    writeSaveLibrary: jest.fn().mockResolvedValue({ cloudState: "ready" }),
  } as unknown as DesktopBridge;
}
const repositories: SaveRepository[] = [];
function repository(): SaveRepository {
  const result = new SaveRepository(parseSave, {
    databaseName: `desktop-test-${Math.random()}`,
  });
  repositories.push(result);
  return result;
}
afterEach(() => {
  repositories.splice(0).forEach((entry) => entry.close());
});
async function cloudRecord(
  version = v1,
  ancestors: string[] = [],
): Promise<DesktopCloudRecord> {
  const record = await repository().create({
    id,
    name: "My game",
    scenarioName: "Game",
    save: serializeSave(fakeSaveGame()),
  });
  return {
    head: {
      id,
      version,
      ancestors,
      deleted: false,
      chunks: [],
      metadata: record.metadata,
    },
    file: encodeSaveFile({
      name: record.metadata.name,
      status: record.metadata.status,
      save: record.save,
    }),
  };
}
function library(records: DesktopCloudRecord[]): DesktopSaveLibrary {
  return { version: 1, records };
}

it("keeps both divergent device versions under stable identities, and ignores causal ancestors", async () => {
  const first = await cloudRecord(v1);
  const second = {
    ...first,
    head: { ...first.head, version: v2, ancestors: [v1] },
    file: { different: true },
  };
  const third = {
    ...first,
    head: { ...first.head, version: v3, ancestors: [v1] },
    file: { third: true },
  };
  const merged = mergeDesktopLibraries([
    library([first]),
    library([second]),
    library([third]),
  ]);
  expect(merged.map((entry) => entry.head.id).sort()).toEqual([id, v2].sort());
  const retried = mergeDesktopLibraries([
    library(merged),
    library([first]),
    library([second]),
    library([third]),
  ]);
  expect(retried.map((entry) => entry.head.id).sort()).toEqual([id, v2].sort());
});

it("unions losing branches' ancestry so stale replicas cannot resurrect on the next merge", async () => {
  const original = await cloudRecord(v1);
  const two = {
    ...original,
    head: { ...original.head, version: v2, ancestors: [v1] },
  };
  const three = {
    ...original,
    head: { ...original.head, version: v3, ancestors: [v1] },
  };
  const four = {
    ...original,
    head: { ...original.head, version: "4".repeat(32), ancestors: [v1, v2] },
    file: { four: true },
  };
  const five = {
    ...original,
    head: { ...original.head, version: "5".repeat(32), ancestors: [v1, v3] },
    file: { five: true },
  };
  const merged = mergeDesktopLibraries([library([four]), library([five])]);
  expect(merged.find((entry) => entry.head.id === id)?.head.ancestors).toEqual(
    expect.arrayContaining([v1, v2, v3, "4".repeat(32)]),
  );
  expect(
    mergeDesktopLibraries([library(merged), library([two]), library([three])]),
  ).toHaveLength(2);
});

it("keeps a deletion as the original identity while retaining concurrent progress as a branch", async () => {
  const original = await cloudRecord(v2, [v1]);
  const deletion = {
    head: { id, version: v3, ancestors: [v1], deleted: true, chunks: [] },
  };
  const merged = mergeDesktopLibraries([
    library([original]),
    library([deletion]),
  ]);
  expect(merged.find((entry) => entry.head.id === id)?.head.deleted).toBe(true);
  expect(merged.find((entry) => entry.head.id === v2)?.file).toEqual(
    original.file,
  );
});

it("keeps one playable device copy when Steam retains its exact version beside a backup removal", async () => {
  const uid = "steam:1";
  const local = repository();
  const original = await cloudRecord(v2, [v1]);
  const desktop = nativeBridge(library([original]));
  const transport = new DesktopSaveTransport(desktop, local);
  const sync = new CloudSaveSync(local, transport);
  await sync.sync(uid);
  const before = await local.readRaw(id);
  const marker = {
    id,
    version: v3,
    ancestors: [v1],
    deleted: true,
    backupOnly: true,
    chunks: [],
  };
  jest.mocked(desktop.readSaveLibrary).mockResolvedValue({
    local: library([original]),
    cloud: null,
    cloudCopies: [library([{ head: marker }])],
    cloudState: "ready",
  });
  const checkCopy = async (device: SaveRepository, client: CloudSaveSync) => {
    expect(await client.sync(uid)).toMatchObject({
      failed: false,
      deferred: false,
    });
    expect((await device.list()).map((entry) => entry.id)).toEqual([id]);
    expect(await device.readRaw(id)).toEqual(before);
    expect((await device.read(id)).metadata.name).toBe("My game");
  };
  await checkCopy(local, sync);
  await checkCopy(local, sync);
  await transport.checkpoint(uid);
  const mirror = await transport.library();
  expect(mirror.records.map(({ head }) => head.id)).toEqual([id, v2]);
  const restarted = repository();
  await restarted.restoreBackup(mirror.repository!);
  const resumed = new CloudSaveSync(
    restarted,
    new DesktopSaveTransport(nativeBridge(mirror), restarted),
  );
  await checkCopy(restarted, resumed);

  // A subsequent explicit deletion must not bring the same branch straight back.
  await restarted.delete(id);
  await resumed.sync(uid);
  expect(await restarted.list()).toEqual([]);
});

it("restores retained Steam progress when the device owns a different version", async () => {
  const uid = "steam:1";
  const local = repository();
  await new CloudSaveSync(
    local,
    new DesktopSaveTransport(
      nativeBridge(library([await cloudRecord(v1)])),
      local,
    ),
  ).sync(uid);
  const before = await local.readRaw(id);
  const marker = {
    id,
    version: v3,
    ancestors: [v1],
    deleted: true,
    backupOnly: true,
    chunks: [],
  };
  const merged = mergeDesktopLibraries([
    library([await cloudRecord(v2, [v1])]),
    library([{ head: marker }]),
  ]);
  await new CloudSaveSync(
    local,
    new DesktopSaveTransport(nativeBridge(library(merged)), local),
  ).sync(uid);
  expect(await local.readRaw(id)).toEqual(before);
  expect((await local.read(v2)).metadata.cloud?.version).toBe(v2);
});

it("merges concurrent Steam game deletions without broadening the backup marker", () => {
  const removed = (version: string, target: string) =>
    library([
      {
        head: {
          id,
          version,
          deleted: true,
          backupOnly: true,
          deleteVersions: [target],
          chunks: [],
        },
      },
    ]);
  const left = removed("4".repeat(32), v1);
  const right = removed("5".repeat(32), v2);
  const offline = library([
    { head: { id, version: "6".repeat(32), deleted: true, chunks: [] } },
  ]);
  const merged = mergeDesktopLibraries([left, right, offline]);
  expect(merged).toHaveLength(1);
  expect(merged[0].head).toMatchObject({
    backupOnly: true,
    deleteVersions: expect.arrayContaining([v1, v2]),
  });
  const repeated = mergeDesktopLibraries([
    library(merged),
    left,
    right,
    offline,
  ]);
  expect(repeated[0].head).toMatchObject({
    backupOnly: true,
    deleteVersions: expect.arrayContaining([v1, v2]),
  });
});

it.each(["sync", "checkpoint"])(
  "retains a settled ordinary deletion through a concurrent backup removal (%s first)",
  async (first) => {
    const uid = "steam:1";
    const original = library([await cloudRecord(v1)]);
    const source = repository();
    const desktop = nativeBridge(original);
    const transport = new DesktopSaveTransport(desktop, source);
    const sync = new CloudSaveSync(source, transport);
    await sync.sync(uid);
    await source.delete(id);
    if (first === "checkpoint") {
      await transport.checkpoint(uid, true);
      jest.mocked(desktop.readSaveLibrary).mockResolvedValue({
        local: await transport.library(),
        cloud: null,
        cloudCopies: [original],
        cloudState: "ready",
      });
    }
    await sync.sync(uid);
    expect(await source.pendingCloudDeletes(uid)).toEqual([]);
    await transport.checkpoint(uid);
    const settled = parseDesktopLibrary(
      JSON.parse(JSON.stringify(await transport.library())),
    );
    await verifyScopedReplay(settled, original);
  },
);

async function verifyScopedReplay(
  settled: DesktopSaveLibrary,
  original: DesktopSaveLibrary,
) {
  const uid = "steam:1";
  const stale = library([{ head: settled.records[0].head }]);
  const scoped = library([
    {
      head: {
        id,
        version: v3,
        deleted: true,
        backupOnly: true,
        ancestors: [v1, v2],
        chunks: [],
      },
    },
  ]);
  const ordinary = library(mergeDesktopLibraries([settled, stale]));
  for (const order of [
    [ordinary, scoped],
    [scoped, ordinary],
  ]) {
    const merged = library(mergeDesktopLibraries(order));
    const replayed = mergeDesktopLibraries([merged, scoped, stale]);
    expect(replayed).toMatchObject([
      { head: { backupOnly: true, deleteVersions: [v1] } },
    ]);
    expect(replayed[0]).not.toHaveProperty("linkedVersions");
  }
  const reloaded = parseDesktopLibrary(
    JSON.parse(
      JSON.stringify(library(mergeDesktopLibraries([ordinary, scoped]))),
    ),
  );
  for (const mode of [
    "clean",
    "dirty",
    "divergent",
    "unverified",
    "leased",
    "other account",
  ]) {
    const local = repository();
    const owner = mode === "other account" ? "steam:2" : uid;
    const initial =
      mode === "divergent" ? library([await cloudRecord(v2)]) : original;
    await new CloudSaveSync(
      local,
      new DesktopSaveTransport(nativeBridge(initial), local),
    ).sync(owner);
    if (mode === "dirty") await local.rename(id, "Edited");
    if (mode === "unverified") {
      await local.bindCloud(id, uid, v3);
      await local.bindCloud(id, uid, id);
    }
    const lease =
      mode === "leased"
        ? (await local.prepareResume(id, "playing")).lease
        : undefined;
    const before = await local.readRaw(id);
    await new CloudSaveSync(
      local,
      new DesktopSaveTransport(nativeBridge(reloaded), local),
    ).sync(owner);
    const retained = (await local.list()).map((entry) => entry.id);
    expect(retained).toEqual(mode === "clean" ? [] : [id]);
    if (lease) await local.release(lease);
    expect(
      await Promise.all(
        retained.map(async (saveId) => (await local.readRaw(saveId)).payload),
      ),
    ).toEqual(mode === "clean" ? [] : [before.payload]);
  }
}

it("rejects invalid ordinary deletion evidence and unscoped Steam targets", () => {
  const head = { id, version: v2, deleted: true, ancestors: [v1], chunks: [] };
  const valid = { head, deletionUid: "steam:1", linkedVersions: [v1] };
  for (const invalid of [
    { ...valid, deletionUid: undefined },
    { ...valid, deletionUid: false },
    { ...valid, linkedVersions: [] },
    { ...valid, linkedVersions: [v3] },
    { ...valid, linkedVersions: ["bad"] },
    { ...valid, head: { ...head, backupOnly: true } },
    { ...valid, head: { ...head, deleted: false } },
    { head: { ...head, deleteVersions: [v1] } },
    { head: { ...head, backupOnly: false, deleteVersions: [v1] } },
  ])
    expect(() =>
      parseDesktopLibrary({ version: 1, records: [invalid] }),
    ).toThrow("invalid backup");
  expect(parseDesktopLibrary({ version: 1, records: [valid] }).records).toEqual(
    [valid],
  );
});

it("rejects Steam deletion targets without a literal backup-only scope", () => {
  expect(() =>
    parseDesktopLibrary({
      version: 1,
      records: [
        {
          head: {
            id,
            version: v2,
            deleted: true,
            backupOnly: "true",
            deleteVersions: [v1],
            chunks: [],
          },
        },
      ],
    }),
  ).toThrow("invalid backup");
});

it("keeps a scoped Steam marker when a retained game is edited, checkpointed and deleted before quit", async () => {
  const uid = "steam:1";
  const source = repository();
  const other = repository();
  for (const [local, version] of [
    [source, v1],
    [other, v2],
  ] as const) {
    await new CloudSaveSync(
      local,
      new DesktopSaveTransport(
        nativeBridge(library([await cloudRecord(version)])),
        local,
      ),
    ).sync(uid);
  }
  const before = await other.readRaw(id);
  const marker = {
    id,
    version: v3,
    deleted: true,
    backupOnly: true,
    chunks: [],
    ancestors: [v1, v2],
  };
  const desktop = nativeBridge(library([{ head: marker }]));
  const transport = new DesktopSaveTransport(desktop, source);
  await new CloudSaveSync(source, transport).sync(uid);
  await source.rename(id, "Changed offline");
  await transport.checkpoint(uid);
  const edited = await transport.library();
  const restarted = repository();
  await restarted.restoreBackup(edited.repository!);
  expect((await restarted.read(id)).metadata.name).toBe("Changed offline");
  await source.delete(id);
  await transport.checkpoint(uid, true);
  const published = await transport.library();
  expect(desktop.writeSaveLibrary).toHaveBeenLastCalledWith(published, true);
  await new CloudSaveSync(
    other,
    new DesktopSaveTransport(nativeBridge(published), other),
  ).sync(uid);
  expect((await other.list()).map((entry) => entry.id)).toEqual([id]);
  expect(await other.readRaw(id)).toEqual(before);
  expect(edited.records[0].head).toMatchObject(marker);
  expect(published.records[0].head).toMatchObject(marker);
  await new CloudSaveSync(
    restarted,
    new DesktopSaveTransport(nativeBridge(edited), restarted),
  ).sync(uid);
  const fork = await restarted.read(id);
  expect(fork.metadata.name).toBe("Changed offline");
  expect(fork.metadata.cloud?.id).not.toBe(id);
});

it("rejects malformed cloud metadata before reconciliation", async () => {
  const record = await cloudRecord();
  expect(() =>
    parseDesktopLibrary(
      library([{ ...record, head: { ...record.head, metadata: undefined } }]),
    ),
  ).toThrow("metadata");
  expect(() => parseDesktopLibrary(library([record, record]))).toThrow(
    "invalid",
  );
});

it("recovers healthy Steam device saves while keeping incomplete histories read-only", async () => {
  const directory = mkdtempSync(join(tmpdir(), "electrify-cloud-"));
  try {
    const source = repository();
    const localId = "b".repeat(32);
    await source.create({
      id: localId,
      name: "Local progress",
      scenarioName: "Game",
      save: serializeSave(fakeSaveGame()),
    });
    const cloud = new SteamService();
    cloud.cloudState = () => "ready";
    const store = new DesktopSaveStore(directory, cloud);
    const name = (index: number) =>
      `electrify/device-${String(index).repeat(32)}.json`;
    const good = await cloudRecord();
    const files = new Map([
      [
        name(1),
        JSON.stringify(
          library([
            good,
            { head: { id: localId, version: v2, deleted: true, chunks: [] } },
          ]),
        ),
      ],
      [name(2), "{broken"],
      [name(3), JSON.stringify({ version: 1, records: [{ head: {} }] })],
      [store.cloudName, "unavailable"],
    ]);
    const writeFile = jest.fn((key, content) => {
      files.set(key, content);
      return true;
    });
    cloud.client = {
      cloud: {
        listFiles: () =>
          [...files].map(([name, text]) => ({ name, size: text.length })),
        readFile: (key: string) => {
          if (files.get(key) === "unavailable") throw Error("read failed");
          return files.get(key);
        },
        writeFile,
      },
    };
    const desktop = {
      readSaveLibrary: () => store.read(),
      writeSaveLibrary: (value: unknown, sync: boolean) =>
        store.write(value, sync),
    } as DesktopBridge;
    const transport = new DesktopSaveTransport(desktop, source);
    const sync = new CloudSaveSync(source, transport);
    const snapshot = [...files];
    expect((await store.read()).cloudFiles).toEqual({
      readable: [name(1), name(3)],
      unreadable: [name(2), store.cloudName],
    });
    expect((await sync.sync("steam:1")).failed).toBe(true);
    expect(transport.incompleteRead).toEqual({
      readable: [name(1)],
      unreadable: [name(2), store.cloudName, name(3)],
    });
    expect((await source.read(id)).metadata.name).toBe("My game");
    expect((await source.read(localId)).metadata.name).toBe("Local progress");
    expect(
      await transport.publish("steam:1", await transport.library()),
    ).toEqual({
      cloudState: "failed",
    });
    expect(
      (await store.write(await transport.library(), true)).cloudState,
    ).toBe("failed");
    expect(writeFile).not.toHaveBeenCalled();
    expect([...files]).toEqual(snapshot);
    // The renderer can still detect an invalid record after every native read succeeds.
    files.delete(name(2));
    files.delete(store.cloudName);
    expect((await sync.sync("steam:1")).failed).toBe(true);
    expect(
      (await transport.publish("steam:1", await transport.library()))
        .cloudState,
    ).toBe("failed");
    expect(writeFile).not.toHaveBeenCalled();
    // An untouched recovered save retains its identity. When an unreadable device
    // returns with a newer deletion, checkpointing must not create a competing edit.
    await transport.captureDevice("steam:1");
    await store.write(await transport.library(), false);
    files.set(
      name(3),
      JSON.stringify(
        library([
          {
            head: {
              id,
              version: v2,
              ancestors: [v1],
              deleted: true,
              chunks: [],
            },
          },
        ]),
      ),
    );
    expect((await sync.sync("steam:1")).failed).toBe(false);
    expect(
      (await transport.publish("steam:1", await transport.library()))
        .cloudState,
    ).toBe("ready");
    expect(writeFile).toHaveBeenCalled();
    expect(
      (await source.list()).filter((entry) => entry.name.startsWith("My game")),
    ).toHaveLength(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("does not restore a stale cloud copy over an acknowledged local deletion during partial recovery", async () => {
  const stale = await cloudRecord(v1);
  const deletion = {
    head: { id, version: v2, ancestors: [v1], deleted: true, chunks: [] },
  };
  const local = library([deletion]);
  const desktop = nativeBridge(local);
  jest.mocked(desktop.readSaveLibrary).mockResolvedValue({
    local,
    cloud: library([stale]),
    cloudCopies: [library([stale])],
    cloudState: "partial",
    cloudFiles: { readable: ["stale"], unreadable: ["unavailable"] },
  });
  const device = repository();
  const transport = new DesktopSaveTransport(desktop, device);
  const sync = new CloudSaveSync(device, transport);
  await expect(sync.sync("steam:1")).resolves.toMatchObject({ failed: true });
  expect(await device.list()).toEqual([]);
  expect(desktop.writeSaveLibrary).not.toHaveBeenCalled();
});

it("writes one device checkpoint on exit, requesting an upload only after a complete read", async () => {
  const desktop = nativeBridge();
  const transport = new DesktopSaveTransport(desktop, repository());
  const uid = "steam:1";
  await transport.checkpoint(uid, true);
  expect(desktop.writeSaveLibrary).toHaveBeenCalledTimes(1);
  expect(desktop.writeSaveLibrary).toHaveBeenLastCalledWith(
    expect.objectContaining({ version: 1 }),
    false,
  );

  await transport.list(uid);
  jest
    .mocked(desktop.writeSaveLibrary)
    .mockResolvedValue({ cloudState: "failed" });
  await transport.checkpoint(uid, true);
  expect(desktop.writeSaveLibrary).toHaveBeenCalledTimes(2);
  expect(desktop.writeSaveLibrary).toHaveBeenLastCalledWith(
    expect.objectContaining({ version: 1 }),
    true,
  );
});

it("restores the complete prior record after failed cloud writes", async () => {
  const original = await cloudRecord();
  const native = nativeBridge(library([original]));
  const transport = new DesktopSaveTransport(native, repository());
  const [head] = await transport.list("steam:1");
  const before = await transport.read(head);
  const changed = {
    ...before,
    metadata: { ...before.metadata, name: "New name" },
  };
  (native.writeSaveLibrary as jest.Mock).mockResolvedValue({
    cloudState: "failed",
  });
  await expect(transport.write("steam:1", id, v1, changed)).rejects.toThrow(
    "couldn't finish",
  );
  expect(await transport.read(head)).toEqual(before);
  (native.writeSaveLibrary as jest.Mock).mockRejectedValue(
    new Error("Disk full"),
  );
  await expect(transport.write("steam:1", id, v1, changed)).rejects.toThrow(
    "Disk full",
  );
  expect(await transport.read(head)).toEqual(before);
});

it("recovers a missing device database and preserves newer progress in an existing one", async () => {
  const source = repository();
  await source.create({
    id,
    name: "Old name",
    scenarioName: "Game",
    save: serializeSave(fakeSaveGame()),
  });
  const backup = await source.backup();
  const restored = repository();
  await restored.restoreBackup(backup);
  expect((await restored.read(id)).metadata.name).toBe("Old name");
  await restored.rename(id, "New name");
  await restored.restoreBackup(backup);
  expect((await restored.read(id)).metadata.name).toBe("New name");
});

it("does not resurrect the last deleted save from a stale desktop mirror", async () => {
  const source = repository();
  await source.create({
    id,
    name: "Game",
    scenarioName: "Game",
    save: serializeSave(fakeSaveGame()),
  });
  const backup = await source.backup();
  await source.markDesktopInitialized();
  await source.delete(id);
  await source.restoreBackup(backup);
  expect(await source.list()).toEqual([]);
});

it("recovers a crashed desktop writer immediately without changing its saved progress", async () => {
  const source = repository();
  const created = await source.create({
    id,
    name: "My game",
    scenarioName: "Game",
    save: serializeSave(fakeSaveGame()),
    writerToken: "previous-process",
  });
  await expect(source.prepareResume(id, "new-process")).rejects.toMatchObject({
    code: "conflict",
  });
  await source.recoverDesktopWriterLeases();
  const resumed = await source.prepareResume(id, "new-process");
  expect(resumed.record).toEqual(created);
  expect(resumed.lease.writerToken).toBe("new-process");
});

it("leaves cloud-only deletions for version-checked sync, even on quit", async () => {
  const source = repository();
  const transport = new DesktopSaveTransport(nativeBridge(), source);
  transport.seed(library([await cloudRecord(v2)]));
  await source.queueBackupDelete("steam:1", {
    id,
    version: v1,
    code: "unsupported",
  });
  await transport.captureDevice("steam:1");
  expect((await transport.library()).records[0].head).toMatchObject({
    version: v2,
    deleted: false,
  });
});

it("keeps a failed backup deletion retryable through a dirty desktop checkpoint", async () => {
  const source = repository();
  const uid = "steam:1";
  const localId = "b".repeat(32);
  const other = "c".repeat(32);
  for (const saveId of [localId, other])
    await source.create({
      id: saveId,
      name: "Game",
      scenarioName: "Game",
      save: serializeSave(fakeSaveGame()),
    });
  await source.bindCloud(localId, uid, id);
  await source.rename(localId, "Edited");
  const record = await cloudRecord();
  record.file = {
    name: "Older",
    status: "inProgress",
    save: { schemaVersion: 1 },
  };
  const desktop = nativeBridge(library([record]));
  const transport = new DesktopSaveTransport(desktop, source);
  await source.queueBackupDelete(uid, { id, version: v1, code: "unsupported" });
  await source.queueBackupDelete("steam:2", {
    id: other,
    version: v2,
    code: "unsupported",
  });
  (desktop.writeSaveLibrary as jest.Mock).mockRejectedValueOnce(
    new Error("offline"),
  );
  const sync = new CloudSaveSync(source, transport);
  expect((await sync.sync(uid)).failed).toBe(true);
  await transport.checkpoint(uid);
  const checkpoint = await transport.library();
  expect(
    checkpoint.records.find((entry) => entry.head.id === id)?.head,
  ).toMatchObject({ version: v1, deleted: false });
  expect(checkpoint.records.some((entry) => entry.head.id === other)).toBe(
    true,
  );
  const restored = repository();
  await restored.restoreBackup(checkpoint.repository!);
  expect((await restored.read(localId)).metadata.name).toBe("Edited");
  expect(await restored.pendingCloudDeletes(uid)).toMatchObject([
    { id, version: v1, backupOnly: true },
  ]);
  const retry = new DesktopSaveTransport(nativeBridge(checkpoint), restored);
  await new CloudSaveSync(restored, retry).sync(uid);
  expect(
    (await retry.library()).records.find((entry) => entry.head.id === id)?.head,
  ).toMatchObject({ deleted: true, backupOnly: true, ancestors: [v1] });
  expect(await restored.pendingCloudDeletes(uid)).toEqual([]);
  expect((await restored.read(localId)).metadata.name).toBe("Edited");
});

it("persists the targeted game deletion through an offline Steam checkpoint and retry", async () => {
  const uid = "steam:1";
  const source = repository();
  const replica = repository();
  const newer = repository();
  const original = library([await cloudRecord(v1)]);
  for (const local of [source, replica])
    await new CloudSaveSync(
      local,
      new DesktopSaveTransport(nativeBridge(original), local),
    ).sync(uid);
  await new CloudSaveSync(
    newer,
    new DesktopSaveTransport(
      nativeBridge(library([await cloudRecord(v2)])),
      newer,
    ),
  ).sync(uid);
  const before = await newer.readRaw(id);
  const marker = library([
    {
      head: {
        id,
        version: v3,
        ancestors: [v1, v2],
        deleted: true,
        backupOnly: true,
        chunks: [],
      },
    },
  ]);
  const transport = new DesktopSaveTransport(nativeBridge(marker), source);
  await new CloudSaveSync(source, transport).sync(uid);
  await source.delete(id);
  await transport.checkpoint(uid);
  const checkpoint = await transport.library();
  expect(checkpoint.records[0].head).toMatchObject({
    version: v3,
    backupOnly: true,
  });
  const restarted = repository();
  await restarted.restoreBackup(checkpoint.repository!);
  const retry = new DesktopSaveTransport(nativeBridge(checkpoint), restarted);
  await new CloudSaveSync(restarted, retry).sync(uid);
  const reloaded = parseDesktopLibrary(
    JSON.parse(JSON.stringify(await retry.library())),
  );
  for (const local of [replica, newer])
    await new CloudSaveSync(
      local,
      new DesktopSaveTransport(nativeBridge(reloaded), local),
    ).sync(uid);
  expect(await newer.readRaw(id)).toEqual(before);
  expect((await replica.list()).map((entry) => entry.id)).toEqual([]);
});

it("does not checkpoint a stale deletion cleared while another save is read", async () => {
  const source = repository();
  const uid = "steam:1";
  for (const saveId of [id, "b".repeat(32)])
    await source.create({
      id: saveId,
      name: "Game",
      scenarioName: "Game",
      save: serializeSave(fakeSaveGame()),
    });
  await source.bindCloud(id, uid);
  await source.delete(id);
  const [deletion] = await source.pendingCloudDeletes(uid);
  const transport = new DesktopSaveTransport(nativeBridge(), source);
  transport.seed(library([await cloudRecord(v2)]));
  const read = source.read.bind(source);
  jest.spyOn(source, "read").mockImplementationOnce(async (saveId) => {
    await source.clearCloudDelete(deletion.key);
    return read(saveId);
  });
  await transport.captureDevice(uid);
  expect(await source.pendingCloudDeletes(uid)).toEqual([]);
  expect(
    (await transport.library()).records.find((entry) => entry.head.id === id)
      ?.head,
  ).toMatchObject({ version: v2, deleted: false });
});

it("captures offline checkpoints causally and retains pending deletion tombstones", async () => {
  const source = repository();
  await source.create({
    id,
    name: "Game",
    scenarioName: "Game",
    save: serializeSave(fakeSaveGame()),
  });
  const transport = new DesktopSaveTransport(nativeBridge(), source);
  await transport.captureDevice("steam:1");
  const first = (await transport.library()).records[0].head;
  await source.rename(id, "Renamed");
  await transport.captureDevice("steam:1");
  const second = (await transport.library()).records[0].head;
  expect(second.ancestors).toContain(first.version);
  await source.delete(id);
  await transport.captureDevice("steam:1");
  expect((await transport.library()).records[0].head.deleted).toBe(true);
});

it("restores damaged saves for recovery and checkpoints the readable ones", async () => {
  const source = repository();
  const damagedId = "b".repeat(32);
  const oldId = "c".repeat(32);
  for (const saveId of [id, damagedId, oldId])
    await source.create({
      id: saveId,
      name: "Game",
      scenarioName: "Game",
      save: serializeSave(fakeSaveGame()),
    });
  const backup = await source.backup();
  backup.payloads = backup.payloads.map((payload) =>
    payload.id === damagedId
      ? { ...payload, save: { damaged: true } }
      : payload.id === oldId
        ? { ...payload, save: { schemaVersion: 1 } }
        : payload,
  );
  const restored = repository();
  await restored.restoreBackup(backup);
  expect((await restored.list()).map((entry) => entry.id).sort()).toEqual(
    [id, damagedId, oldId].sort(),
  );
  await expect(restored.read(damagedId)).rejects.toThrow();
  const old = await restored.readRaw(oldId);
  const transport = new DesktopSaveTransport(nativeBridge(), restored);
  await transport.captureDevice("steam:1");
  expect(await restored.readRaw(oldId)).toEqual(old);
  expect(
    (await transport.library()).records.map((entry) => entry.head.id),
  ).toEqual([id]);
});

describe("Steam backup removal across an interrupted checkpoint", () => {
  const uid = "steam:1";
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "electrify-removal-"));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  async function steamFixture(accepted: boolean) {
    const cloud = new SteamService();
    cloud.cloudState = () => "ready";
    const original = await cloudRecord();
    const dormant = "electrify/device-" + "d".repeat(32) + ".json";
    const old = JSON.stringify(
      library([
        {
          ...original,
          file: {
            name: "Old",
            status: "inProgress",
            save: { schemaVersion: 1 },
          },
        },
      ]),
    );
    const files = new Map([[dormant, old]]);

    const writeFile = jest.fn((key: string, content: string) => {
      if (accepted) files.set(key, content);
      return accepted;
    });
    cloud.client = {
      cloud: {
        listFiles: () =>
          [...files].map(([name, text]) => ({ name, size: text.length })),
        readFile: (key: string) => files.get(key),
        writeFile,
      },
    };
    const open = () => {
      const store = new DesktopSaveStore(directory, cloud);
      return {
        readSaveLibrary: () => store.read(),
        writeSaveLibrary: (value: unknown, sync: boolean) =>
          store.write(value, sync),
      } as DesktopBridge;
    };
    return {
      open,
      writeFile,
      files,
      dormant,
      old,
      original,
      accept: () => {
        accepted = true;
      },
    };
  }

  async function ordinaryPeer(accepted: boolean) {
    const fixture = await steamFixture(accepted);
    const original = library([fixture.original]);
    const source = repository();
    const peer = repository();
    const other = new DesktopSaveTransport(nativeBridge(original), peer);
    const sync = new CloudSaveSync(peer, other);
    await sync.sync(uid);
    await peer.rename(id, "Offline edit");
    await peer.delete(id);
    await sync.sync(uid);
    const [marker] = (await other.library()).records;
    expect(marker.head.deleted).toBe(true);
    expect(marker.linkedVersions).toBeUndefined();
    fixture.files.set(fixture.dormant, JSON.stringify(library([marker])));
    await new CloudSaveSync(
      source,
      new DesktopSaveTransport(nativeBridge(original), source),
    ).sync(uid);
    await source.delete(id);
    const uploaded = () =>
      [...fixture.files]
        .filter(([key]) => key !== fixture.dormant)
        .flatMap(
          ([, json]) => parseDesktopLibrary(JSON.parse(json), { uid }).records,
        );
    return { ...fixture, source, marker, uploaded };
  }

  it.each(["sync", "checkpoint"])(
    "publishes the clean link behind a dirty peer's ordinary deletion (%s first)",
    async (first) => {
      const { open, source, marker, uploaded, original } =
        await ordinaryPeer(true);
      const transport = new DesktopSaveTransport(open(), source);
      if (first === "checkpoint") {
        await transport.list(uid);
        await transport.checkpoint(uid, true);
      } else {
        await new CloudSaveSync(source, transport).sync(uid);
      }
      expect(uploaded()).toMatchObject([
        {
          head: { version: marker.head.version, deleted: true },
          deletionUid: uid,
          linkedVersions: [v1],
        },
      ]);
      await new CloudSaveSync(source, transport).sync(uid);
      expect(await source.pendingCloudDeletes(uid)).toEqual([]);
      await verifyScopedReplay(library(uploaded()), library([original]));
    },
  );

  it.each(["ordinary", "scoped"])(
    "requires Steam acceptance after two failed writes and a restart with mirror-only evidence (%s)",
    async (winner) => {
      const {
        open,
        source,
        marker,
        files,
        dormant,
        uploaded,
        accept,
        writeFile,
      } = await ordinaryPeer(false);
      const transport = new DesktopSaveTransport(open(), source);
      await transport.list(uid);
      // A local checkpoint can already contain the target when the first upload fails.
      await transport.checkpoint(uid);
      const first = await new CloudSaveSync(source, transport).sync(uid);
      expect(first.failed).toBe(true);
      expect(await source.pendingCloudDeletes(uid)).toMatchObject([
        { linkedVersion: v1 },
      ]);
      const previous = "4".repeat(32);
      const scoped = winner === "scoped";
      const version = scoped ? v3 : marker.head.version;
      files.set(
        dormant,
        JSON.stringify(
          library([
            {
              deletionUid: uid,
              head: {
                id,
                version,
                deleted: true,
                ancestors: [v1, v2, previous],
                chunks: [],
                ...(scoped
                  ? { backupOnly: true, deleteVersions: [previous] }
                  : {}),
              },
              ...(!scoped ? { linkedVersions: [previous] } : {}),
            },
          ]),
        ),
      );
      const restart = async () => {
        const desktop = open();
        const disk = parseDesktopLibrary(
          (await desktop.readSaveLibrary()).local,
          { uid },
        );
        const local = repository();
        await local.restoreBackup(disk.repository!);
        const retry = new CloudSaveSync(
          local,
          new DesktopSaveTransport(desktop, local),
        );
        const result = await retry.sync(uid);
        return { result, pending: await local.pendingCloudDeletes(uid) };
      };
      const second = await restart();
      expect(second.result.failed).toBe(true);
      expect(second.pending).toMatchObject([{ linkedVersion: v1 }]);
      expect(uploaded()).toEqual([]);
      accept();
      const third = await restart();
      expect(writeFile).toHaveBeenCalledTimes(3);
      expect(uploaded()).toMatchObject([
        {
          head: {
            version,
            deleted: true,
            ...(scoped
              ? { backupOnly: true, deleteVersions: [v1, previous] }
              : {}),
          },
          ...(!scoped ? { linkedVersions: [v1, previous] } : {}),
        },
      ]);
      expect(third.pending).toEqual([]);
    },
  );

  it("keeps an accepted removal when a quit checkpoint spans the entire publish", async () => {
    const source = repository();
    const { open, writeFile, files, dormant } = await steamFixture(true);
    const transport = new DesktopSaveTransport(open(), source);
    await transport.list(uid);
    await source.queueBackupDelete(uid, {
      id,
      version: v1,
      code: "unsupported",
    });
    const other = "c".repeat(32);
    await source.create({
      id: other,
      name: "Local edit",
      scenarioName: "Game",
      save: serializeSave(fakeSaveGame()),
    });
    const backup = source.backup.bind(source);
    function pauseSnapshot() {
      let release!: () => void;
      const paused = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        jest.spyOn(source, "backup").mockImplementationOnce(async () => {
          const snapshot = await backup();
          resolve();
          await paused;
          return snapshot;
        });
      });
      return { started, release };
    }
    const deletion = pauseSnapshot();
    const removing = transport.write(uid, id, v1, null, true);
    await deletion.started;
    const quit = pauseSnapshot();
    const saving = transport.checkpoint(uid, true);
    await quit.started;
    deletion.release();
    await removing;
    const [intent] = await source.pendingCloudDeletes(uid);
    await source.clearCloudDelete(intent.key);
    quit.release();
    await saving;

    const uploaded = () =>
      parseDesktopLibrary(
        JSON.parse([...files].find(([name]) => name !== dormant)![1]),
      ).records.find((r) => r.head.id === id)?.head;
    const marker = { id, deleted: true, backupOnly: true, ancestors: [v1] };
    expect(uploaded()).toMatchObject(marker);
    const desktop = open();
    const disk = parseDesktopLibrary((await desktop.readSaveLibrary()).local);
    const restored = repository();
    await restored.restoreBackup(disk.repository!);
    expect((await restored.read(other)).metadata.name).toBe("Local edit");
    const restarted = new DesktopSaveTransport(desktop, restored);
    expect(await restarted.list(uid)).toContainEqual(
      expect.objectContaining(marker),
    );

    writeFile.mockClear();
    await transport.checkpoint(uid, true);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(uploaded()).toMatchObject(marker);
  });

  it("rechecks cached incompatibility against readable bytes at the same Steam version", async () => {
    const source = repository();
    const { open, writeFile, files, dormant, original } =
      await steamFixture(true);
    const transport = new DesktopSaveTransport(open(), source);
    const sync = new CloudSaveSync(source, transport);
    const issue = (await sync.sync(uid)).incompatibleCloudSaves![0];
    expect(issue).toMatchObject({ id, version: v1 });
    await source.queueBackupDelete(uid, issue);
    files.set(dormant, JSON.stringify(library([original])));
    const result = await sync.sync(uid);
    expect(writeFile).not.toHaveBeenCalled();
    expect(result.incompatibleCloudSaves).toBeUndefined();
    expect(await source.pendingCloudDeletes(uid)).toEqual([]);
    expect((await source.read(id)).metadata.cloud?.version).toBe(v1);
    expect((await sync.sync(uid)).incompatibleCloudSaves).toBeUndefined();
  });

  it("retries a failed removal check and only deletes after a fresh incompatible read", async () => {
    const source = repository();
    const { open, writeFile } = await steamFixture(true);
    const transport = new DesktopSaveTransport(open(), source);
    const read = jest.spyOn(transport, "read");
    const sync = new CloudSaveSync(source, transport);
    const issue = (await sync.sync(uid)).incompatibleCloudSaves![0];
    await sync.sync(uid);
    expect(read).toHaveBeenCalledTimes(1);
    await source.queueBackupDelete(uid, issue);
    read.mockRejectedValueOnce(new Error("temporarily unavailable"));
    const failed = await sync.sync(uid);
    expect(failed.failed).toBe(true);
    expect(failed.incompatibleCloudSaves).toBeUndefined();
    expect(await source.pendingCloudDeletes(uid)).toHaveLength(1);
    expect(writeFile).not.toHaveBeenCalled();
    expect((await sync.sync(uid)).failed).toBe(false);
    expect(read).toHaveBeenCalledTimes(3);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(await source.pendingCloudDeletes(uid)).toEqual([]);
    expect((await transport.library()).records[0].head).toMatchObject({
      deleted: true,
      backupOnly: true,
    });
  });

  async function restart(
    mode: "readable" | "new version" | "incompatible" | "accepted" | "partial",
  ) {
    const source = repository();
    const { open, writeFile, files, dormant, old, original, accept } =
      await steamFixture(mode === "accepted");
    const transport = new DesktopSaveTransport(open(), source);
    await source.queueBackupDelete(uid, {
      id,
      version: v1,
      code: "unsupported",
    });
    await new CloudSaveSync(source, transport).sync(uid);
    expect(writeFile).toHaveBeenCalledTimes(1);
    // Crash before the renderer's cleanup/checkpoint. Restore only actual disk bytes.
    const desktop = open();
    const disk = parseDesktopLibrary((await desktop.readSaveLibrary()).local);
    const restored = repository();
    await restored.restoreBackup(disk.repository!);
    expect(await restored.pendingCloudDeletes(uid)).toMatchObject([
      { id, version: v1, backupOnly: true },
    ]);
    const retry = new DesktopSaveTransport(desktop, restored);
    retry.seed(disk);
    writeFile.mockClear();
    accept();
    if (mode === "readable")
      files.set(dormant, JSON.stringify(library([original])));
    if (mode === "new version")
      files.set(
        dormant,
        JSON.stringify(library([await cloudRecord(v2, [v1])])),
      );
    if (mode === "partial")
      files.set("electrify/device-" + "e".repeat(32) + ".json", "{");
    const result = await new CloudSaveSync(restored, retry).sync(uid);
    return { result, restored, retry, writeFile, files, dormant, old };
  }

  it("keeps the request pending without publishing a marker for partial history", async () => {
    const { result, restored, retry, writeFile } = await restart("partial");
    expect(result.failed).toBe(true);
    expect(await restored.pendingCloudDeletes(uid)).toHaveLength(1);
    expect(writeFile).not.toHaveBeenCalled();
    expect((await retry.library()).records.some((r) => r.head.deleted)).toBe(
      false,
    );
  });

  it.each([
    { mode: "readable", version: v1 },
    { mode: "new version", version: v2 },
  ] as const)(
    "keeps a live backup after restart ($mode)",
    async ({ mode, version }) => {
      const { restored, retry, writeFile } = await restart(mode);
      expect(await restored.pendingCloudDeletes(uid)).toEqual([]);
      expect((await retry.library()).records.map((r) => r.head)).toMatchObject([
        { id, deleted: false, version },
      ]);
      expect((await restored.read(id)).metadata.name).toBe("My game");
      await retry.publish(uid, await retry.library());
      expect(writeFile).toHaveBeenCalled();
      expect(
        writeFile.mock.calls.every(
          ([, json]) =>
            !parseDesktopLibrary(JSON.parse(json)).records.some(
              (r) => r.head.deleted,
            ),
        ),
      ).toBe(true);
    },
  );

  it.each([
    { mode: "accepted", writes: 0 },
    { mode: "incompatible", writes: 1 },
  ] as const)(
    "removes only the catalog entry after restart ($mode)",
    async ({ mode, writes }) => {
      const { restored, writeFile, files, dormant, old } = await restart(mode);
      expect(await restored.pendingCloudDeletes(uid)).toEqual([]);
      expect(writeFile).toHaveBeenCalledTimes(writes);
      expect(files.get(dormant)).toBe(old);
      expect(files.size).toBe(2);
      expect(
        mergeDesktopLibraries(
          [...files.values()].map((json) =>
            parseDesktopLibrary(JSON.parse(json)),
          ),
        ),
      ).toMatchObject([{ head: { id, deleted: true, backupOnly: true } }]);
    },
  );
});

it.each(["before", "during"])(
  "keeps a deletion queued %s a dirty desktop read across restart",
  async (order) => {
    const source = repository();
    const uid = "steam:1";
    const other = "c".repeat(32);
    for (const saveId of [id, other])
      await source.create({
        id: saveId,
        name: "Game",
        scenarioName: "Game",
        save: serializeSave(fakeSaveGame()),
      });
    await source.bindCloud(id, uid, id);
    await source.rename(id, "Raw edit");
    const original = await cloudRecord();
    original.file = {
      name: "Old",
      status: "inProgress",
      save: { schemaVersion: 1 },
    };
    const transport = new DesktopSaveTransport(nativeBridge(), source);
    transport.seed(library([original]));
    const queue = () =>
      source.queueBackupDelete(uid, { id, version: v1, code: "unsupported" });
    const read = source.read.bind(source);
    if (order === "before") await queue();
    else
      jest.spyOn(source, "read").mockImplementation(async (key, ...args) => {
        const record = await read(key, ...args);
        if (key === id) await queue();
        return record;
      });
    await transport.captureDevice(uid);
    const checkpoint = await transport.library();
    expect(checkpoint.records.find((r) => r.head.id === id)?.head.version).toBe(
      v1,
    );
    expect(checkpoint.records.some((r) => r.head.id === other)).toBe(true);
    const restored = repository();
    await restored.restoreBackup(checkpoint.repository!);
    expect((await restored.read(id)).metadata.name).toBe("Raw edit");
    expect(await restored.pendingCloudDeletes(uid)).toMatchObject([
      { id, version: v1, backupOnly: true },
    ]);
    const retry = new DesktopSaveTransport(nativeBridge(checkpoint), restored);
    await new CloudSaveSync(restored, retry).sync(uid);
    expect(
      (await retry.library()).records.find((r) => r.head.id === id)?.head,
    ).toMatchObject({ deleted: true, backupOnly: true, ancestors: [v1] });
    expect((await restored.read(id)).metadata.name).toBe("Raw edit");
  },
);

it.each(["backup", "game"])(
  "keeps names out of %s deletion intents through a signed-out checkpoint",
  async (kind) => {
    const source = repository();
    const uid = "steam:1";
    const name = "Private title 841";
    const record = await source.create({
      id,
      name,
      scenarioName: "Game",
      save: serializeSave(fakeSaveGame()),
    });
    await source.bindCloud(id, uid, id);
    await source.acknowledgeCloud(id, uid, id, record.metadata.revision, v1);
    if (kind === "backup")
      await source.queueBackupDelete(uid, {
        id,
        version: v1,
        name,
        code: "unsupported",
      });
    else await source.delete(id);

    const desktop = nativeBridge();
    await new DesktopSaveTransport(desktop, source).checkpoint(undefined);
    const mirror = jest.mocked(desktop.writeSaveLibrary).mock
      .calls[0][0] as DesktopSaveLibrary;
    const restored = repository();
    await restored.restoreBackup(mirror.repository!);
    const expected =
      kind === "backup"
        ? { backupOnly: true }
        : { linkedVersion: v1, writerLocalId: id };
    expect(await restored.pendingCloudDeletes(uid)).toMatchObject([
      { uid, id, version: v1, ...expected },
    ]);
    expect(await restored.pendingCloudDeletes("steam:2")).toEqual([]);
    expect((await restored.list()).map((save) => save.name)).toEqual(
      kind === "backup" ? [name] : [],
    );
    expect(JSON.stringify(mirror.repository!.sync)).not.toContain(name);
    expect(JSON.stringify(await source.pendingCloudDeletes(uid))).not.toContain(
      name,
    );
  },
);
