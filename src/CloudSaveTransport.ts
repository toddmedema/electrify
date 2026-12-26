import { measureFirestoreRead, recordFirestoreRead } from "./FirestoreReads";
import {
  collection,
  doc,
  getDocsFromServer,
  onSnapshot,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
  Timestamp,
  writeBatch,
} from "firebase/firestore";
import { getDb } from "./Globals";
import { encodeSaveFile, MAX_SAVE_FILE_BYTES } from "./SaveFile";
import { parseSave } from "./SaveGame";
import { SaveRepositoryError, validateSaveFileEnvelope } from "./SaveModel";
import { newSaveId } from "./SaveRepository";
import type { SaveFileType, SaveMetadata, SaveRecord } from "./Types";

export const SHARE_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
export const SHARE_ID_PATTERN = /^[A-Za-z0-9]{10}$/;
const CHUNK_CHARACTERS = 150_000;
export class CloudConflict extends Error {}

export interface CloudSaveHead {
  id: string;
  version: string;
  deleted: boolean;
  /** Steam merges record the versions retained under their own IDs here. */
  ancestors?: string[];
  backupOnly?: boolean;
  /** Explicitly deleted linked game versions on a backup-only marker. */
  deleteVersions?: string[];
  chunks: string[];
  metadata?: SaveMetadata;
  garbage?: string[];
  invalid?: boolean;
  writerDeviceId?: string;
  writerLocalId?: string;
  sourceRevision?: number;
  uploadedAt?: number;
  uploadedMinute?: number;
}
export interface CloudSaveTransport {
  /** Only recover missing games when some device histories could not be read. */
  readonly recoveryOnly?: boolean;
  list(uid: string): Promise<CloudSaveHead[]>;
  subscribe?(
    uid: string,
    changed: () => void,
    failed: (error: Error) => void,
  ): () => void;
  read(head: CloudSaveHead): Promise<SaveRecord>;
  /** Steam merges local and remote markers. Confirm the target remotely before clearing its intent. */
  ensureDeletionTarget?(
    uid: string,
    listed: CloudSaveHead,
    linkedVersion: string,
  ): Promise<CloudSaveHead>;
  write(
    uid: string,
    id: string,
    expected: string | undefined,
    record: SaveRecord | null,
    backupOnly?: boolean,
    deleteVersions?: string[],
    /** Verified clean link for an ordinary game deletion, independent of CAS. */
    linkedVersion?: string,
  ): Promise<string>;
}

/** Cryptographic, unbiased base62; this identity never affects simulation randomness. */
export function newShareId(): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  while (id.length < 10) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    for (const byte of bytes) {
      if (byte < 248 && id.length < 10) id += alphabet[byte % 62];
    }
  }
  return id;
}

export function saveChunks(file: SaveFileType): string[] {
  const json = JSON.stringify(encodeSaveFile(file));
  if (new TextEncoder().encode(json).length > MAX_SAVE_FILE_BYTES)
    throw new SaveRepositoryError(
      "invalid",
      "This save is too large for cloud backup. Your device copy is still available.",
    );
  const chunks: string[] = [];
  for (let offset = 0; offset < json.length;) {
    let end = Math.min(offset + CHUNK_CHARACTERS, json.length);
    // Do not split a UTF-16 surrogate pair across Firestore strings.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    chunks.push(json.slice(offset, end));
    offset = end;
  }
  return chunks;
}

// Invalid scope must never fall through to an unrestricted deletion.
export function validBackupScope(
  deleted: boolean,
  scope?: Pick<CloudSaveHead, "backupOnly" | "deleteVersions">,
): boolean {
  if (scope?.backupOnly === undefined && scope?.deleteVersions === undefined)
    return true;
  return (
    deleted &&
    scope?.backupOnly === true &&
    (scope.deleteVersions === undefined ||
      (Array.isArray(scope.deleteVersions) &&
        scope.deleteVersions.every(
          (version) =>
            typeof version === "string" && /^[a-f0-9]{32}$/.test(version),
        )))
  );
}

