import {
  CloudConflict,
  CloudSaveHead,
  CloudSaveTransport,
  validBackupScope,
} from "./CloudSaveTransport";
import type { DesktopBridge, DesktopCloudFileReport } from "./Desktop";
import { encodeSaveFile } from "./SaveFile";
import { parseSave } from "./SaveGame";
import { normalizeSaveName, validateSaveFileEnvelope } from "./SaveModel";
import {
  newSaveId,
  SaveRepository,
  SaveRepositoryBackup,
} from "./SaveRepository";
import type { SaveMetadata, SaveRecord } from "./Types";
import { isValidDifficulty } from "./helpers/Difficulty";
import { MONTHS } from "./Constants";

export interface DesktopCloudRecord {
  head: CloudSaveHead;
  file?: unknown;
  /** Clean links explicitly deleted by this Steam account, before a scoped merge. */
  deletionUid?: string;
  linkedVersions?: string[];
}
export interface DesktopSaveLibrary {
  version: 1;
  records: DesktopCloudRecord[];
  repository?: SaveRepositoryBackup;
}

function ordinaryDeletion(
  uid: string,
  head: CloudSaveHead,
  linkedVersion?: string,
  previousTargets: string[] = [],
): DesktopCloudRecord {
  if (!linkedVersion) return { head };
  return {
    head: {
      ...head,
      ancestors: [...new Set([...(head.ancestors || []), linkedVersion])],
    },
    deletionUid: uid,
    linkedVersions: [...new Set([...previousTargets, linkedVersion])].sort(),
  };
}

function validDeletionEvidence(entry: DesktopCloudRecord): boolean {
  const { head, deletionUid, linkedVersions } = entry;
  if (deletionUid === undefined && linkedVersions === undefined) return true;
  if (
    !head.deleted ||
    typeof deletionUid !== "string" ||
    !/^steam:[0-9]+$/.test(deletionUid)
  )
    return false;
  if (head.backupOnly) return linkedVersions === undefined;
  return (
    Array.isArray(linkedVersions) &&
    linkedVersions.length > 0 &&
    linkedVersions.every(
      (version) =>
        version !== head.version && head.ancestors?.includes(version),
    )
  );
}

/** Why a record can't be used, or undefined when it is valid. */
function recordProblem(
  entry: DesktopCloudRecord,
  ids: Set<string>,
  uid?: string,
): string | undefined {
  const head = entry?.head;
  if (
    !head ||
    !/^[a-f0-9]{32}$/.test(head.id) ||
    !/^[a-f0-9]{32}$/.test(head.version) ||
    typeof head.deleted !== "boolean" ||
    !validBackupScope(head.deleted, head) ||
    ids.has(head.id) ||
    (head.ancestors !== undefined &&
      (!Array.isArray(head.ancestors) ||
        head.ancestors.some(
          (id) => typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id),
        ))) ||
    !validDeletionEvidence(entry) ||
    (uid !== undefined &&
      entry.deletionUid !== undefined &&
      uid !== entry.deletionUid)
  )
    return "The desktop save library contains an invalid backup.";
  if (head.deleted) return undefined;
  const metadata = head.metadata;
  if (
    !metadata ||
    typeof metadata.name !== "string" ||
    typeof metadata.createdAt !== "string" ||
    typeof metadata.savedAt !== "string" ||
    !Number.isSafeInteger(metadata.revision) ||
    metadata.revision < 1 ||
    !Number.isSafeInteger(metadata.scenarioId) ||
    typeof metadata.scenarioName !== "string" ||
    typeof metadata.locationName !== "string" ||
    !isValidDifficulty(metadata.difficulty) ||
    !["inProgress", "completed", "bankrupt", "fired"].includes(
      metadata.status,
    ) ||
    !metadata.date ||
    !MONTHS.includes(metadata.date.month) ||
    !Number.isInteger(metadata.date.year)
  )
    return "The desktop save library contains invalid metadata.";
  try {
    normalizeSaveName(metadata.name);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
}

/**
 * Validates a device library. `skipInvalidRecords` drops records this version can't use, such
 * as those a newer game version wrote before a Steam branch downgrade, instead of rejecting the
 * whole library; the repository backup still preserves their saves.
 */
