import { scoredMonthEnd } from "./helpers/MonthEndResult";
import "fake-indexeddb/auto";
import { deserialize, serialize } from "v8";
import { webcrypto } from "crypto";
import { SaveRepository } from "./SaveRepository";
import { parseSave, serializeSave } from "./SaveGame";
import { fakeSaveGame, fakeSavedResult } from "./testing/SaveTestHelpers";
import type { SaveLease, SaveMetadata, VictoryType } from "./Types";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { createGame } from "./testing/Simulator";
import { runMonths } from "./testing/SimulationTestHelpers";
import reducer, { continueLegacyCampaign, tickState } from "./reducers/Game";
import {
  firstCompany,
  closingCompany,
} from "./testing/LegacyCampaignProtocolFixtures";
import { acquireUtility } from "./reducers/GameActions";
import { acquisitionQuote } from "./helpers/Expansion";
import { copyOfficialGame } from "./testing/OfficialScenarioExecutionFixtures";
import { buyCompetitorRoutes } from "./testing/AcquisitionFixtures";
import { savedRunResult, parseSavedRunResult } from "./SaveModel";

// v8 creates Node-realm objects. Re-home containers in jsdom without JSON, retaining
// own undefined properties and non-finite values for the strict parser to inspect.
function currentRealm(value: unknown): unknown {
  if (Array.isArray(value)) return Array.from(value, currentRealm);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, currentRealm(child)]),
    );
  return value;
}

// jsdom omits Node's native structuredClone; IndexedDB still needs a real structured clone.
if (typeof structuredClone === "undefined") {
  Object.defineProperty(globalThis, "structuredClone", {
    configurable: true,
    value: <T>(value: T): T => currentRealm(deserialize(serialize(value))) as T,
  });
}

Object.defineProperty(globalThis, "crypto", {
  configurable: true,
  value: webcrypto,
});