function parseHead(id: string, raw: Record<string, unknown>): CloudSaveHead {
  const metadata = raw.metadata as
    | (SaveMetadata &
        Pick<CloudSaveHead, "backupOnly" | "deleteVersions"> & {
          uploadedAt?: unknown;
          uploadedMinute?: unknown;
        })
    | undefined;
  if (
    typeof raw.version !== "string" ||
    !/^[a-f0-9]{32}$/.test(raw.version) ||
    typeof raw.deleted !== "boolean" ||
    !validBackupScope(raw.deleted, metadata) ||
    !Array.isArray(raw.chunks) ||
    raw.chunks.length > 60 ||
    raw.chunks.some(
      (id) => typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id),
    )
  )
    throw new Error(
      "A cloud save is invalid. Your device saves are still available.",
    );
  if (
    raw.garbage !== undefined &&
    (!Array.isArray(raw.garbage) ||
      raw.garbage.some(
        (id) => typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id),
      ))
  )
    throw new Error("A cloud cleanup record is invalid.");
  return {
    id,
    version: raw.version,
    deleted: raw.deleted,
    chunks: raw.chunks as string[],
    // Deleted documents carry only the deletion scope in the existing metadata field.
    ...(metadata?.backupOnly
      ? { backupOnly: true, deleteVersions: metadata.deleteVersions }
      : {}),
    metadata: raw.deleted ? undefined : metadata,
    garbage: (raw.garbage || []) as string[],
    writerDeviceId:
      typeof raw.writerDeviceId === "string" ? raw.writerDeviceId : undefined,
    writerLocalId:
      typeof raw.writerLocalId === "string" ? raw.writerLocalId : undefined,
    sourceRevision:
      typeof raw.sourceRevision === "number" &&
      Number.isSafeInteger(raw.sourceRevision) &&
      raw.sourceRevision > 0
        ? raw.sourceRevision
        : undefined,
    uploadedAt:
      typeof metadata?.uploadedAt === "number" &&
      Number.isFinite(metadata.uploadedAt)
        ? metadata.uploadedAt
        : undefined,
    uploadedMinute:
      typeof metadata?.uploadedMinute === "number" &&
      Number.isFinite(metadata.uploadedMinute)
        ? metadata.uploadedMinute
        : undefined,
  };
}

async function readFile(chunks: string[]): Promise<SaveFileType> {
  const snapshots = await Promise.all(
    chunks.map((id) =>
      measureFirestoreRead(
        "save.blob",
        () => getDocFromServer(doc(getDb(), "saveBlobs", id)),
        (snapshot) => (snapshot.exists() ? 1 : 0),
      ),
    ),
  );
  let json = "";
  for (const snapshot of snapshots) {
    const data = snapshot.data()?.data;
    if (typeof data !== "string" || data.length > CHUNK_CHARACTERS)
      throw new SaveRepositoryError(
        "invalid",
        "This cloud save is incomplete.",
      );
    json += data;
  }
  if (new TextEncoder().encode(json).length > MAX_SAVE_FILE_BYTES)
    throw new SaveRepositoryError("invalid", "This cloud save is too large.");
  return validateSaveFileEnvelope(JSON.parse(json), parseSave);
}