export function parseDesktopLibrary(
  raw: unknown,
  {
    skipInvalidRecords = false,
    uid,
  }: { skipInvalidRecords?: boolean; uid?: string } = {},
): DesktopSaveLibrary {
  if (!raw || typeof raw !== "object")
    throw new Error("The desktop save library is invalid.");
  const library = raw as DesktopSaveLibrary;
  if (
    library.version !== 1 ||
    !Array.isArray(library.records) ||
    library.records.length > 10000
  )
    throw new Error("The desktop save library is invalid.");
  const ids = new Set<string>();
  const records: DesktopCloudRecord[] = [];
  for (const entry of library.records) {
    const problem = recordProblem(entry, ids, uid);
    if (problem) {
      if (skipInvalidRecords) continue;
      throw new Error(problem);
    }
    ids.add(entry.head.id);
    records.push(entry);
  }
  return { ...library, records };
}

/** Device files never replace one another. Causal history ignores stale replicas; forks survive. */
export function mergeDesktopLibraries(
  libraries: DesktopSaveLibrary[],
): DesktopCloudRecord[] {
  const groups = new Map<string, Map<string, DesktopCloudRecord>>();
  const targets = new Map<string, Set<string>>();
  const owners = new Map<string, string>();
  for (const library of libraries)
    for (const entry of library.records) {
      // Each device can explicitly remove a different retained game. Preserve
      // those decisions even when the same marker arrives from a stale mirror.
      if (entry.deletionUid) {
        const owner = owners.get(entry.head.id);
        if (owner && owner !== entry.deletionUid)
          throw new Error(
            "The desktop save library contains an invalid backup.",
          );
        owners.set(entry.head.id, entry.deletionUid);
      }
      const explicit = entry.head.backupOnly
        ? entry.head.deleteVersions
        : entry.linkedVersions;
      if (entry.head.deleted && explicit) {
        const versions = targets.get(entry.head.id) ?? new Set<string>();
        for (const version of explicit) versions.add(version);
        targets.set(entry.head.id, versions);
      }
      if (!groups.has(entry.head.id)) groups.set(entry.head.id, new Map());
      const previous = groups.get(entry.head.id)!.get(entry.head.version);
      groups.get(entry.head.id)!.set(entry.head.version, {
        ...entry,
        head: {
          ...entry.head,
          ancestors: [
            ...new Set([
              ...(previous?.head.ancestors || []),
              ...(entry.head.ancestors || []),
            ]),
          ],
        },
      });
    }
  const merged: DesktopCloudRecord[] = [];
  for (const [id, variants] of groups) {
    const entries = [...variants.values()];
    const current = entries.filter(
      (entry) =>
        !entries.some((other) =>
          other.head.ancestors?.includes(entry.head.version),
        ),
    );
    current.sort(
      (a, b) =>
        Number(b.head.deleted) - Number(a.head.deleted) ||
        // A concurrent offline tombstone must not broaden a scoped removal.
        Number(!!b.head.backupOnly) - Number(!!a.head.backupOnly) ||
        b.head.version.localeCompare(a.head.version),
    );
    const primary = current[0];
    if (!primary) continue;
    merged.push(primary);
    for (const branch of current.slice(1)) {
      if (
        branch.head.deleted ||
        JSON.stringify(branch.file) === JSON.stringify(primary.file)
      )
        continue;
      // The version is a stable, globally unique branch ID, so retries do not create more copies.
      const branchId = branch.head.version;
      if (groups.has(branchId)) continue;
      const metadata = branch.head.metadata;
      merged.push({
        ...branch,
        head: {
          ...branch.head,
          id: branchId,
          metadata: metadata
            ? {
                ...metadata,
                id: branchId,
                name: normalizeSaveName(
                  `${Array.from(metadata.name).slice(0, 42).join("")} (other device)`,
                ),
              }
            : undefined,
        },
      });
    }
    // Publish ancestry on the primary: after all branches are retained, replicas converge.
    const versions = targets.get(id);
    const owner = owners.get(id);
    if (primary.head.deleted && owner && versions?.size) {
      primary.deletionUid = owner;
      if (!primary.head.backupOnly)
        primary.linkedVersions = [...versions].sort();
    }
    primary.head = {
      ...primary.head,
      ...(primary.head.backupOnly && versions
        ? { deleteVersions: [...versions].sort() }
        : {}),
      id,
      ancestors: [
        ...new Set([
          ...current.flatMap((entry) => entry.head.ancestors || []),
          ...current.slice(1).map((entry) => entry.head.version),
          ...(primary.linkedVersions || []),
        ]),
      ],
    };
  }
  return merged;
}

