import { isOlderSave, SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { encodeSave } from "./SaveEncoding";
import { canonicalRuleJson } from "./helpers/RuleIdentity";
import { saveOperationAborted, waitForSaveOperation } from "./SaveOperation";
import {
  assertSupportedSaveSchema,
  isResumableStatus,
  normalizeSaveName,
  parseSavedRunResult,
  SaveRepositoryError,
  sortSaves,
  validateStatusResult,
} from "./SaveModel";
import type {
  IncompatibleCloudSave,
  SaveGameType,
  SaveLease,
  SaveMetadata,
  SaveRecord,
  SavedRunResult,
  SaveStatus,
  GameType,
} from "./Types";

export { SaveRepositoryError } from "./SaveModel";
export const SAVE_DATABASE_NAME = "electrify-saves";
export const SAVE_DATABASE_VERSION = 3;
export const SAVE_LEASE_MS = 30_000;
// Keep former full-board records at their original key; this is not a migration.
export const TUTORIAL_CHAPTER_KEY = "tutorial-chapter";
const TUTORIAL_CAMPAIGN_CONFLICT =
  "Tutorial progress changed in another window. From the main menu, select Tutorial or Resume tutorial.";

type TutorialChapterEntry = {
  key: typeof TUTORIAL_CHAPTER_KEY;
  value: unknown;
};

interface SessionRecord {
  saveId: string;
  writerToken: string;
  expiresAt: number;
}

interface StoredPayload {
  id: string;
  save: unknown;
  result?: unknown;
}

/** Both snapshots have already passed the injected domain validator. */
function continuesCampaign(previous: GameType, next: GameType): boolean {
  const before = previous.campaign,
    after = next.campaign;
  if (
    !before ||
    !after ||
    after.generationIndex !== before.generationIndex + 1 ||
    next.scenarioId !== previous.scenarioId + 1 ||
    previous.seed !== next.seed ||
    previous.difficulty !== next.difficulty ||
    previous.startingYear !== next.startingYear ||
    previous.customerMarketSize !== next.customerMarketSize ||
    previous.date.minute > next.date.minute ||
    canonicalRuleJson(previous.location) !== canonicalRuleJson(next.location) ||
    after.completedTerms.length !== before.generationIndex + 1
  )
    return false;
  const closed = after.completedTerms[before.generationIndex];
  if (
    !closed ||
    (
      [
        "openingCustomers",
        "referenceRate",
        "peakMW",
        "northCapacityMW",
        "debtAllowance",
        "emissionsBudgetTonnes",
        "inheritedDemandMultiplier",
      ] as const
    ).some((field) => before[field] !== closed[field]) ||
    before.completedTerms.some(
      (term, index) =>
        canonicalRuleJson(term) !==
        canonicalRuleJson(after.completedTerms[index]),
    ) ||
    !previous.objectiveProgress
  )
    return false;
  // A debounced write may skip the paused boundary snapshot, but cannot replace evidence
  // already written by this same lease with another company's history.
  return previous.objectiveProgress.entries.every((entry) => {
    const archived = closed.objectiveProgress.entries.find(
      (candidate) => candidate.id === entry.id,
    );
    return (
      !!archived &&
      canonicalRuleJson(entry.observations) ===
        canonicalRuleJson(
          archived.observations.slice(0, entry.observations.length),
        )
    );
  });
}

export interface PendingCloudDelete {
  name?: string;
  backupOnly?: true;
  // Unlike the upload CAS version, this never follows a later acknowledgement.
  linkedVersion?: string;
  key: string;
  uid: string;
  id: string;
  version?: string;
  writerDeviceId?: string;
  writerLocalId?: string;
}

export interface CreateSaveOptions {
  id?: string;
  name: string;
  save: SaveGameType;
  scenarioName: string;
  status?: SaveStatus;
  result?: SavedRunResult;
  lastPlayedAt?: string;
  writerToken?: string;
}

interface RepositoryOptions {
  databaseName?: string;
  now?: () => number;
  leaseMs?: number;
}

export interface SaveRepositoryBackup {
  version: 1;
  saves: SaveMetadata[];
  payloads: { id: string; save: unknown; result?: unknown }[];
  sync: unknown[];
}

/** Random identity is browser bookkeeping, and never participates in seeded game outcomes. */
export function newSaveId(): string {
  const values = new Uint8Array(16);
  crypto.getRandomValues(values);
  return Array.from(values, (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

function databaseError(error: unknown): SaveRepositoryError {
  if (error instanceof SaveRepositoryError) return error;
  const name =
    error && typeof error === "object" && "name" in error ? error.name : "";
  return name === "QuotaExceededError"
    ? new SaveRepositoryError(
        "quota",
        "Browser storage is full. Export a save or delete an older game, then retry.",
      )
    : new SaveRepositoryError(
        "unavailable",
        "Browser storage is unavailable. Retry or export your current game.",
      );
}

/**
 * Native IndexedDB boundary. Validators are injected to keep the repository independent of the
 * catalogue, reducer and Store. Every promise resolves after the whole transaction commits.
 */
export class SaveRepository {
  private database?: IDBDatabase;
  private opening?: Promise<void>;
  private channel?: BroadcastChannel;
  private listeners = new Set<() => void>();
  private readonly databaseName: string;
  private readonly now: () => number;
  private readonly leaseMs: number;

  constructor(
    private readonly parseSave: (raw: unknown) => SaveGameType | null,
    options: RepositoryOptions = {},
  ) {
    this.databaseName = options.databaseName || SAVE_DATABASE_NAME;
    this.now = options.now || Date.now;
    this.leaseMs = options.leaseMs || SAVE_LEASE_MS;
  }

  initialize(): Promise<void> {
    if (this.database) return Promise.resolve();
    if (this.opening) return this.opening;
    this.opening = new Promise<void>((resolve, reject) => {
      let abandoned = false;
      let request: IDBOpenDBRequest;
      try {
        if (typeof indexedDB === "undefined")
          throw new Error("IndexedDB unavailable");
        request = indexedDB.open(this.databaseName, SAVE_DATABASE_VERSION);
      } catch (error) {
        reject(databaseError(error));
        return;
      }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("saves")) {
          database.createObjectStore("saves", { keyPath: "id" });
          database.createObjectStore("payloads", { keyPath: "id" });
          database.createObjectStore("sessions", { keyPath: "saveId" });
        }
        if (!database.objectStoreNames.contains("sync"))
          database.createObjectStore("sync", { keyPath: "key" });
        request
          .transaction!.objectStore("payloads")
          .createIndex("schemaVersion", "save.schemaVersion");
      };
      request.onerror = () => reject(databaseError(request.error));
      request.onblocked = () => {
        abandoned = true;
        reject(
          new SaveRepositoryError(
            "unavailable",
            "Reload other Electrify tabs, then retry opening saved games.",
          ),
        );
      };
      request.onsuccess = () => {
        if (abandoned) {
          request.result.close();
          return;
        }
        this.database = request.result;
        this.database.onversionchange = () => this.close();
        if (typeof BroadcastChannel !== "undefined") {
          try {
            this.channel = new BroadcastChannel(`${this.databaseName}:changes`);
            this.channel.onmessage = () => this.emit();
          } catch (_error) {
            // Focus refresh remains available when browser privacy settings block notifications.
          }
        }
        if (!this.channel && typeof window !== "undefined")
          window.addEventListener("storage", this.storageChanged);
        resolve();
      };
    }).catch((error) => {
      this.opening = undefined;
      throw error;
    });
    return this.opening;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.database?.close();
    this.database = undefined;
    this.opening = undefined;
    this.channel?.close();
    this.channel = undefined;
    if (typeof window !== "undefined")
      window.removeEventListener("storage", this.storageChanged);
  }

  private storageChanged = (event: StorageEvent) => {
    if (event.key === `${this.databaseName}:changes`) this.emit();
  };

  private emit(): void {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch (_error) {
        // A notification failure cannot turn an already committed save into a failed write.
      }
    });
  }

  private changed(): void {
    this.emit();
    try {
      if (this.channel) this.channel.postMessage("changed");
      else if (typeof window !== "undefined")
        window.localStorage.setItem(
          `${this.databaseName}:changes`,
          `${Date.now()}:${Math.random()}`,
        );
    } catch (_error) {
      // Broadcast is a refresh hint; transactions enforce ownership and focus refresh recovers it.
    }
  }

  private async transaction<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (
      transaction: IDBTransaction,
      done: (result: T) => void,
      request: <V>(
        request: IDBRequest<V>,
        callback: (value: V) => void,
      ) => void,
      fail: (error: unknown) => void,
    ) => void,
    signal?: AbortSignal,
  ): Promise<T> {
    await waitForSaveOperation(this.initialize(), signal);
    if (signal?.aborted) throw saveOperationAborted();
    return new Promise<T>((resolve, reject) => {
      let transaction: IDBTransaction;
      try {
        transaction = this.database!.transaction(stores, mode);
      } catch (error) {
        reject(databaseError(error));
        return;
      }
      let result: T;
      let failure: SaveRepositoryError | undefined;
      const fail = (error: unknown) => {
        failure = databaseError(error);
        try {
          transaction.abort();
        } catch (_error) {
          cleanup();
          reject(failure);
        }
      };
      const abort = () => {
        try {
          transaction.abort();
        } catch {
          // A committed transaction must still report success, even if cancellation arrived late.
        }
      };
      const cleanup = () => signal?.removeEventListener("abort", abort);
      transaction.oncomplete = () => {
        cleanup();
        resolve(result);
      };
      transaction.onabort = () => {
        cleanup();
        reject(
          signal?.aborted
            ? saveOperationAborted()
            : failure || databaseError(transaction.error),
        );
      };
      signal?.addEventListener("abort", abort, { once: true });
      transaction.onerror = () => {
        /* onabort reports request failures after rollback. */
      };
      const request = <V>(
        pending: IDBRequest<V>,
        callback: (value: V) => void,
      ) => {
        pending.onsuccess = () => {
          try {
            callback(pending.result);
          } catch (error) {
            fail(error);
          }
        };
      };
      try {
        work(
          transaction,
          (value) => {
            result = value;
          },
          request,
          fail,
        );
      } catch (error) {
        fail(error);
      }
    });
  }

  list(): Promise<SaveMetadata[]> {
    return this.transaction<SaveMetadata[]>(
      ["saves", "payloads"],
      "readonly",
      (tx, done, request) => {
        // Read only index keys, even for saves created before the index existed.
        const older = new Set<IDBValidKey>();
        const index = tx.objectStore("payloads").index("schemaVersion");
        request(
          index.openKeyCursor(
            IDBKeyRange.bound(0, SAVE_SCHEMA_VERSION, false, true),
          ),
          (cursor) => {
            if (cursor) {
              if (isOlderSave({ schemaVersion: cursor.key }))
                older.add(cursor.primaryKey);
              cursor.continue();
              return;
            }
            request(
              tx.objectStore("saves").getAll(),
              (entries: SaveMetadata[]) => {
                for (const entry of entries) {
                  if (older.has(entry.id)) entry.unsupported = true;
                  else delete entry.unsupported;
                }
                done(sortSaves(entries));
              },
            );
          },
        );
      },
    );
  }

  /** One committed image, including deletion queues and damaged data kept for recovery. */
  backup(): Promise<SaveRepositoryBackup> {
    if (process.env.REACT_APP_DESKTOP !== "true")
      return Promise.reject(
        new SaveRepositoryError(
          "unavailable",
          "Desktop backups are unavailable in the browser build.",
        ),
      );
    return this.transaction(
      ["saves", "payloads", "sync"],
      "readonly",
      (tx, done, request) => {
        request(tx.objectStore("saves").getAll(), (saves: SaveMetadata[]) => {
          request(
            tx.objectStore("payloads").getAll(),
            (payloads: StoredPayload[]) => {
              request(tx.objectStore("sync").getAll(), (sync: unknown[]) => {
                done({ version: 1, saves, payloads, sync });
              });
            },
          );
        });
      },
    );
  }

  /** Restore a lost browser database only; an existing database can contain newer commits. */
  async restoreBackup(raw: unknown): Promise<void> {
    if (process.env.REACT_APP_DESKTOP !== "true")
      throw new SaveRepositoryError(
        "unavailable",
        "Desktop backups are unavailable in the browser build.",
      );
    if (!raw || typeof raw !== "object")
      throw new SaveRepositoryError(
        "invalid",
        "The desktop save backup is invalid.",
      );
    const backup = raw as SaveRepositoryBackup;
    if (
      backup.version !== 1 ||
      !Array.isArray(backup.saves) ||
      !Array.isArray(backup.payloads) ||
      !Array.isArray(backup.sync)
    )
      throw new SaveRepositoryError(
        "invalid",
        "The desktop save backup is invalid.",
      );
    const initialized = await this.transaction<boolean>(
      ["saves", "sync"],
      "readonly",
      (tx, done, request) => {
        request(tx.objectStore("saves").count(), (saves: number) => {
          request(tx.objectStore("sync").count(), (sync: number) =>
            done(!!(saves || sync)),
          );
        });
      },
    );
    if (initialized) return;
    const ids = new Set<string>();
    for (const metadata of backup.saves) {
      if (
        !metadata ||
        typeof metadata.id !== "string" ||
        !/^[a-f0-9]{32}$/.test(metadata.id) ||
        ids.has(metadata.id)
      )
        throw new SaveRepositoryError(
          "invalid",
          "The desktop save backup has invalid identities.",
        );
      ids.add(metadata.id);
      normalizeSaveName(metadata.name);
      // Payloads are restored as committed, without decoding: the mirror deliberately keeps
      // damaged or newer-schema saves for recovery, and rejecting one would block startup.
    }
    for (const entry of backup.sync) {
      if (
        !entry ||
        typeof entry !== "object" ||
        !("key" in entry) ||
        typeof entry.key !== "string"
      )
        throw new SaveRepositoryError(
          "invalid",
          "The desktop save backup has invalid sync data.",
        );
    }
    await this.transaction<void>(
      ["saves", "payloads", "sync"],
      "readwrite",
      (tx, done, request) => {
        request(tx.objectStore("saves").count(), (count: number) => {
          if (count) return done(undefined);
          backup.saves.forEach((entry) => tx.objectStore("saves").put(entry));
          backup.payloads
            .filter((entry) => ids.has(entry?.id))
            .forEach((entry) => tx.objectStore("payloads").put(entry));
          backup.sync.forEach((entry) => tx.objectStore("sync").put(entry));
          done(undefined);
        });
      },
    );
    this.changed();
  }

  markDesktopInitialized(): Promise<void> {
    if (process.env.REACT_APP_DESKTOP !== "true")
      return Promise.reject(
        new SaveRepositoryError(
          "unavailable",
          "Desktop backups are unavailable in the browser build.",
        ),
      );
    return this.transaction(["sync"], "readwrite", (tx, done) => {
      tx.objectStore("sync").put({ key: "desktop-initialized", value: true });
      done(undefined);
    });
  }

  /** Native bootstrap only: Electron guarantees one game window and one running instance. */
  recoverDesktopWriterLeases(): Promise<void> {
    if (process.env.REACT_APP_DESKTOP !== "true")
      return Promise.reject(
        new SaveRepositoryError(
          "unavailable",
          "Desktop backups are unavailable in the browser build.",
        ),
      );
    return this.transaction(["sessions"], "readwrite", (tx, done) => {
      tx.objectStore("sessions").clear();
      done(undefined);
    });
  }

  readTutorialChapter(): Promise<unknown> {
    return this.transaction(["sync"], "readonly", (tx, done, request) =>
      request(
        tx.objectStore("sync").get(TUTORIAL_CHAPTER_KEY),
        (entry: TutorialChapterEntry | undefined) => done(entry?.value),
      ),
    );
  }

  /** The stable chapter ID is the only stored tutorial progress. */
  async writeTutorialChapter(
    previous: unknown,
    chapterId: number,
  ): Promise<void> {
    if (!Number.isSafeInteger(chapterId) || chapterId < 0)
      throw new SaveRepositoryError(
        "invalid",
        "This tutorial chapter is unavailable.",
      );
    await this.transaction<void>(["sync"], "readwrite", (tx, done, request) => {
      const sync = tx.objectStore("sync");
      request(
        sync.get(TUTORIAL_CHAPTER_KEY),
        (entry: TutorialChapterEntry | undefined) => {
          const current = entry?.value;
          // Only numbers are valid progress. A confirmed restart may replace malformed
          // data, but not an otherwise valid chapter selected in another window.
          if (
            !Object.is(current, previous) &&
            (typeof current === "number" ||
              typeof previous === "number" ||
              current === undefined ||
              previous === undefined)
          )
            throw new SaveRepositoryError(
              "conflict",
              TUTORIAL_CAMPAIGN_CONFLICT,
            );
          sync.put({ key: TUTORIAL_CHAPTER_KEY, value: chapterId });
          done(undefined);
        },
      );
    });
    this.changed();
  }

  private summary(
    metadata: SaveMetadata,
    save: SaveGameType,
    scenarioName: string,
  ): SaveMetadata {
    return {
      ...metadata,
      savedAt: save.savedAt,
      scenarioId: save.game.scenarioId,
      scenarioName,
      locationName: save.game.location.name,
      difficulty: save.game.difficulty,
      date: { month: save.game.date.month, year: save.game.date.year },
    };
  }

  private prepare(
    save: SaveGameType,
    status: SaveStatus,
    result?: SavedRunResult,
  ): { save: SaveGameType; result?: SavedRunResult; wire: unknown } {
    const validSave = this.parseSave(save);
    const validResult =
      result === undefined ? undefined : parseSavedRunResult(result);
    if (
      !validSave ||
      validResult === null ||
      !validateStatusResult(status, validResult, validSave.game)
    ) {
      throw new SaveRepositoryError("invalid", "This game could not be saved.");
    }
    return {
      save: validSave,
      result: validResult,
      wire: encodeSave(validSave),
    };
  }

  private decode(
    metadata: SaveMetadata | undefined,
    payload: StoredPayload | undefined,
  ): SaveRecord {
    if (!metadata || !payload)
      throw new SaveRepositoryError(
        "missing",
        "This saved game was deleted or is no longer available.",
      );
    assertSupportedSaveSchema(payload.save);
    const save = this.parseSave(payload.save);
    const result =
      payload.result === undefined
        ? undefined
        : parseSavedRunResult(payload.result);
    if (
      !save ||
      result === null ||
      !validateStatusResult(metadata.status, result, save.game) ||
      metadata.scenarioId !== save.game.scenarioId ||
      metadata.difficulty !== save.game.difficulty ||
      !Number.isSafeInteger(metadata.revision) ||
      metadata.revision < 1
    ) {
      throw new SaveRepositoryError(
        "invalid",
        "This saved game is invalid and cannot be opened.",
      );
    }
    return { metadata, save, ...(result === undefined ? {} : { result }) };
  }

  async create(options: CreateSaveOptions): Promise<SaveRecord> {
    const name = normalizeSaveName(options.name);
    const status = options.status || "inProgress";
    const prepared = this.prepare(options.save, status, options.result);
    const id = options.id || newSaveId();
    const metadata = this.summary(
      {
        id,
        name,
        createdAt: new Date(this.now()).toISOString(),
        ...(options.lastPlayedAt ? { lastPlayedAt: options.lastPlayedAt } : {}),
        savedAt: prepared.save.savedAt,
        revision: 1,
        status,
        scenarioId: prepared.save.game.scenarioId,
        scenarioName: options.scenarioName,
        locationName: prepared.save.game.location.name,
        difficulty: prepared.save.game.difficulty,
        date: {
          month: prepared.save.game.date.month,
          year: prepared.save.game.date.year,
        },
      },
      prepared.save,
      options.scenarioName,
    );
    const record = await this.transaction<SaveRecord>(
      ["saves", "payloads", "sessions"],
      "readwrite",
      (tx, done, request) => {
        request(tx.objectStore("saves").get(id), (existing) => {
          if (existing)
            throw new SaveRepositoryError(
              "conflict",
              "A save with this identity already exists.",
            );
          tx.objectStore("saves").add(metadata);
          tx.objectStore("payloads").add({
            id,
            save: prepared.wire,
            result: prepared.result,
          });
          if (options.writerToken && isResumableStatus(status)) {
            tx.objectStore("sessions").put({
              saveId: id,
              writerToken: options.writerToken,
              expiresAt: this.now() + this.leaseMs,
            });
          }
          done({
            metadata,
            save: prepared.save,
            ...(prepared.result ? { result: prepared.result } : {}),
          });
        });
      },
    );
    this.changed();
    return record;
  }

  async read(id: string): Promise<SaveRecord> {
    const [metadata, payload] = await this.transaction<
      [SaveMetadata | undefined, StoredPayload | undefined]
    >(["saves", "payloads"], "readonly", (tx, done, request) => {
      request(
        tx.objectStore("saves").get(id),
        (metadata: SaveMetadata | undefined) => {
          request(
            tx.objectStore("payloads").get(id),
            (payload: StoredPayload | undefined) => done([metadata, payload]),
          );
        },
      );
    });
    return this.decode(metadata, payload);
  }

  /** Recovery export preserves damaged data without treating it as a playable game. */
  readRaw(id: string): Promise<{ metadata: SaveMetadata; payload: unknown }> {
    return this.transaction<{ metadata: SaveMetadata; payload: unknown }>(
      ["saves", "payloads"],
      "readonly",
      (tx, done, request) => {
        request(
          tx.objectStore("saves").get(id),
          (metadata: SaveMetadata | undefined) => {
            if (!metadata) {
              throw new SaveRepositoryError(
                "missing",
                "This saved game is no longer available.",
              );
            }
            request(tx.objectStore("payloads").get(id), (payload: unknown) =>
              done({ metadata, payload }),
            );
          },
        );
      },
    );
  }

  async prepareResume(
    id: string,
    writerToken: string,
    expectedRevision?: number,
  ): Promise<{ record: SaveRecord; lease: SaveLease }> {
    const candidate = await this.transaction<{
      metadata: SaveMetadata;
      payload: StoredPayload;
      lease: SaveLease;
    }>(["saves", "payloads", "sessions"], "readwrite", (tx, done, request) => {
      request(
        tx.objectStore("saves").get(id),
        (metadata: SaveMetadata | undefined) => {
          if (!metadata)
            throw new SaveRepositoryError(
              "missing",
              "This saved game is no longer available.",
            );
          if (!isResumableStatus(metadata.status))
            throw new SaveRepositoryError(
              "invalid",
              "This game has ended. View its result instead.",
            );
          if (
            expectedRevision !== undefined &&
            metadata.revision !== expectedRevision
          )
            throw new SaveRepositoryError(
              "conflict",
              "This game changed in another tab. Reopen its latest save.",
            );
          request(
            tx.objectStore("payloads").get(id),
            (payload: StoredPayload | undefined) => {
              if (!payload)
                throw new SaveRepositoryError(
                  "missing",
                  "This saved game's data is no longer available.",
                );
              request(
                tx.objectStore("sessions").get(id),
                (owner: SessionRecord | undefined) => {
                  if (
                    owner &&
                    owner.expiresAt > this.now() &&
                    owner.writerToken !== writerToken
                  )
                    throw new SaveRepositoryError(
                      "conflict",
                      "This game is open in another tab.",
                    );
                  tx.objectStore("sessions").put({
                    saveId: id,
                    writerToken,
                    expiresAt: this.now() + this.leaseMs,
                  });
                  done({
                    metadata,
                    payload,
                    lease: {
                      saveId: id,
                      writerToken,
                      revision: metadata.revision,
                    },
                  });
                },
              );
            },
          );
        },
      );
    });
    try {
      return {
        record: this.decode(candidate.metadata, candidate.payload),
        lease: candidate.lease,
      };
    } catch (error) {
      await this.release(candidate.lease);
      throw error;
    }
  }

  private guard(
    metadata: SaveMetadata | undefined,
    owner: SessionRecord | undefined,
    lease?: SaveLease,
  ): SaveMetadata {
    if (!metadata)
      throw new SaveRepositoryError(
        "missing",
        "This saved game is no longer available.",
      );
    if (lease) {
      if (
        metadata.revision !== lease.revision ||
        owner?.writerToken !== lease.writerToken ||
        owner.expiresAt <= this.now()
      ) {
        throw new SaveRepositoryError(
          "conflict",
          "This game changed or its session expired. Reopen its latest save; you can export your current progress.",
        );
      }
    } else if (owner && owner.expiresAt > this.now()) {
      throw new SaveRepositoryError(
        "conflict",
        "This game is open in another tab.",
      );
    }
    return metadata;
  }

  private mutate<T>(
    id: string,
    lease: SaveLease | undefined,
    mutation: (tx: IDBTransaction, metadata: SaveMetadata) => T,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.transaction<T>(
      ["saves", "payloads", "sessions", "sync"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("saves").get(id),
          (metadata: SaveMetadata | undefined) => {
            request(
              tx.objectStore("sessions").get(id),
              (owner: SessionRecord | undefined) =>
                done(mutation(tx, this.guard(metadata, owner, lease))),
            );
          },
        );
      },
      signal,
    );
  }

  async markOpened(lease: SaveLease): Promise<SaveLease> {
    const metadata = await this.mutate(lease.saveId, lease, (tx, metadata) => {
      if (!isResumableStatus(metadata.status))
        throw new SaveRepositoryError("invalid", "This game has ended.");
      const next = {
        ...metadata,
        lastPlayedAt: new Date(this.now()).toISOString(),
        revision: metadata.revision + 1,
      };
      tx.objectStore("saves").put(next);
      tx.objectStore("sessions").put({
        saveId: lease.saveId,
        writerToken: lease.writerToken,
        expiresAt: this.now() + this.leaseMs,
      });
      return next;
    });
    this.changed();
    return { ...lease, revision: metadata.revision };
  }

  renew(lease: SaveLease): Promise<void> {
    return this.transaction<void>(
      ["saves", "sessions"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("saves").get(lease.saveId),
          (metadata: SaveMetadata | undefined) => {
            if (!metadata)
              throw new SaveRepositoryError(
                "missing",
                "This saved game is no longer available.",
              );
            if (
              metadata.revision !== lease.revision ||
              !isResumableStatus(metadata.status)
            )
              throw new SaveRepositoryError(
                "conflict",
                "This game changed in another tab. Reopen its latest save.",
              );
            request(
              tx.objectStore("sessions").get(lease.saveId),
              (owner: SessionRecord | undefined) => {
                if (
                  owner &&
                  owner.expiresAt > this.now() &&
                  owner.writerToken !== lease.writerToken
                )
                  throw new SaveRepositoryError(
                    "conflict",
                    "This game is open in another tab.",
                  );
                tx.objectStore("sessions").put({
                  saveId: lease.saveId,
                  writerToken: lease.writerToken,
                  expiresAt: this.now() + this.leaseMs,
                });
                done(undefined);
              },
            );
          },
        );
      },
    );
  }

  async rename(
    id: string,
    name: string,
    lease?: SaveLease,
  ): Promise<SaveMetadata> {
    const validName = normalizeSaveName(name);
    const metadata = await this.mutate(id, lease, (tx, metadata) => {
      const next = {
        ...metadata,
        name: validName,
        revision: metadata.revision + 1,
      };
      tx.objectStore("saves").put(next);
      return next;
    });
    this.changed();
    return metadata;
  }

  async writeSnapshot(
    lease: SaveLease,
    save: SaveGameType,
    scenarioName: string,
  ): Promise<SaveMetadata> {
    // Encode before opening the transaction: expensive work cannot extend its active lifetime.
    const validSave = this.parseSave(save);
    if (!validSave)
      throw new SaveRepositoryError("invalid", "This game could not be saved.");
    const wire = encodeSave(validSave);
    const metadata = await this.transaction<SaveMetadata>(
      ["saves", "payloads", "sessions"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("saves").get(lease.saveId),
          (metadata: SaveMetadata | undefined) => {
            request(
              tx.objectStore("sessions").get(lease.saveId),
              (owner: SessionRecord | undefined) => {
                const current = this.guard(metadata, owner, lease);
                if (!isResumableStatus(current.status))
                  throw new SaveRepositoryError(
                    "invalid",
                    "This game has ended and can no longer be updated.",
                  );
                if (current.difficulty !== validSave.game.difficulty)
                  throw new SaveRepositoryError(
                    "invalid",
                    "This snapshot belongs to a different game.",
                  );
                request(
                  tx.objectStore("payloads").get(lease.saveId),
                  (payload: StoredPayload | undefined) => {
                    if (!payload)
                      throw new SaveRepositoryError(
                        "missing",
                        "This saved game's data is no longer available.",
                      );
                    if (current.scenarioId !== validSave.game.scenarioId) {
                      const previous = this.parseSave(payload.save);
                      if (
                        !previous ||
                        previous.game.scenarioId !== current.scenarioId ||
                        !continuesCampaign(previous.game, validSave.game)
                      )
                        throw new SaveRepositoryError(
                          "invalid",
                          "This snapshot belongs to a different game.",
                        );
                    }
                    const result =
                      payload.result === undefined
                        ? undefined
                        : parseSavedRunResult(payload.result);
                    if (
                      result === null ||
                      !validateStatusResult(
                        current.status,
                        result,
                        validSave.game,
                      )
                    )
                      throw new SaveRepositoryError(
                        "invalid",
                        "This saved game's result is invalid.",
                      );
                    const next = this.summary(
                      { ...current, revision: current.revision + 1 },
                      validSave,
                      scenarioName,
                    );
                    tx.objectStore("saves").put(next);
                    tx.objectStore("payloads").put({
                      id: lease.saveId,
                      save: wire,
                      result,
                    });
                    tx.objectStore("sessions").put({
                      saveId: lease.saveId,
                      writerToken: lease.writerToken,
                      expiresAt: this.now() + this.leaseMs,
                    });
                    done(next);
                  },
                );
              },
            );
          },
        );
      },
    );
    this.changed();
    return metadata;
  }

  async recordOutcome(
    lease: SaveLease,
    save: SaveGameType,
    scenarioName: string,
    result: SavedRunResult,
  ): Promise<SaveMetadata> {
    const prepared = this.prepare(save, result.outcome, result);
    const metadata = await this.mutate(lease.saveId, lease, (tx, metadata) => {
      if (!isResumableStatus(metadata.status))
        throw new SaveRepositoryError(
          "invalid",
          "This game has already ended.",
        );
      if (
        metadata.scenarioId !== prepared.save.game.scenarioId ||
        metadata.difficulty !== prepared.save.game.difficulty
      )
        throw new SaveRepositoryError(
          "invalid",
          "This result belongs to a different game.",
        );
      const next = this.summary(
        {
          ...metadata,
          status: result.outcome,
          revision: metadata.revision + 1,
        },
        prepared.save,
        scenarioName,
      );
      tx.objectStore("saves").put(next);
      tx.objectStore("payloads").put({
        id: lease.saveId,
        save: prepared.wire,
        result: prepared.result,
      });
      if (isResumableStatus(result.outcome)) {
        tx.objectStore("sessions").put({
          saveId: lease.saveId,
          writerToken: lease.writerToken,
          expiresAt: this.now() + this.leaseMs,
        });
      } else tx.objectStore("sessions").delete(lease.saveId);
      return next;
    });
    this.changed();
    return metadata;
  }

  async delete(
    id: string,
    lease?: SaveLease,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.mutate(
      id,
      lease,
      (tx, metadata) => {
        if (metadata.cloud) {
          const { uid, id: cloudId, version, writerDeviceId } = metadata.cloud;
          tx.objectStore("sync").put({
            key: `${uid}:${cloudId}`,
            uid,
            id: cloudId,
            version,
            linkedVersion:
              metadata.cloud.syncedRevision === metadata.revision
                ? version
                : undefined,
            writerDeviceId,
            name: metadata.name,
            writerLocalId: metadata.id,
          });
        }
        tx.objectStore("saves").delete(id);
        tx.objectStore("payloads").delete(id);
        tx.objectStore("sessions").delete(id);
      },
      signal,
    );
    this.changed();
  }

  release(lease: SaveLease): Promise<void> {
    return this.transaction<void>(
      ["sessions"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("sessions").get(lease.saveId),
          (owner: SessionRecord | undefined) => {
            if (owner?.writerToken === lease.writerToken)
              tx.objectStore("sessions").delete(lease.saveId);
            done(undefined);
          },
        );
      },
    );
  }

  /** Bind before uploading, so a concurrent local deletion always queues a cloud deletion. */
  async bindCloud(
    id: string,
    uid: string,
    cloudId = id,
    expected?: SaveMetadata,
  ): Promise<boolean> {
    const writerDeviceId = await this.transaction<string>(
      ["sync"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("sync").get("device"),
          (record: { value: string } | undefined) => {
            const value = record?.value || newSaveId();
            if (!record) tx.objectStore("sync").put({ key: "device", value });
            done(value);
          },
        );
      },
    );
    return this.transaction<boolean>(
      ["saves"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("saves").get(id),
          (metadata: SaveMetadata | undefined) => {
            if (
              expected &&
              (metadata?.cloud?.uid !== expected.cloud?.uid ||
                metadata?.cloud?.id !== expected.cloud?.id ||
                metadata?.cloud?.version !== expected.cloud?.version)
            ) {
              done(false);
              return;
            }
            if (!metadata || (metadata.cloud && metadata.cloud.uid !== uid))
              throw new SaveRepositoryError(
                "conflict",
                "This save belongs to another account.",
              );
            tx.objectStore("saves").put({
              ...metadata,
              cloud:
                metadata.cloud?.id === cloudId
                  ? { ...metadata.cloud, writerDeviceId }
                  : { uid, id: cloudId, writerDeviceId },
            });
            done(true);
          },
        );
      },
    );
  }

  async acknowledgeCloud(
    id: string,
    uid: string,
    cloudId: string,
    revision: number,
    version: string,
    checkpoint?: Pick<
      NonNullable<SaveMetadata["cloud"]>,
      "uploadedAt" | "uploadedMinute"
    >,
  ): Promise<void> {
    await this.transaction<void>(
      ["saves", "sync"],
      "readwrite",
      (tx, done, request) => {
        request(
          tx.objectStore("saves").get(id),
          (metadata: SaveMetadata | undefined) => {
            if (metadata?.cloud?.uid === uid && metadata.cloud.id === cloudId) {
              if ((metadata.cloud.syncedRevision || 0) > revision) {
                done(undefined);
                return;
              }
              tx.objectStore("saves").put({
                ...metadata,
                cloud: {
                  uid,
                  id: cloudId,
                  version,
                  syncedRevision: revision,
                  writerDeviceId: metadata.cloud.writerDeviceId,
                  uploadedAt:
                    checkpoint?.uploadedAt ?? metadata.cloud.uploadedAt,
                  uploadedMinute:
                    checkpoint?.uploadedMinute ?? metadata.cloud.uploadedMinute,
                },
              });
            } else {
              // Deletion can commit while the upload is in flight. Persist its new cloud version.
              request(
                tx.objectStore("sync").get(`${uid}:${cloudId}`),
                (pending: PendingCloudDelete | undefined) => {
                  if (pending)
                    tx.objectStore("sync").put({ ...pending, version });
                },
              );
            }
            done(undefined);
          },
        );
      },
    );
  }

  // Keep these separate from device deletions, which can follow an in-flight upload.
  queueBackupDelete(
    uid: string,
    { id, version, name }: IncompatibleCloudSave,
  ): Promise<void> {
    return this.transaction(["sync"], "readwrite", (tx, done) => {
      const deletion: PendingCloudDelete = {
        key: JSON.stringify([uid, id, version]),
        uid,
        id,
        version,
        name,
        backupOnly: true,
      };
      tx.objectStore("sync").put(deletion);
      done(undefined);
    });
  }

  /** Replace the in-memory desktop head synchronously while the sync store's
   * read transaction still excludes a concurrent queueBackupDelete commit. */
  captureUnlessDeletingBackup(
    uid: string,
    id: string,
    capture: () => void,
  ): Promise<void> {
    return this.transaction(["sync"], "readonly", (tx, done, request) => {
      request(
        tx.objectStore("sync").getAll(),
        (entries: PendingCloudDelete[]) => {
          if (
            !entries.some(
              (entry) =>
                entry.uid === uid && entry.id === id && entry.backupOnly,
            )
          )
            capture();
          done(undefined);
        },
      );
    });
  }

  pendingCloudDeletes(uid: string): Promise<PendingCloudDelete[]> {
    return this.transaction(["sync"], "readonly", (tx, done, request) => {
      request(
        tx.objectStore("sync").getAll(),
        (entries: PendingCloudDelete[]) =>
          done(entries.filter((entry) => entry.uid === uid)),
      );
    });
  }

  clearCloudDelete(key: string): Promise<void> {
    return this.transaction(["sync"], "readwrite", (tx, done) => {
      tx.objectStore("sync").delete(key);
      done(undefined);
    });
  }

  /** Cloud restore never replaces a live writer or a revision edited during the download. */
  async applyCloud(
    uid: string,
    cloudId: string,
    version: string,
    record: SaveRecord | null,
    expected?: SaveMetadata,
  ): Promise<boolean> {
    const prepared = record
      ? this.prepare(record.save, record.metadata.status, record.result)
      : undefined;
    const applied = await this.transaction<boolean>(
      ["saves", "payloads", "sessions", "sync"],
      "readwrite",
      (tx, done, request) => {
        request(tx.objectStore("saves").getAll(), (entries: SaveMetadata[]) => {
          // Dedupe by cloud identity inside the transaction, including when the
          // same cloud ID was restored under a different local ID after a fork.
          if (
            !expected &&
            entries.some(
              (entry) => entry.cloud?.uid === uid && entry.cloud.id === cloudId,
            )
          ) {
            done(false);
            return;
          }
          const id =
            expected?.id ||
            (entries.some((entry) => entry.id === cloudId)
              ? newSaveId()
              : cloudId);
          const current = entries.find((entry) => entry.id === id);
          if (
            expected
              ? current?.revision !== expected.revision ||
                current?.cloud?.version !== expected.cloud?.version ||
                current?.cloud?.id !== expected.cloud?.id ||
                current?.cloud?.uid !== expected.cloud?.uid
              : !!current
          ) {
            done(false);
            return;
          }
          // Deletion is only valid for the exact clean link observed by reconciliation.
          if (
            !record &&
            (!current?.cloud ||
              current.cloud.uid !== uid ||
              current.cloud.id !== cloudId ||
              current.cloud.syncedRevision !== current.revision)
          ) {
            done(false);
            return;
          }
          request(
            tx.objectStore("sessions").get(id),
            (owner: SessionRecord | undefined) => {
              if (owner && owner.expiresAt > this.now()) {
                done(false);
                return;
              }
              request(
                tx.objectStore("sync").get(`${uid}:${cloudId}`),
                (pending: PendingCloudDelete | undefined) => {
                  if (pending) {
                    done(false);
                    return;
                  }
                  if (record && prepared) {
                    const revision = (current?.revision || 0) + 1;
                    tx.objectStore("saves").put({
                      ...record.metadata,
                      id,
                      name: normalizeSaveName(record.metadata.name),
                      revision,
                      cloud: {
                        uid,
                        id: cloudId,
                        version,
                        syncedRevision: revision,
                        uploadedAt: this.now(),
                        uploadedMinute: record.save.game.date.minute,
                      },
                    });
                    tx.objectStore("payloads").put({
                      id,
                      save: prepared.wire,
                      result: prepared.result,
                    });
                  } else {
                    tx.objectStore("saves").delete(id);
                    tx.objectStore("payloads").delete(id);
                  }
                  tx.objectStore("sessions").delete(id);
                  done(true);
                },
              );
            },
          );
        });
      },
    );
    if (applied) this.changed();
    return applied;
  }
}
