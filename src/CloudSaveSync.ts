import type { CloudSaveHead, CloudSaveTransport } from "./CloudSaveTransport";
import { CloudConflict } from "./CloudSaveTransport";
import { newSaveId, SaveRepository } from "./SaveRepository";
import { SaveRepositoryError } from "./SaveModel";
import type {
  CloudSaveFailure,
  IncompatibleCloudSave,
  SaveId,
  SaveMetadata,
  SaveRecord,
} from "./Types";
import { DAYS_PER_YEAR } from "./Constants";

export const AUTO_CLOUD_SAVE_MS = 5 * 60 * 1000;

interface SyncResult {
  conflicts: boolean;
  deferred: boolean;
  failed?: boolean;
  cloudFailures?: CloudSaveFailure[];
  incompatibleCloudSaves?: IncompatibleCloudSave[];
}

function backupDetails(head?: CloudSaveHead) {
  const { name, savedAt } = head?.metadata || {};
  return {
    ...(typeof name === "string" && name.trim()
      ? { name: name.trim().slice(0, 100) }
      : {}),
    ...(typeof savedAt === "string" && Number.isFinite(Date.parse(savedAt))
      ? { savedAt }
      : {}),
  };
}

// Never expose raw SDK messages, paths or payloads in the library.
function failureReason(error: unknown, fallback: string): string {
  if (error instanceof SaveRepositoryError) return error.message;
  if (error instanceof SyntaxError)
    return "The backup contains unreadable data.";
  if (error && typeof error === "object" && "code" in error) {
    switch (error.code) {
      case "permission-denied":
        return "Your account doesn’t have permission to sync this save.";
      case "unauthenticated":
        return "Sign in again to sync this save.";
      case "unavailable":
      case "deadline-exceeded":
        return "Couldn’t reach cloud storage. Check your connection.";
      case "resource-exhausted":
        return "Cloud storage reached its limit. Try again later.";
      case "not-found":
        return "Part of this backup is missing.";
    }
  }
  return fallback;
}

/** Reconcile backups without making cloud availability a dependency of loading or saving. */
export class CloudSaveSync {
  // Verdicts for the signed-in account, so unchanged payloads aren't downloaded each checkpoint.
  private incompatible = new Map<SaveId, IncompatibleCloudSave>();
  private incompatibleUid?: string;

  constructor(
    private repository: SaveRepository,
    private transport: CloudSaveTransport,
  ) {}

  reset(): void {
    this.incompatible.clear();
    this.incompatibleUid = undefined;
  }