export class DesktopSaveTransport implements CloudSaveTransport {
  private records = new Map<string, DesktopCloudRecord>();
  private activeUid?: string;
  private stagingDeletion = false;
  private acceptedRemovals = 0;
  // Recovery reads never replace the catalog used for this device's own checkpoints.
  private recovery?: {
    records: Map<string, DesktopCloudRecord>;
    files: DesktopCloudFileReport;
  };
  get recoveryOnly(): boolean {
    return this.recovery !== undefined;
  }
  get incompleteRead(): DesktopCloudFileReport | undefined {
    return this.recovery?.files;
  }
  constructor(
    private desktop: DesktopBridge,
    private repository: SaveRepository,
  ) {}

  async list(uid: string): Promise<CloudSaveHead[]> {
    this.activeUid = undefined;
    this.recovery = undefined;
    const saved = await this.desktop.readSaveLibrary();
    if (
      saved.cloudState !== "ready" &&
      saved.cloudState !== "partial" &&
      !(saved.cloudState === "failed" && saved.cloudFiles?.unreadable.length)
    )
      throw new Error(
        saved.cloudState === "disabled"
          ? "Steam Cloud is disabled. Saves remain on this device."
          : "Steam Cloud is unavailable. Saves remain on this device.",
      );
    const sources = saved.cloudCopies
      ? [...saved.cloudCopies]
      : saved.cloud
        ? [saved.cloud]
        : [];
    const libraries: DesktopSaveLibrary[] = [];
    const unreadable = [...(saved.cloudFiles?.unreadable ?? [])];
    const readable: string[] = [];
    for (const [index, source] of sources.entries()) {
      const name = saved.cloudFiles?.readable[index] ?? String(index + 1);
      try {
        libraries.push(parseDesktopLibrary(source, { uid }));
        readable.push(name);
      } catch {
        unreadable.push(name);
      }
    }
    // The local mirror carries acknowledgements even after pending deletes are cleared.
    const local = saved.local
      ? parseDesktopLibrary(saved.local, { skipInvalidRecords: true, uid })
      : undefined;
    if (unreadable.length || saved.cloudState === "partial") {
      // Honor known deletions without offering other local checkpoints as cloud recovery.
      if (local)
        libraries.push({
          version: 1,
          records: local.records.filter(({ head }) => head.deleted),
        });
      const entries = mergeDesktopLibraries(libraries);
      this.recovery = {
        files: { readable, unreadable },
        records: new Map(entries.map((entry) => [entry.head.id, entry])),
      };
      return entries.map((entry) => entry.head);
    }
    // For duplicate versions, check the live payload before acting on a queued removal.
    if (local) libraries.unshift(local);
    this.records = new Map(
      mergeDesktopLibraries(libraries).map((entry) => [entry.head.id, entry]),
    );
    this.activeUid = uid;
    return [...this.records.values()].map((entry) => entry.head);
  }

  async read(head: CloudSaveHead): Promise<SaveRecord> {
    const entry = (this.recovery?.records ?? this.records).get(head.id);
    if (
      !entry ||
      entry.head.version !== head.version ||
      entry.head.deleted ||
      !head.metadata
    )
      throw new CloudConflict(
        "This Steam Cloud backup changed. Retry syncing.",
      );
    const file = validateSaveFileEnvelope(entry.file, parseSave);
    const metadata: SaveMetadata = {
      ...head.metadata,
      id: head.id,
      name: normalizeSaveName(head.metadata.name),
    };
    if (
      metadata.scenarioId !== file.save.game.scenarioId ||
      metadata.difficulty !== file.save.game.difficulty ||
      metadata.status !== file.status
    )
      throw new Error("This Steam Cloud backup has invalid metadata.");
    return { metadata, save: file.save, result: file.result };
  }

  async ensureDeletionTarget(
    uid: string,
    listed: CloudSaveHead,
    linkedVersion: string,
  ): Promise<CloudSaveHead> {
    const previous = this.records.get(listed.id);
    if (this.activeUid !== uid || previous?.head !== listed || !listed.deleted)
      throw new CloudConflict(
        "This Steam Cloud backup changed. Retry syncing.",
      );
    // The same marker can already contain mirror-only evidence from a failed
    // upload. Republish with its stable identity even when the union is unchanged.
    const candidate = listed.backupOnly
      ? {
          head: {
            ...listed,
            deleteVersions: [
              ...new Set([...(listed.deleteVersions || []), linkedVersion]),
            ].sort(),
          },
          deletionUid: uid,
        }
      : ordinaryDeletion(uid, listed, linkedVersion, previous.linkedVersions);
    await this.stageDeletion(uid, previous, candidate);
    return candidate.head;
  }