describe("SaveRepository", () => {
  let now: number;
  let repository: SaveRepository;
  let other: SaveRepository;
  let databaseName: string;

  beforeEach(() => {
    now = Date.parse("2026-01-01T00:00:00.000Z");
    databaseName = `save-test-${Math.random()}`;
    repository = new SaveRepository(parseSave, {
      databaseName,
      now: () => now,
      leaseMs: 1000,
    });
    other = new SaveRepository(parseSave, {
      databaseName,
      now: () => now,
      leaseMs: 1000,
    });
  });

  afterEach(() => {
    repository.close();
    other.close();
    jest.restoreAllMocks();
  });

  async function create(id = "first", writerToken = "tab-one") {
    return repository.create({
      id,
      name: id,
      save: serializeSave(fakeSaveGame()),
      scenarioName: "Rise of Renewables",
      writerToken,
    });
  }

  it("holds a tutorial checkpoint separately from regular saves and refuses a stale tab", async () => {
    const state = { current: { step: 2 }, opening: { step: 0 } };
    await expect(repository.readTutorialCampaign()).resolves.toBeUndefined();
    await expect(repository.writeTutorialCampaign(0, state)).resolves.toBe(1);
    await expect(
      other.writeTutorialCampaign(0, { ...state, current: { step: 1 } }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(other.readTutorialCampaign()).resolves.toEqual({
      ...state,
      revision: 1,
    });
    await expect(repository.list()).resolves.toEqual([]);
  });

  it("discards a tutorial checkpoint without letting a stale tab replace the new campaign", async () => {
    const state = { current: { step: 2 }, opening: { step: 0 } };
    await repository.writeTutorialCampaign(0, state);
    await other.writeTutorialCampaign(1, state);
    await expect(repository.discardTutorialCampaign(1)).rejects.toMatchObject({
      code: "conflict",
    });

    await repository.discardTutorialCampaign(2);
    await expect(other.readTutorialCampaign()).resolves.toEqual({
      discarded: true,
      revision: 3,
    });
    await expect(repository.writeTutorialCampaign(3, state)).resolves.toBe(4);
    await expect(other.writeTutorialCampaign(2, state)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("continues one campaign save across a native generation ID without accepting another company's evidence", async () => {
    const closed = closingCompany();
    await repository.create({
      id: "first",
      name: "Legacy utility",
      save: serializeSave(closed),
      scenarioName: "First Light",
      writerToken: "tab-one",
    });
    const successor = reducer(closed, continueLegacyCampaign());
    const otherCompany = reducer(closingCompany(1e6), continueLegacyCampaign());
    const coverageEvidence = (game: typeof successor) =>
      game.campaign!.completedTerms[0].objectiveProgress.entries.find(
        ({ id }) => id === "first-profitable-year",
      )!.observations;
    const successorSave = serializeSave(successor);
    const otherCompanySave = serializeSave(otherCompany);
    expect(parseSave(successorSave)).not.toBeNull();
    expect(parseSave(otherCompanySave)).not.toBeNull();
    expect(coverageEvidence(otherCompany)).not.toEqual(
      coverageEvidence(successor),
    );
    await expect(
      repository.writeSnapshot(lease(), otherCompanySave, "Beyond the Dynamo"),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      repository.writeSnapshot(
        lease(),
        serializeSave(fakeSaveGame()),
        "Rise of Renewables",
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    const written = await repository.writeSnapshot(
      lease(),
      successorSave,
      "Beyond the Dynamo",
    );
    expect(written.scenarioId).toBe(118);
    expect((await repository.read("first")).save.game.campaign).toEqual(
      successor.campaign,
    );
  });

  it("can flush a handover when a debounced write skipped the paused boundary snapshot", async () => {
    await repository.create({
      id: "first",
      name: "Legacy utility",
      save: serializeSave(firstCompany()),
      scenarioName: "First Light",
      writerToken: "tab-one",
    });
    const successor = reducer(closingCompany(), continueLegacyCampaign());
    const written = await repository.writeSnapshot(
      lease(),
      serializeSave(successor),
      "Beyond the Dynamo",
    );
    expect(written.scenarioId).toBe(118);
  });

  it("persists and reopens a raw first-year rollover with inactive battery meters", async () => {
    const game = createGame({
      scenarioId: 116,
      difficulty: "Employee",
      seed: 3857637116,
    });
    for (const tick of game.timeline) {
      tick.customerBatteryWh = undefined;
      tick.customerBatteryWhStart = undefined;
      tick.customerBatteryLossWh = undefined;
    }
    await repository.create({
      id: "first",
      name: "Valley",
      save: serializeSave(game),
      scenarioName: "Across the Valley",
      writerToken: "tab-one",
    });
    runMonths(game, 12);
    const written = await repository.writeSnapshot(
      lease(),
      serializeSave(game),
      "Across the Valley",
    );
    await repository.release(lease("first", written.revision));
    repository.close();
    const restored = await other.read("first");
    expect(restored.save.game.date.monthsElapsed).toBe(12);
    expect(restored.save.game.monthlyHistory).toHaveLength(12);
    expect(
      restored.save.game.monthlyHistory[0].chartAverage,
    ).not.toHaveProperty("customerBatteryWh");
    expect(restored.save.game.monthlyHistory[0].chartAverage?.cash).toBe(
      game.monthlyHistory[0].chartAverage?.cash,
    );
  });

  it.each([
    [108, 3],
    [111, 3],
    [101, 2],
  ])(
    "keeps scenario %i's score identity through a completed save",
    async (scenarioId, scoreVersion) => {
      const game = createGame({
        scenarioId,
        difficulty: "Employee",
        seed: 12345,
      });
      const victory = scoredMonthEnd(game, {
        outcome: "completed",
        atTerm: true,
        month: 60,
      })!;
      expect(victory).toMatchObject({ scenarioId, scoreVersion, ranked: true });
      const result = savedRunResult(victory);
      const save = serializeSave(game);
      for (const [id, record] of [
        ["current", result],
        ["historical", { ...result, scoreVersion: 2, score: 9999 }],
      ] as const) {
        await repository.create({
          id,
          name: id,
          writerToken: "tab-one",
          status: "completed",
          save,
          result: record,
          scenarioName: record.scenarioName,
        });
        expect((await other.read(id)).result).toEqual(record);
      }
    },
  );

  it("persists partial acquisition progress in a natural terminal result", async () => {
    let game = createGame({
      scenarioId: 116,
      difficulty: "Employee",
      seed: 12345,
      storyEffectsEnabled: true,
      weatherHazardsEnabled: true,
    });
    await repository.create({
      id: "first",
      name: "Valley",
      save: serializeSave(game),
      scenarioName: "Across the Valley",
      writerToken: "tab-one",
    });
    let terminal: VictoryType | undefined;
    jest.useFakeTimers();
    try {
      // Buying Valley needs wired company land on its border.
      game = buyCompetitorRoutes(game, ["valley-electric"]);
      while (game.date.monthsElapsed < 25) tickState(game);
      const quote = acquisitionQuote(game, "valley-electric")!;
      expect(quote).toBeDefined();
      game = copyOfficialGame(
        reducer(
          game,
          acquireUtility({
            targetId: "valley-electric",
            financed: true,
            quoteKey: quote.quoteKey,
          }),
        ),
      );
      while (!terminal && game.date.monthsElapsed < 120) {
        const verdict = tickState(game);
        if (verdict) terminal = scoredMonthEnd(game, verdict);
      }
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
    expect(terminal?.outcome).toBe("fired");
    expect(game.date.monthsElapsed).toBeLessThan(120);
    const ownership = terminal!.debrief!.objectiveResults!.find(
      (result) => result.metric === "utilityOwnership",
    )!;
    expect(ownership).toMatchObject({
      status: "inProgress",
      observed: 1,
      target: 3,
    });
    const result = savedRunResult(terminal!);
    expect(ownership).not.toHaveProperty("reason");
    // Invalid untrusted neighbors still fail; the producer must emit canonical data.
    expect(
      parseSavedRunResult({
        ...result,
        debrief: {
          ...result.debrief,
          objectiveResults: [{ ...ownership, reason: undefined }],
        },
      }),
    ).toBeNull();
    const ended = await repository.recordOutcome(
      lease(),
      serializeSave(game),
      "Across the Valley",
      result,
    );
    expect(ended.status).toBe("fired");
    repository.close();
    const reopened = await other.read("first");
    expect(reopened.metadata.status).toBe("fired");
    expect(reopened.result).toEqual(result);
    expect(reopened.save.game.date.monthsElapsed).toBe(game.date.monthsElapsed);
  }, 30000);

  function lease(
    id = "first",
    revision = 1,
    writerToken = "tab-one",
  ): SaveLease {
    return { saveId: id, revision, writerToken };
  }

  async function mutateStoredPayload(
    edit: (payload: Record<string, unknown>) => void,
    remove = false,
  ) {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("payloads", "readwrite");
      const store = transaction.objectStore("payloads");
      const request = store.get("first");
      request.onsuccess = () => {
        const payload = request.result;
        if (remove) store.delete("first");
        else {
          edit(payload);
          store.put(payload);
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  }

  it("keeps independent slots for identical scenarios and seeds, listing metadata alone", async () => {
    await create();
    await create("second");
    const requests: string[] = [];
    const getAll = IDBObjectStore.prototype.getAll;
    jest.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof getAll>
    ) {
      requests.push(this.name);
      return getAll.apply(this, args);
    });
    const entries = await repository.list();
    expect(entries).toHaveLength(2);
    expect(entries.map(({ scenarioId }) => scenarioId)).toEqual([101, 101]);
    expect(entries[0]).not.toHaveProperty("game");
    expect(entries[0]).not.toHaveProperty("result");
    expect(requests).toEqual(["saves"]);
    await expect(create()).rejects.toMatchObject({ code: "conflict" });
    expect((await repository.read("first")).save.game.seed).toBe(31337);
  });

  it("keeps a device save from a newer app intact and explains it", async () => {
    await create();
    await mutateStoredPayload((payload) => {
      payload.save = {
        ...(payload.save as object),
        schemaVersion: SAVE_SCHEMA_VERSION + 1,
      };
    });
    const original = await repository.readRaw("first");
    await expect(repository.read("first")).rejects.toMatchObject({
      code: "incompatible",
    });
    expect(await repository.readRaw("first")).toEqual(original);
  });

  it("opens a prior-release device save without rewriting it until a successful checkpoint", async () => {
    const game = createGame({ scenarioId: 101, seed: 31337 });
    await repository.create({
      id: "first",
      name: "Before the update",
      save: serializeSave(game),
      scenarioName: "Rise of Renewables",
      writerToken: "tab-one",
    });
    await mutateStoredPayload((payload) => {
      const save = payload.save as ReturnType<typeof serializeSave>;
      save.schemaVersion = 8;
      save.game.runIdentity!.compatibilityId = `rules-1-${"a".repeat(64)}`;
    });
    const original = await repository.readRaw("first");
    const opened = await repository.read("first");
    expect(opened.save.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(opened.save.game.rulesChanged).toBe(true);
    expect(opened.save.game.runIdentity).toBeUndefined();
    expect(opened.save.game.facilities).toEqual(game.facilities);
    expect(opened.save.game.date).toEqual(game.date);
    expect(await repository.readRaw("first")).toEqual(original);

    await repository.writeSnapshot(lease(), opened.save, "Rise of Renewables");
    expect(await repository.readRaw("first")).not.toEqual(original);
    const reopened = await repository.read("first");
    expect(reopened.save).toEqual(opened.save);
    expect(reopened.metadata.revision).toBe(2);
    expect(reopened.save.game.rulesChanged).toBe(true);
  });

  it("acquires metadata, payload and revision atomically and excludes other live writers", async () => {
    await create();
    await expect(other.prepareResume("first", "tab-two")).rejects.toMatchObject(
      { code: "conflict" },
    );
    expect((await other.read("first")).metadata.id).toBe("first");
    await repository.release(lease());
    const prepared = await other.prepareResume("first", "tab-two");
    expect(prepared.lease).toEqual(lease("first", 1, "tab-two"));
    expect(prepared.record.metadata.revision).toBe(prepared.lease.revision);
    await expect(repository.rename("first", "New name")).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(repository.delete("first")).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("marks successfully opened games only while ownership/revision are current", async () => {
    await create();
    expect((await repository.list())[0].lastPlayedAt).toBeUndefined();
    now += 1001;
    await expect(repository.markOpened(lease())).rejects.toMatchObject({
      code: "conflict",
    });
    await repository.renew(lease());
    const opened = await repository.markOpened(lease());
    expect(opened.revision).toBe(2);
    expect((await repository.list())[0].lastPlayedAt).toBe(
      new Date(now).toISOString(),
    );
    await repository.renew(opened);
    expect((await repository.list())[0].revision).toBe(2);
  });

  it("fences sleeping tabs after another writer advances the content revision", async () => {
    await create();
    now += 1001;
    const acquired = await other.prepareResume("first", "tab-two");
    const written = await other.writeSnapshot(
      acquired.lease,
      serializeSave(fakeSaveGame({ customerRate: 0.09 })),
      "Rise of Renewables",
    );
    expect(written.revision).toBe(2);
    now += 1001;
    await expect(repository.renew(lease())).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(
      repository.writeSnapshot(
        lease(),
        serializeSave(fakeSaveGame()),
        "Rise of Renewables",
      ),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      repository.prepareResume("first", "tab-one", 1),
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await repository.read("first")).save.game.customerRate).toBe(0.09);
  });

  it("merges renamed metadata into later autosaves without changing played order", async () => {
    await create();
    const renamed = await repository.rename(
      "first",
      " 🌱 Better name ",
      lease(),
    );
    expect(renamed.name).toBe("🌱 Better name");
    const written = await repository.writeSnapshot(
      lease("first", renamed.revision),
      serializeSave(fakeSaveGame({ customerRate: 0.08 })),
      "Rise of Renewables",
    );
    expect(written.name).toBe("🌱 Better name");
    expect(written.lastPlayedAt).toBeUndefined();
    expect((await repository.read("first")).save.game.customerRate).toBe(0.08);
  });

  it("preserves a completed result during Keep playing and replaces it with a terminal failure", async () => {
    await create();
    const completed = await repository.recordOutcome(
      lease(),
      serializeSave(fakeSaveGame()),
      "Rise of Renewables",
      fakeSavedResult(),
    );
    const continued = await repository.writeSnapshot(
      lease("first", completed.revision),
      serializeSave(fakeSaveGame({ customerRate: 0.08 })),
      "Rise of Renewables",
    );
    expect(continued.status).toBe("completed");
    expect((await repository.read("first")).result).toEqual(fakeSavedResult());
    const failure = fakeSavedResult({ outcome: "bankrupt", score: 350 });
    const ended = await repository.recordOutcome(
      lease("first", continued.revision),
      serializeSave(fakeSaveGame()),
      "Rise of Renewables",
      failure,
    );
    expect(ended.status).toBe("bankrupt");
    expect((await repository.read("first")).result).toEqual(failure);
    await expect(other.prepareResume("first", "tab-two")).rejects.toMatchObject(
      { code: "invalid" },
    );
    // Terminal commit releases ownership, so another tab may manage the finished entry.
    await other.rename("first", "The failed experiment");
  });

  it("creates pending terminal outcomes directly with the original identity", async () => {
    const record = await repository.create({
      id: "first",
      name: "First",
      save: serializeSave(fakeSaveGame()),
      scenarioName: "Rise of Renewables",
      writerToken: "tab-one",
      status: "fired",
      result: fakeSavedResult({ outcome: "fired" }),
    });
    expect(record.metadata.status).toBe("fired");
    await other.delete("first");
    await expect(repository.read("first")).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("deletes every store and never recreates a record through a late snapshot", async () => {
    await create();
    await repository.delete("first", lease());
    expect(await repository.list()).toEqual([]);
    await expect(
      repository.writeSnapshot(
        lease(),
        serializeSave(fakeSaveGame()),
        "Rise of Renewables",
      ),
    ).rejects.toMatchObject({ code: "missing" });
    expect(await repository.list()).toEqual([]);
  });

  it("rolls back metadata when a payload write fails and reports quota specifically", async () => {
    await create();
    const put = IDBObjectStore.prototype.put;
    const mocked = jest
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof put>
      ) {
        if (this.name === "payloads")
          throw new DOMException("Full", "QuotaExceededError");
        return put.apply(this, args);
      });
    await expect(
      repository.writeSnapshot(
        lease(),
        serializeSave(fakeSaveGame({ customerRate: 0.09 })),
        "Rise of Renewables",
      ),
    ).rejects.toMatchObject({ code: "quota" });
    mocked.mockRestore();
    const unchanged = await repository.read("first");
    expect(unchanged.metadata.revision).toBe(1);
    expect(unchanged.save.game.customerRate).toBe(0.07);
  });

  it("releases ownership when resume payload validation fails", async () => {
    await create();
    await repository.release(lease());
    await mutateStoredPayload((payload) => {
      payload.save = { not: "a game" };
    });
    await expect(
      repository.prepareResume("first", "tab-one"),
    ).rejects.toMatchObject({ code: "invalid" });
    // This is an invalid-payload error again, not a leaked-lease writer conflict.
    await expect(other.prepareResume("first", "tab-two")).rejects.toMatchObject(
      { code: "invalid" },
    );
    expect(await repository.list()).toHaveLength(1);
  });

  it("returns damaged raw data for recovery while valid reads reject and healthy saves stay listed", async () => {
    await create();
    await create("second");
    await mutateStoredPayload((payload) => {
      payload.save = { broken: "original data" };
    });
    await expect(repository.read("first")).rejects.toMatchObject({
      code: "invalid",
    });
    const raw = await repository.readRaw("first");
    expect(raw.metadata.id).toBe("first");
    expect(raw.payload).toEqual({
      id: "first",
      save: { broken: "original data" },
      result: undefined,
    });
    expect((await repository.list()).map(({ id }) => id)).toEqual([
      "first",
      "second",
    ]);
    expect((await repository.read("second")).metadata.id).toBe("second");
    await expect(repository.readRaw("missing")).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("preserves metadata for partial recovery when the payload record is missing", async () => {
    await create();
    await mutateStoredPayload(() => {}, true);
    await expect(repository.read("first")).rejects.toMatchObject({
      code: "missing",
    });
    expect(await repository.readRaw("first")).toMatchObject({
      metadata: { id: "first" },
      payload: undefined,
    });
  });

  it("notifies other tabs through storage when BroadcastChannel is unavailable", async () => {
    await repository.initialize();
    await other.initialize();
    const changed = jest.fn();
    const stop = other.subscribe(changed);
    const file = fakeSaveGame();
    await repository.create({
      name: "Follower save",
      save: serializeSave(file),
      scenarioName: "test",
    });
    const key = `${databaseName}:changes`;
    expect(localStorage.getItem(key)).not.toBeNull();
    window.dispatchEvent(
      new StorageEvent("storage", { key, newValue: localStorage.getItem(key) }),
    );
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await other.list()).toHaveLength(1);
    other.close();
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
  });

  it("notifies subscribers after committed changes, without notifying failed writes", async () => {
    const listener = jest.fn();
    const unsubscribe = repository.subscribe(listener);
    await create();
    expect(listener).toHaveBeenCalledTimes(1);
    await expect(repository.rename("first", "", lease())).rejects.toMatchObject(
      { code: "invalid" },
    );
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await repository.rename("first", "Renamed", lease());
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("rolls back a canceled delete, including its queued cloud tombstone", async () => {
    await create();
    await repository.release(lease());
    await repository.bindCloud("first", "user");
    const abort = new AbortController();
    const remove = IDBObjectStore.prototype.delete;
    jest.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
      this: IDBObjectStore,
      key: IDBValidKey | IDBKeyRange,
    ) {
      const request = remove.call(this, key);
      if (this.name === "sessions") abort.abort();
      return request;
    });
    await expect(
      repository.delete("first", undefined, abort.signal),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
    expect((await repository.read("first")).metadata.id).toBe("first");
    expect(await repository.pendingCloudDeletes("user")).toEqual([]);
  });

  it("cancels a queued delete before it can acquire the database", async () => {
    await create();
    const abort = new AbortController();
    abort.abort();
    await expect(
      repository.delete("first", lease(), abort.signal),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
    expect((await repository.read("first")).metadata.id).toBe("first");
  });

  it("uses only indexed point operations to delete from a 10,000-save library", async () => {
    const first = await create();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(
          ["saves", "payloads"],
          "readwrite",
        );
        for (let index = 1; index < 10000; index++) {
          const id = `save-${index.toString().padStart(5, "0")}`;
          transaction
            .objectStore("saves")
            .put({ ...first.metadata, id } satisfies SaveMetadata);
          transaction.objectStore("payloads").put({ id, save: first.save });
        }
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      const get = jest.spyOn(IDBObjectStore.prototype, "get");
      const getAll = jest.spyOn(IDBObjectStore.prototype, "getAll");
      const cursor = jest.spyOn(IDBObjectStore.prototype, "openCursor");
      const remove = jest.spyOn(IDBObjectStore.prototype, "delete");
      await repository.delete("first", lease());
      expect(get.mock.calls).toEqual([["first"], ["first"]]);
      expect(remove.mock.calls).toEqual([["first"], ["first"], ["first"]]);
      expect(getAll).not.toHaveBeenCalled();
      expect(cursor).not.toHaveBeenCalled();
    } finally {
      database.close();
    }
    expect(await repository.list()).toHaveLength(9999);
  });
});