export class FirebaseSaveTransport implements CloudSaveTransport {
  private cleanups = new Map<string, Promise<void>>();
  private heads = new Map<string, CloudSaveHead>();
  private uid?: string;
  private ready?: Promise<void>;
  private epoch = 0;
  subscribe(
    uid: string,
    changed: () => void,
    failed: (error: Error) => void,
  ): () => void {
    const epoch = ++this.epoch;
    this.uid = uid;
    this.heads.clear();
    this.cleanups.clear();
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    this.ready = new Promise<void>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    // An error can arrive before reconciliation starts waiting for the first snapshot.
    void this.ready.catch(() => undefined);
    let initialized = false;
    recordFirestoreRead("save.listener", "starts");
    const unsubscribe = onSnapshot(
      collection(getDb(), "users", uid, "cloudSaves"),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (epoch !== this.epoch) return;
        // A cached empty snapshot is not authoritative for uploads/tombstones.
        if (snapshot.metadata.fromCache) return;
        let updated = !initialized;
        const changes = initialized
          ? snapshot.docChanges()
          : snapshot.docs.map((doc) => ({ type: "added", doc }));
        recordFirestoreRead("save.listener", "snapshots");
        recordFirestoreRead("save.listener", "documents", changes.length);
        initialized = true;
        for (const change of changes) {
          updated = true;
          if (change.type === "removed") this.heads.delete(change.doc.id);
          else {
            const head = this.parse(change.doc.id, change.doc.data());
            this.heads.set(head.id, head);
            if (head.garbage?.length)
              void this.cleanup(uid, head.id, head.version, head.garbage).catch(
                () => undefined,
              );
          }
        }
        resolve();
        if (updated) changed();
      },
      (error) => {
        if (epoch !== this.epoch) return;
        recordFirestoreRead("save.listener", "failures");
        reject(error);
        failed(error);
      },
    );
    return () => {
      unsubscribe();
      if (epoch === this.epoch) {
        this.epoch++;
        this.uid = undefined;
        this.ready = undefined;
        this.heads.clear();
        this.cleanups.clear();
        reject(new Error("Cloud sync ownership changed."));
      }
    };
  }
  private parse(id: string, raw: Record<string, unknown>): CloudSaveHead {
    try {
      return parseHead(id, raw);
    } catch {
      return { id, version: "", deleted: false, chunks: [], invalid: true };
    }
  }
  async list(uid: string): Promise<CloudSaveHead[]> {
    const epoch = this.epoch;
    if (this.uid === uid && this.ready) {
      await this.ready;
      if (epoch !== this.epoch || this.uid !== uid)
        throw new Error("Cloud sync ownership changed.");
      return [...this.heads.values()];
    }
    // One-shot callers (including tools) do not own a foreground subscription.
    const result = await measureFirestoreRead(
      "save.list",
      () => getDocsFromServer(collection(getDb(), "users", uid, "cloudSaves")),
      (snapshot) => snapshot.docs.length,
    );
    const heads = result.docs.map((snapshot) =>
      this.parse(snapshot.id, snapshot.data()),
    );
    for (const head of heads)
      if (head.garbage?.length)
        await this.cleanup(uid, head.id, head.version, head.garbage).catch(
          () => undefined,
        );
    return heads;
  }
  async read(head: CloudSaveHead): Promise<SaveRecord> {
    const file = await readFile(head.chunks);
    const metadata = head.metadata;
    if (
      !metadata ||
      metadata.id !== head.id ||
      typeof metadata.scenarioName !== "string" ||
      ![
        metadata.createdAt,
        metadata.savedAt,
        metadata.lastPlayedAt || metadata.createdAt,
      ].every(
        (date) => typeof date === "string" && Number.isFinite(Date.parse(date)),
      )
    )
      throw new SaveRepositoryError(
        "invalid",
        "This cloud save's details are invalid.",
      );
    return {
      save: file.save,
      result: file.result,
      metadata: {
        id: head.id,
        name: file.name,
        status: file.status,
        revision: 1,
        createdAt: metadata.createdAt,
        lastPlayedAt: metadata.lastPlayedAt,
        savedAt: file.save.savedAt,
        scenarioId: file.save.game.scenarioId,
        scenarioName: metadata.scenarioName,
        locationName: file.save.game.location.name,
        difficulty: file.save.game.difficulty,
        date: {
          month: file.save.game.date.month,
          year: file.save.game.date.year,
        },
      },
    };
  }
  async write(
    uid: string,
    id: string,
    expected: string | undefined,
    record: SaveRecord | null,
    backupOnly = false,
    deleteVersions?: string[],
  ): Promise<string> {
    const epoch = this.epoch;
    const ref = doc(getDb(), "users", uid, "cloudSaves", id);
    const chunks = record
      ? saveChunks({
          name: record.metadata.name,
          status: record.metadata.status,
          save: record.save,
          result: record.result,
        })
      : [];
    const ids = chunks.map(() => newSaveId());
    const version = newSaveId();
    const garbage = await runTransaction(getDb(), async (transaction) => {
      const previous = await measureFirestoreRead(
        "save.transaction",
        () => transaction.get(ref),
        (snapshot) => (snapshot.exists() ? 1 : 0),
      );
      if (previous.data()?.version !== expected)
        throw new CloudConflict("This save changed on another device.");
      const garbage: string[] = [
        ...(previous.data()?.garbage || []),
        ...(previous.data()?.chunks || []),
      ];
      chunks.forEach((data, index) =>
        transaction.set(doc(getDb(), "saveBlobs", ids[index]), {
          uid,
          shareId: null,
          data,
          expiresAt: null,
        }),
      );
      transaction.set(
        ref,
        JSON.parse(
          JSON.stringify({
            version,
            deleted: !record,
            ...(!record && backupOnly
              ? { metadata: { backupOnly: true, deleteVersions } }
              : {}),
            chunks: ids,
            garbage,
            writerDeviceId: record?.metadata.cloud?.writerDeviceId,
            writerLocalId: record?.metadata.id,
            sourceRevision: record?.metadata.revision,
            ...(record
              ? {
                  metadata: {
                    ...record.metadata,
                    id,
                    cloud: undefined,
                    uploadedAt: Date.now(),
                    uploadedMinute: record.save.game.date.minute,
                  },
                }
              : {}),
          }),
        ),
      );
      return garbage;
    });
    // Separating cleanup keeps replacement of two large revisions below the 10 MiB
    // transaction limit. The manifest remembers leftovers if cleanup is interrupted.
    await this.cleanup(uid, id, version, garbage).catch(() => undefined);
    if (this.uid === uid && this.epoch === epoch) {
      const existing = this.heads.get(id);
      // A newer listener version must not be replaced by this older acknowledgement.
      if (
        !existing ||
        existing.version === expected ||
        existing.version === version
      )
        this.heads.set(id, {
          id,
          version,
          deleted: !record,
          ...(!record && backupOnly
            ? { backupOnly: true, deleteVersions }
            : {}),
          chunks: ids,
          metadata: record?.metadata,
          writerDeviceId: record?.metadata.cloud?.writerDeviceId,
          writerLocalId: record?.metadata.id,
          sourceRevision: record?.metadata.revision,
          uploadedAt: Date.now(),
          uploadedMinute: record?.save.game.date.minute,
        });
    }
    return version;
  }

  private cleanup(
    uid: string,
    id: string,
    version: string,
    garbage: string[],
  ): Promise<void> {
    if (!garbage.length) return Promise.resolve();
    const key = `${uid}:${id}:${version}`;
    const existing = this.cleanups.get(key);
    if (existing) return existing;
    const request = this.cleanupChunks(uid, id, version, garbage).catch(
      (error) => {
        this.cleanups.delete(key);
        throw error;
      },
    );
    this.cleanups.set(key, request);
    return request;
  }

  private async cleanupChunks(
    uid: string,
    id: string,
    version: string,
    garbage: string[],
  ): Promise<void> {
    for (let offset = 0; offset < garbage.length; offset += 10) {
      const batch = writeBatch(getDb());
      for (const blob of garbage.slice(offset, offset + 10))
        batch.delete(doc(getDb(), "saveBlobs", blob));
      await batch.commit();
    }
    if (!garbage.length) return;
    const ref = doc(getDb(), "users", uid, "cloudSaves", id);
    await runTransaction(getDb(), async (transaction) => {
      const latest = await measureFirestoreRead(
        "save.transaction",
        () => transaction.get(ref),
        (snapshot) => (snapshot.exists() ? 1 : 0),
      );
      if (latest.data()?.version === version)
        transaction.update(ref, { garbage: [] });
    });
  }
}

