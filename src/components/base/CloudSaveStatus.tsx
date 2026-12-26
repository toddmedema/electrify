import { useState } from "react";
import { deleteCloudBackup, retryCloudSync } from "../../CloudSaves";
import type { IncompatibleCloudSave } from "../../Types";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
  AlertTitle,
  Button,
  Stack,
  Typography,
} from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { sessionChanged } from "../../SaveLibrary";
import SignInButtons from "./SignInButtons";
import { refreshToUpdate } from "../../helpers/Cache";
import { isDesktopApp } from "../../Desktop";

type BackupLabel = { name?: string; id: string };
function distinctName({ name, id }: BackupLabel, items: BackupLabel[]) {
  if (!name) return `Backup ${id}`;
  return items.some((item) => item.name === name && item.id !== id)
    ? `${name} · ${id}`
    : name;
}

function BackupRow({
  issue,
  name,
  uid,
}: {
  issue: IncompatibleCloudSave;
  name: string;
  uid: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const queued = pending || issue.queued;
  const date = issue.savedAt && new Date(issue.savedAt).toLocaleString();
  const remove = async () => {
    setError(false);
    setPending(true);
    try {
      await deleteCloudBackup(uid, issue);
      setConfirm(false);
    } catch {
      setError(true);
      setPending(false);
    }
  };
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={1}
      sx={{
        alignItems: { xs: "flex-start", sm: "center" },
        mt: 1,
        pt: 1,
        borderTop: 1,
        borderColor: "divider",
      }}
    >
      <Stack sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {name}
        </Typography>
        {date && <Typography variant="caption">{date}</Typography>}
      </Stack>
      <Button
        aria-label={`${queued ? "Deletion queued" : "Delete backup"} for ${name}${date ? " " + date : ""}`}
        disabled={queued}
        onClick={() => setConfirm(true)}
      >
        {queued ? "Deletion queued" : "Delete"}
      </Button>
      <Dialog
        open={confirm}
        onClose={pending ? undefined : () => setConfirm(false)}
        aria-labelledby="delete-backup-title"
        aria-describedby="delete-backup-details"
        maxWidth="xs"
      >
        <DialogTitle id="delete-backup-title">Delete cloud backup?</DialogTitle>
        <DialogContent sx={{ overflowWrap: "anywhere" }}>
          <Typography id="delete-backup-details">
            “{name}”{date && ` (${date})`}{" "}
            {isDesktopApp()
              ? "will leave your Steam Cloud backup list on the next sync. Other devices’ backup files may still contain it."
              : "will leave your cloud backup list after the next successful sync. Deleting the stored data may take longer."}{" "}
            Games on this device will stay. Older versions of Electrify may also
            delete synced copies on other devices.
          </Typography>
          {error && (
            <Alert severity="error">
              Couldn’t queue the deletion. Try again.
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            autoFocus
            disabled={pending}
            onClick={() => setConfirm(false)}
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={pending}
            onClick={() => void remove()}
          >
            Delete backup
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

/**
 * Cloud backup messages that need the player: the sign-in invitation and the alerts that ask
 * for an action. Routine sync state lives in the header (CloudSyncIndicator).
 */
export default function CloudSaveStatus(): React.JSX.Element | null {
  const dispatch = useAppDispatch();
  const {
    cloudState,
    cloudUid,
    cloudFailures = [],
    cloudConflicts,
    incompatibleCloudSaves = [],
  } = useAppSelector((state) => state.saves);
  if (
    process.env.REACT_APP_DESKTOP === "true" &&
    isDesktopApp() &&
    (cloudState === "offline" ||
      cloudState === "signedOut" ||
      cloudState === "initializing" ||
      !cloudState)
  )
    return (
      <Typography variant="body2" color="text.secondary">
        Games save on this device. Steam Cloud syncs when Steam is online and
        cloud saves are enabled.
      </Typography>
    );
  if (cloudState === "signedOut" || !cloudState)
    return (
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        sx={{ alignItems: { sm: "center" } }}
      >
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Saves stay on this device. Sign in for cloud backup and access on
          other devices.
        </Typography>
        <SignInButtons />
      </Stack>
    );
  if (
    !incompatibleCloudSaves.length &&
    !cloudConflicts &&
    !cloudFailures.length
  )
    return null;
  const rows = (code: IncompatibleCloudSave["code"]) =>
    cloudUid &&
    incompatibleCloudSaves
      .filter((issue) => issue.code === code)
      .map((issue) => (
        <BackupRow
          key={JSON.stringify([cloudUid, issue.id, issue.version])}
          uid={cloudUid}
          name={distinctName(issue, incompatibleCloudSaves)}
          issue={issue}
        />
      ));
  return (
    <Stack
      spacing={1.5}
      sx={{
        overflowWrap: "anywhere",
        "& .MuiAlert-message": { flex: 1, minWidth: 0 },
      }}
    >
      {!!cloudFailures.length && (
        <Alert severity="error">
          <AlertTitle>Some saves couldn’t sync</AlertTitle>
          <Stack spacing={1}>
            {cloudFailures.map((failure) => (
              <div key={failure.id}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {distinctName(failure, cloudFailures)}
                </Typography>
                <Typography variant="body2">{failure.reason}</Typography>
              </div>
            ))}
            <Button
              sx={{ alignSelf: "flex-start" }}
              variant="outlined"
              disabled={cloudState !== "failed"}
              onClick={retryCloudSync}
            >
              {cloudState === "syncing" ? "Retrying…" : "Retry now"}
            </Button>
          </Stack>
        </Alert>
      )}
      {incompatibleCloudSaves.some(({ code }) => code === "unsupported") && (
        <Alert severity="warning">
          <AlertTitle>Some backups use an older format</AlertTitle>
          Electrify can’t open these backups. They’re still in your account.
          {rows("unsupported")}
        </Alert>
      )}
      {incompatibleCloudSaves.some(({ code }) => code === "incompatible") && (
        <Alert severity="warning">
          <AlertTitle>Some backups need the latest version</AlertTitle>
          <Typography variant="body2" sx={{ mb: 2 }}>
            A newer version of Electrify saved some of your cloud backups.
            They're safe in your account. Refresh to update, and they'll load
            normally.
          </Typography>
          <Button variant="contained" onClick={refreshToUpdate}>
            Refresh to update
          </Button>
          {rows("incompatible")}
        </Alert>
      )}
      {cloudConflicts && (
        <Alert
          severity="info"
          onClose={() => dispatch(sessionChanged({ cloudConflicts: false }))}
        >
          A game changed on two devices. Both copies were kept
          {incompatibleCloudSaves.length
            ? " on this device and in your account."
            : " in your saved games."}
        </Alert>
      )}
    </Stack>
  );
}