  async sync(
    uid: string,
    current: () => boolean = () => true,
    options: { automatic?: boolean; forceIds?: ReadonlySet<string> } = {},
  ): Promise<SyncResult> {
    if (!current()) return { conflicts: false, deferred: false };
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request(`electrify-cloud-sync:${uid}`, () =>
        current()
          ? this.reconcile(uid, current, options)
          : { conflicts: false, deferred: false },
      );
    }
    return this.reconcile(uid, current, options);
  }

  private async reconcile(
    uid: string,
    current: () => boolean,
    options: { automatic?: boolean; forceIds?: ReadonlySet<string> },
  ): Promise<SyncResult> {
    if (!current()) return { conflicts: false, deferred: false };
    const remote = new Map(
      (await this.transport.list(uid)).map((head) => [head.id, head]),
    );
    if (!current()) return { conflicts: false, deferred: false };
    if (this.incompatibleUid !== uid) {
      this.incompatible.clear();
      this.incompatibleUid = uid;
    }
    const incompatibleCloudSaves: IncompatibleCloudSave[] = [];
    for (const [id, issue] of this.incompatible) {
      const head = remote.get(id);
      if (!head || head.deleted || head.version !== issue.version)
        this.incompatible.delete(id);
      else incompatibleCloudSaves.push(issue);
    }
    const forgetIssue = (id: SaveId) => {
      this.incompatible.delete(id);
      const index = incompatibleCloudSaves.findIndex(
        (issue) => issue.id === id,
      );
      if (index >= 0) incompatibleCloudSaves.splice(index, 1);
    };
    let conflicts = false;
    let deferred = false;
    const recoveryOnly = !!this.transport.recoveryOnly;
    const cloudFailures: CloudSaveFailure[] = [];
    const invalid = "The backup’s details are invalid.";
    // A failed delete is still pending. Do not interpret its missing head as a
    // reason to upload a linked device copy in the same pass.
    const blocked = new Set<SaveId>();
    const block = (id: SaveId) => {
      blocked.add(id);
      remote.delete(id);
    };
    // Steam retains concurrent progress under its version ID. Skip only the
    // restore of that exact branch when its original link already accounts for
    // it. Keep the head available to any device copy linked directly to it.
    const represented = new Set<SaveId>();
    const accountForBranch = (marker?: CloudSaveHead, version?: string) => {
      if (
        marker?.deleted &&
        marker.backupOnly &&
        version &&
        marker.ancestors?.includes(version) &&
        remote.get(version)?.version === version
      )
        represented.add(version);
    };
    for (const head of remote.values())
      for (const version of head.deleteVersions || [])
        accountForBranch(head, version);
    const deletions = await this.repository.pendingCloudDeletes(uid);
    for (const deletion of deletions) {
      if (!current()) return { conflicts, deferred };
      accountForBranch(remote.get(deletion.id), deletion.linkedVersion);
      if (recoveryOnly) {
        block(deletion.id);
        continue;
      }
      const head = remote.get(deletion.id);
      const name = backupDetails(head).name;
      if (head?.invalid) {
        cloudFailures.push({ id: deletion.id, name, reason: invalid });
        block(deletion.id);
        continue;
      }
      if (deletion.backupOnly) {
        // Recheck after an app update, account switch or change of sync owner.
        // Never substitute a more recent version, even from the same writer.
        if (!head || head.deleted || head.version !== deletion.version) {
          await this.repository.clearCloudDelete(deletion.key);
          continue;
        }
        try {
          // A listed version can have different bytes on another Steam mirror.
          // Cached failures are useful for display but cannot authorize deletion.
          forgetIssue(head.id);
          const ownsSync = () => current() && this.incompatibleUid === uid;
          const readable = await this.read(
            head,
            incompatibleCloudSaves,
            ownsSync,
          );
          if (!ownsSync()) return { conflicts, deferred };
          if (readable) {
            await this.repository.clearCloudDelete(deletion.key);
            continue;
          }
        } catch (error) {
          cloudFailures.push({
            id: head.id,
            name,
            reason: failureReason(
              error,
              "Couldn’t check the backup before deleting it.",
            ),
          });
          block(head.id);
          continue;
        }
      }
      if (!current()) return { conflicts, deferred };
      // The removed backup and the game kept on a device have different versions.
      // CAS the marker itself, and extend its scope only to a verified clean link.
      const target =
        head?.deleted && head.backupOnly ? deletion.linkedVersion : undefined;
      const deleteVersions =
        target && !head?.deleteVersions?.includes(target)
          ? [...(head?.deleteVersions || []), target]
          : undefined;
      if (
        head &&
        !head.deleted &&
        deletion.version &&
        deletion.version !== head.version &&
        (!deletion.writerDeviceId ||
          deletion.writerDeviceId !== head.writerDeviceId ||
          deletion.writerLocalId !== head.writerLocalId)
      ) {
        // A newer remote edit wins over an older deletion; keep that progress locally.
        conflicts = true;
        await this.repository.clearCloudDelete(deletion.key);
        continue;
      }
      try {
        if (
          head?.deleted &&
          !deletion.backupOnly &&
          deletion.linkedVersion &&
          this.transport.ensureDeletionTarget
        ) {
          const accepted = await this.transport.ensureDeletionTarget(
            uid,
            head,
            deletion.linkedVersion,
          );
          if (!current() || this.incompatibleUid !== uid)
            return { conflicts, deferred };
          remote.set(deletion.id, accepted);
        } else if (!head?.deleted || deleteVersions) {
          const version = await this.transport.write(
            uid,
            deletion.id,
            head?.version,
            null,
            deletion.backupOnly || !!deleteVersions,
            deleteVersions,
            deletion.linkedVersion,
          );
          if (deletion.backupOnly && current() && this.incompatibleUid === uid)
            forgetIssue(deletion.id);
          remote.set(deletion.id, {
            id: deletion.id,
            version,
            deleted: true,
            backupOnly: deletion.backupOnly || !!deleteVersions,
            deleteVersions,
            chunks: [],
          });
        }
      } catch (error) {
        if (!(error instanceof CloudConflict)) {
          cloudFailures.push({
            id: deletion.id,
            name,
            reason: failureReason(error, "Couldn’t delete the cloud backup."),
          });
          block(deletion.id);
          continue;
        }
        // The list became stale, or a first upload raced this tombstone. Retry the
        // durable deletion after reading the committed version; don't restore it yet.
        block(deletion.id);
        deferred = true;
        continue;
      }
      if (!current()) return { conflicts, deferred };
      await this.repository.clearCloudDelete(deletion.key);
    }
    for (const listed of await this.repository.list()) {
      let entry = listed;
      if (!current()) return { conflicts, deferred };
      if (entry.cloud && entry.cloud.uid !== uid) continue;
      const cloudId = entry.cloud?.id || entry.id;
      if (blocked.has(cloudId)) continue;
      const head = remote.get(cloudId);
      remote.delete(cloudId);
      if (!entry.unsupported && entry.cloud?.syncedRevision === entry.revision)
        accountForBranch(head, entry.cloud.version);
      if (recoveryOnly) continue;
      if (head?.invalid) {
        cloudFailures.push({ id: cloudId, name: entry.name, reason: invalid });
        continue;
      }
      // Keep both copies untouched. A matching remote must not be restored over this row.
      if (entry.unsupported) continue;
      let operation = "Couldn’t upload the device save.";
      try {
        // Another tab may observe our committed upload before its acknowledgement.
        // Recognize that exact local source instead of forking the same progress.
        if (
          head &&
          entry.cloud?.writerDeviceId &&
          entry.cloud.writerDeviceId === head.writerDeviceId &&
          entry.id === head.writerLocalId &&
          head.sourceRevision &&
          head.sourceRevision <= entry.revision &&
          head.version !== entry.cloud.version
        ) {
          if (!current()) return { conflicts, deferred };
          await this.repository.acknowledgeCloud(
            entry.id,
            uid,
            cloudId,
            head.sourceRevision,
            head.version,
            {
              uploadedAt: head.uploadedAt,
              uploadedMinute: head.uploadedMinute,
            },
          );
          const latest = (await this.repository.list()).find(
            (candidate) => candidate.id === entry.id,
          );
          if (!latest) {
            deferred = true;
            continue;
          }
          entry = latest;
        }
        const dirty =
          !entry.cloud || entry.cloud.syncedRevision !== entry.revision;
        if (
          (dirty || !head) &&
          options.automatic &&
          !options.forceIds?.has(entry.id) &&
          entry.cloud?.uploadedAt !== undefined &&
          entry.cloud.uploadedMinute !== undefined
        ) {
          // Keep the checkpoint in IndexedDB so reloads and other tabs cannot
          // turn frequent device saves into frequent cloud uploads.
          if (Date.now() - entry.cloud.uploadedAt < AUTO_CLOUD_SAVE_MS) {
            deferred = true;
            continue;
          }
          const record = await this.repository.read(entry.id);
          if (
            record.save.game.date.minute - entry.cloud.uploadedMinute <
            DAYS_PER_YEAR * 1440
          ) {
            deferred = true;
            continue;
          }
        }
        // Backup removal alone keeps the device game. A later explicit game
        // deletion can target an unchanged copy of the same acknowledged version.
        if (head?.deleted && head.backupOnly) {
          if (
            !dirty &&
            entry.cloud?.version &&
            head.deleteVersions?.includes(entry.cloud.version)
          ) {
            if (!current()) return { conflicts, deferred };
            if (
              !(await this.repository.applyCloud(
                uid,
                cloudId,
                head.version,
                null,
                entry,
              ))
            )
              deferred = true;
          } else if (
            dirty &&
            !(await this.upload(uid, entry, newSaveId(), undefined, current))
          )
            deferred = true;
          continue;
        }
        if (head && head.version !== entry.cloud?.version) {
          if (!dirty) {
            operation = "Couldn’t restore the cloud backup.";
            const record = head.deleted
              ? null
              : await this.read(head, incompatibleCloudSaves);
            if (!current()) return { conflicts, deferred };
            if (!head.deleted && !record) continue;
            if (
              !(await this.repository.applyCloud(
                uid,
                cloudId,
                head.version,
                record,
                entry,
              ))
            )
              deferred = true;
            continue;
          }
          // Concurrent offline progress is a new branch, never a last-writer-wins overwrite.
          conflicts = true;
          const branchId = newSaveId();
          if (!(await this.upload(uid, entry, branchId, undefined, current))) {
            deferred = true;
            continue;
          }
          operation = "Couldn’t restore the cloud backup.";
          if (!head.deleted && current())
            await this.restore(uid, head, current, incompatibleCloudSaves);
        } else if (dirty || !head) {
          try {
            if (
              !(await this.upload(
                uid,
                entry,
                cloudId,
                entry.cloud?.version,
                current,
              ))
            )
              deferred = true;
          } catch (error) {
            if (!(error instanceof CloudConflict)) throw error;
            // Re-read on the next pass instead of overwriting an edit made after list().
            deferred = true;
          }
        }
      } catch (error) {
        if (error instanceof CloudConflict) deferred = true;
        else
          cloudFailures.push({
            id: cloudId,
            name: entry.name,
            reason: failureReason(error, operation),
          });
      }
    }
    for (const head of remote.values()) {
      if (!current()) return { conflicts, deferred };
      if (head.invalid) {
        cloudFailures.push({ id: head.id, reason: invalid });
        continue;
      }
      if (!head.deleted && !represented.has(head.id)) {
        try {
          await this.restore(uid, head, current, incompatibleCloudSaves);
        } catch (error) {
          cloudFailures.push({
            id: head.id,
            name: backupDetails(head).name,
            reason: failureReason(error, "Couldn’t restore the cloud backup."),
          });
        }
      }
    }
    return {
      conflicts,
      deferred,
      failed: recoveryOnly || cloudFailures.length > 0,
      ...(cloudFailures.length ? { cloudFailures } : {}),
      ...(incompatibleCloudSaves.length
        ? {
            incompatibleCloudSaves: incompatibleCloudSaves.map((issue) =>
              deletions.some(
                (d) =>
                  d.backupOnly &&
                  d.id === issue.id &&
                  d.version === issue.version,
              )
                ? { ...issue, queued: true }
                : issue,
            ),
          }
        : {}),
    };
  }

  private async read(
    head: CloudSaveHead,
    issues: IncompatibleCloudSave[],
    current?: () => boolean,
  ): Promise<SaveRecord | null> {
    let issue = this.incompatible.get(head.id);
    if (!issue || issue.version !== head.version) {
      try {
        return await this.transport.read(head);
      } catch (error) {
        if (
          !(error instanceof SaveRepositoryError) ||
          (error.code !== "incompatible" && error.code !== "unsupported")
        )
          throw error;
        if (current && !current()) return null;
        issue = {
          ...backupDetails(head),
          id: head.id,
          version: head.version,
          code: error.code,
        };
        this.incompatible.set(head.id, issue);
      }
    }
    if (!issues.some((existing) => existing.id === issue.id))
      issues.push(issue);
    return null;
  }

  private async restore(
    uid: string,
    head: CloudSaveHead,
    current: () => boolean,
    issues: IncompatibleCloudSave[],
  ): Promise<void> {
    const record = await this.read(head, issues);
    if (record && current())
      await this.repository.applyCloud(uid, head.id, head.version, record);
  }

  private async upload(
    uid: string,
    entry: SaveMetadata,
    cloudId: string,
    expected: string | undefined,
    current: () => boolean,
  ): Promise<boolean> {
    if (!current()) return false;
    if (!(await this.repository.bindCloud(entry.id, uid, cloudId, entry)))
      return false;
    const record: SaveRecord = await this.repository.read(entry.id);
    if (!current()) return false;
    const version = await this.transport.write(uid, cloudId, expected, record);
    // The next owner recognizes the committed writer/revision if this tenure ended.
    if (!current()) return false;
    await this.repository.acknowledgeCloud(
      entry.id,
      uid,
      cloudId,
      record.metadata.revision,
      version,
      {
        uploadedAt: Date.now(),
        uploadedMinute: record.save.game.date.minute,
      },
    );
    return true;
  }
}