  private async stageDeletion(
    uid: string,
    previous: DesktopCloudRecord,
    candidate: DesktopCloudRecord,
  ): Promise<void> {
    // The native writer substitutes the candidate only in the Steam file.
    // Until acceptance the mirror retains the previous row and retry intent.
    const { id } = candidate.head;
    const library = await this.library();
    const unchanged = () =>
      uid === this.activeUid && this.records.get(id) === previous;
    if (!unchanged() || this.stagingDeletion)
      throw new CloudConflict(
        "This Steam Cloud backup changed. Retry syncing.",
      );
    const staged = { ...library, stagedDeletion: candidate };
    this.stagingDeletion = true;
    try {
      const result = await this.publish(uid, staged);
      if (result.cloudState !== "ready")
        throw new Error(
          "Steam Cloud couldn't finish. The local game is safe; sync will retry.",
        );
      if (!unchanged())
        throw new CloudConflict(
          "This Steam Cloud backup changed. Retry syncing.",
        );
      this.records.set(id, candidate);
      this.acceptedRemovals++;
    } finally {
      this.stagingDeletion = false;
    }
  }

  async write(
    uid: string,
    id: string,
    expected: string | undefined,
    record: SaveRecord | null,
    backupOnly = false,
    deleteVersions?: string[],
    linkedVersion?: string,
  ): Promise<string> {
    if (
      uid !== this.activeUid ||
      this.records.get(id)?.head.version !== expected
    )
      throw new CloudConflict(
        "This Steam Cloud backup changed. Retry syncing.",
      );
    const previousRecord = this.records.get(id);
    const previous = previousRecord?.head;
    const version = newSaveId();
    const head: DesktopCloudRecord["head"] = {
      id,
      version,
      deleted: !record,
      ...(!record && backupOnly ? { backupOnly: true, deleteVersions } : {}),
      chunks: [],
      ancestors: [
        ...new Set([
          ...(previous?.ancestors || []),
          ...(previous ? [previous.version] : []),
        ]),
      ],
      ...(record
        ? {
            metadata: record.metadata,
            writerDeviceId: record.metadata.cloud?.writerDeviceId,
            writerLocalId: record.metadata.id,
            sourceRevision: record.metadata.revision,
            uploadedAt: Date.now(),
            uploadedMinute: record.save.game.date.minute,
          }
        : {}),
    };
    const candidate: DesktopCloudRecord = record
      ? {
          head,
          file: encodeSaveFile({
            name: record.metadata.name,
            status: record.metadata.status,
            save: record.save,
            result: record.result,
          }),
        }
      : backupOnly
        ? { head, deletionUid: uid }
        : ordinaryDeletion(uid, head, linkedVersion);
    if (backupOnly) {
      if (!previousRecord)
        throw new CloudConflict(
          "This Steam Cloud backup changed. Retry syncing.",
        );
      await this.stageDeletion(uid, previousRecord, candidate);
      return version;
    }
    this.records.set(id, candidate);
    // Durable disk succeeds independently of Steam; never acknowledge a failed cloud commit.
    try {
      const result = await this.publish(uid, await this.library());
      if (result.cloudState !== "ready")
        throw new Error(
          "Steam Cloud couldn't finish. The local game is safe; sync will retry.",
        );
      return version;
    } catch (error) {
      if (previousRecord) this.records.set(id, previousRecord);
      else this.records.delete(id);
      throw error;
    }
  }

  /** All uploads, including the final quit checkpoint, require a complete account history. */
  async publish(uid: string, library: DesktopSaveLibrary) {
    if (this.activeUid !== uid) return { cloudState: "failed" as const };
    return this.desktop.writeSaveLibrary(library, true);
  }

  /** Write the device mirror once, even if Steam cannot upload it. */
  async checkpoint(uid: string | undefined, upload = false): Promise<void> {
    if (uid) await this.captureDevice(uid);
    // Don't let an overlapping quit upload restore the pre-removal catalog
    // behind an in-flight marker. The local checkpoint still saves every edit.
    const canUpload = upload && !this.stagingDeletion;
    const removals = this.acceptedRemovals;
    const library = await this.library();
    // A removal can start and finish during backup(). Keep the accepted
    // catalog on disk and leave Steam's newer upload in place.
    const stale = removals !== this.acceptedRemovals;
    if (stale) library.records = [...this.records.values()];
    await this.desktop.writeSaveLibrary(
      library,
      canUpload &&
        !stale &&
        !this.stagingDeletion &&
        uid !== undefined &&
        this.activeUid === uid,
    );
  }