/** Each link owns new immutable payloads; subsequent play, rename and deletion cannot alter it. */
export async function createSharedSave(
  uid: string,
  file: SaveFileType,
): Promise<string> {
  const chunks = saveChunks(file);
  const ids = chunks.map(() => newSaveId());
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newShareId();
    const ref = doc(getDb(), "sharedGames", id);
    const created = await runTransaction(getDb(), async (transaction) => {
      if (
        (
          await measureFirestoreRead(
            "share.transaction",
            () => transaction.get(ref),
            (snapshot) => (snapshot.exists() ? 1 : 0),
          )
        ).exists()
      )
        return false;
      const expiresAt = Timestamp.fromMillis(Date.now() + SHARE_LIFETIME_MS);
      chunks.forEach((data, index) =>
        transaction.set(doc(getDb(), "saveBlobs", ids[index]), {
          uid,
          shareId: id,
          data,
          expiresAt,
        }),
      );
      transaction.set(ref, {
        uid,
        chunks: ids,
        lastLoadedAt: serverTimestamp(),
        expiresAt,
      });
      return true;
    });
    if (created) return `https://electrifygame.com/?game=${id}`;
  }
  throw new Error("Couldn't create a share link. Try again.");
}

export async function loadSharedSave(id: string): Promise<SaveFileType> {
  if (!SHARE_ID_PATTERN.test(id))
    throw new Error("This share link is invalid.");
  const ref = doc(getDb(), "sharedGames", id);
  const snapshot = await measureFirestoreRead(
    "share.load",
    () => getDocFromServer(ref),
    (snapshot) => (snapshot.exists() ? 1 : 0),
  ).catch((error: unknown) => {
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    if (code === "permission-denied" || code === "not-found")
      throw new Error(
        "This shared game has expired or is no longer available.",
      );
    throw error;
  });
  const data = snapshot.data();
  if (
    !data ||
    !(data.expiresAt instanceof Timestamp) ||
    data.expiresAt.toMillis() <= Date.now()
  )
    throw new Error("This shared game has expired or is no longer available.");
  if (
    !Array.isArray(data.chunks) ||
    !data.chunks.length ||
    data.chunks.length > 60 ||
    data.chunks.some(
      (chunk: unknown) =>
        typeof chunk !== "string" || !/^[a-f0-9]{32}$/.test(chunk),
    )
  )
    throw new Error("This shared game is invalid.");
  const file = await readFile(data.chunks);
  // Extend retention only after the whole snapshot has loaded and passed domain validation.
  await runTransaction(getDb(), async (transaction) => {
    const latest = await measureFirestoreRead(
      "share.transaction",
      () => transaction.get(ref),
      (snapshot) => (snapshot.exists() ? 1 : 0),
    );
    if (!latest.exists())
      throw new Error("This shared game is no longer available.");
    const expiresAt = Timestamp.fromMillis(Date.now() + SHARE_LIFETIME_MS);
    transaction.update(ref, { lastLoadedAt: serverTimestamp(), expiresAt });
    data.chunks.forEach((chunk: string) =>
      transaction.update(doc(getDb(), "saveBlobs", chunk), { expiresAt }),
    );
  });
  return file;
}