  async library(): Promise<DesktopSaveLibrary> {
    return {
      version: 1,
      records: [...this.records.values()],
      repository: await this.repository.backup(),
    };
  }
  /** Checkpoint this device without reading the network; other devices use separate files. */
  async captureDevice(uid: string): Promise<void> {
    for (const entry of await this.repository.list()) {
      if (entry.unsupported) continue;
      if (entry.cloud && entry.cloud.uid !== uid) continue;
      const id = entry.cloud?.id || entry.id;
      // An unchanged restored save is already in the repository backup. Minting a
      // new cloud version here would fork it from an as-yet unreadable device.
      if (entry.cloud?.syncedRevision === entry.revision) continue;
      if (!entry.cloud) await this.repository.bindCloud(entry.id, uid, id);
      let record: SaveRecord;
      try {
        record = await this.repository.read(entry.id);
      } catch {
        // A damaged or newer-schema save stays in the repository backup for recovery. It must
        // not block every other save's checkpoint, or the quit handshake that depends on it.
        continue;
      }
      await this.repository.captureUnlessDeletingBackup(uid, id, () => {
        const previous = this.records.get(id)?.head;
        // Keep a scoped removal until reconciliation forks the edited device copy.
        // The repository backup below still includes the edit, even while offline.
        if (previous?.backupOnly) return;
        if (
          previous?.writerLocalId === entry.id &&
          previous.sourceRevision === entry.revision
        )
          return;
        const version = newSaveId();
        const acknowledged = record.metadata.cloud?.version;
        const sameWriter =
          previous?.writerDeviceId === record.metadata.cloud?.writerDeviceId &&
          previous?.writerLocalId === record.metadata.id;
        this.records.set(id, {
          head: {
            id,
            version,
            deleted: false,
            chunks: [],
            metadata: record.metadata,
            writerDeviceId: record.metadata.cloud?.writerDeviceId,
            writerLocalId: record.metadata.id,
            sourceRevision: record.metadata.revision,
            ancestors: [
              ...new Set([
                ...(acknowledged ? [acknowledged] : []),
                ...(sameWriter && previous
                  ? [previous.version, ...(previous.ancestors || [])]
                  : previous?.version === acknowledged
                    ? previous?.ancestors || []
                    : []),
              ]),
            ],
            uploadedAt: Date.now(),
            uploadedMinute: record.save.game.date.minute,
          },
          file: encodeSaveFile({
            name: record.metadata.name,
            status: record.metadata.status,
            save: record.save,
            result: record.result,
          }),
        });
      });
    }
    // Reconciliation may have cleared an ordinary deletion during the reads above.
    for (const deletion of await this.repository.pendingCloudDeletes(uid)) {
      // Only reconciliation can verify an incompatible backup against the live version.
      if (deletion.backupOnly) continue;
      const existing = this.records.get(deletion.id);
      const previous = existing?.head;
      if (existing && previous?.deleted) {
        if (
          !previous.backupOnly &&
          deletion.linkedVersion &&
          (!existing.deletionUid || existing.deletionUid === uid) &&
          !existing.linkedVersions?.includes(deletion.linkedVersion)
        )
          this.records.set(
            deletion.id,
            ordinaryDeletion(
              uid,
              previous,
              deletion.linkedVersion,
              existing.linkedVersions,
            ),
          );
        continue;
      }
      const sameWriter =
        previous?.writerDeviceId === deletion.writerDeviceId &&
        previous?.writerLocalId === deletion.writerLocalId;
      this.records.set(
        deletion.id,
        ordinaryDeletion(
          uid,
          {
            id: deletion.id,
            version: newSaveId(),
            deleted: true,
            chunks: [],
            ancestors: [
              ...new Set([
                ...(deletion.version ? [deletion.version] : []),
                ...(sameWriter && previous
                  ? [previous.version, ...(previous.ancestors || [])]
                  : previous?.version === deletion.version
                    ? previous?.ancestors || []
                    : []),
              ]),
            ],
          },
          deletion.linkedVersion,
        ),
      );
    }
  }
  seed(library: DesktopSaveLibrary): void {
    this.records = new Map(
      library.records.map((entry) => [entry.head.id, entry]),
    );
  }
}
