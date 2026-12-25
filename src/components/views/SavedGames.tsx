import * as React from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import EmptyResults from "../base/EmptyResults";
import { Tooltip } from "../base/ThemedTooltip";
import { TransitionGroup } from "react-transition-group";
import { OverflowMenuGlyph } from "../base/Glyphs";
import { useAppDispatch, useAppSelector } from "../../Store";
import { navigate } from "../../reducers/Card";
import { snackbarOpen } from "../../reducers/UI";
import { reportSaveDeleteFailure } from "../../SaveDiagnostics";
import { isResumableStatus, sortSaves } from "../../SaveModel";
import {
  deleteSavedGame,
  exportCurrentSave,
  exportSaveRecovery,
  exportSavedGame,
  readSavedGame,
  refreshSavedGames,
  resumeSavedGame,
  retryCurrentSave,
} from "../../SaveSession";
import { difficultyLabel } from "../../Constants";
import { SaveMetadata, SavedRunResult, SaveStatus } from "../../Types";
import ScreenPage from "../base/ScreenPage";
import RemovalCollapse from "../base/RemovalCollapse";
import RenameSaveDialog from "../base/RenameSaveDialog";
import SavedResultDialog from "../base/SavedResultDialog";
import CloudSaveStatus from "../base/CloudSaveStatus";
import CloudSyncIndicator from "../base/CloudSyncIndicator";
import ShareSaveDialog from "../base/ShareSaveDialog";
import { isDesktopApp } from "../../Desktop";
import { restoreMenuFocus } from "../base/useMenuKeys";
import { takeShellFocus, useLeaveSavedGames } from "./SavedGamesShell";

const SEARCH_COLLAPSE_ID = "saved-game-search";
const collapseId = (id: string) => `saved-game-removal-${id}`;

const STATUS_LABELS: Record<SaveStatus, string> = {
  inProgress: "In progress",
  completed: "Completed",
  bankrupt: "Bankrupt",
  fired: "Fired",
};

export default function SavedGames(): React.JSX.Element {
  const dispatch = useAppDispatch();
  const onBack = useLeaveSavedGames();
  const page = React.useRef<HTMLDivElement>(null);
  // Replacing the page shell must not drop focus the player had already put on Back.
  React.useLayoutEffect(() => {
    if (takeShellFocus())
      page.current
        ?.querySelector<HTMLElement>('button[aria-label="Back"]')
        ?.focus({ preventScroll: true });
  }, []);
  const saves = useAppSelector((state) => state.saves);
  const inGame = useAppSelector((state) => state.game.inGame);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const [search, setSearch] = React.useState("");
  const [sharing, setSharing] = React.useState<string>();
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [menu, setMenu] = React.useState<{
    anchor: HTMLButtonElement;
    save: SaveMetadata;
  }>();
  const [rename, setRename] = React.useState<{ id: string; name: string }>();
  const [deleting, setDeleting] = React.useState<{
    id: string;
    name: string;
    pending?: boolean;
    closing?: boolean;
  }>();
  const [removal, setRemoval] = React.useState<{
    id: string;
    phase: "deleting" | "closing" | "collapsing";
  }>();
  const [deleted, setDeleted] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [historical, setHistorical] = React.useState<{
    name: string;
    result: SavedRunResult;
  }>();
  const unavailableMessage = (save: SaveMetadata) =>
    save.unsupported
      ? "Unsupported save format. This older game stays on this device and won’t sync."
      : saves.unavailable?.[save.id]?.message;
  const [unavailable, setUnavailable] = React.useState<Record<string, string>>(
    {},
  );
  const deleteTrigger = React.useRef<HTMLButtonElement>();
  const deleteCancel = React.useRef<HTMLButtonElement>(null);
  const deleteAttempt = React.useRef<AbortController>();
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  React.useEffect(
    () => () => {
      deleteAttempt.current?.abort();
      deleteAttempt.current = undefined;
    },
    [],
  );
  React.useEffect(() => {
    void refreshSavedGames();
  }, []);
  const perform = async (
    operation: () => Promise<unknown>,
  ): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      await operation();
      return true;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Couldn't complete this action. Try again.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };
  const closeDeleteDialog = () => {
    setDeleting((request) => request && { ...request, closing: true });
  };
  const deleteDialogExited = () => {
    setDeleting(undefined);
    const trigger = deleteTrigger.current;
    deleteTrigger.current = undefined;
    if (removal?.phase !== "closing") {
      trigger?.focus({ preventScroll: true });
      return;
    }

    const actions = Array.from(
      page.current?.querySelectorAll<HTMLButtonElement>(
        ".saveEntry button[aria-haspopup='menu']",
      ) ?? [],
    ).filter((button) => !button.closest("[inert]"));
    const index = trigger ? actions.indexOf(trigger) : -1;
    const next = actions[index + 1] ?? actions[index - 1];
    (
      next ??
      page.current?.querySelector<HTMLButtonElement>(
        "button[aria-label='Back']",
      )
    )?.focus({ preventScroll: true });
    setRemoval({ ...removal, phase: "collapsing" });
  };
  const removalFinished = (id: string) => {
    setRemoval((current) =>
      current?.id === id && current.phase === "collapsing"
        ? undefined
        : current,
    );
  };
  const deleteGame = async () => {
    if (!deleting || deleting.closing || busy || deleteAttempt.current) return;
    const controller = new AbortController();
    deleteAttempt.current = controller;
    const started = performance.now();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setBusy(true);
    setError("");
    setRemoval({ id: deleting.id, phase: "deleting" });
    try {
      // Race the UI deadline as well as aborting storage: an unavailable browser API
      // must never keep this dialog modal, even if it ignores cancellation.
      const deadline = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          "abort",
          () => reject(new DOMException("Delete cancelled", "AbortError")),
          { once: true },
        );
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, 6000);
      });
      await Promise.race([
        deleteSavedGame(deleting.id, controller.signal),
        deadline,
      ]);
      if (deleteAttempt.current === controller) {
        setDeleted((ids) => new Set(ids).add(deleting.id));
        setRemoval({ id: deleting.id, phase: "closing" });
        closeDeleteDialog();
      }
    } catch (failure) {
      // Unmount cancels this view's work without reporting a failure or changing a
      // newer view. Promise.race also consumes any late storage rejection.
      if (controller.signal.aborted && !timedOut) return;
      setRemoval(undefined);
      reportSaveDeleteFailure(failure, {
        timedOut,
        elapsedMs: Math.round(performance.now() - started),
        saveCount: saves.entries.length,
        activeSave: deleting.id === saves.activeId,
        pendingSave: !!deleting.pending,
        saveState: saves.saveState,
        cloudState: saves.cloudState,
      });
      if (timedOut) {
        closeDeleteDialog();
        dispatch(
          snackbarOpen("Delete may have failed. Please try again later."),
        );
      } else {
        setError(
          failure instanceof Error
            ? failure.message
            : "Couldn't delete this saved game. Please try again.",
        );
      }
    } finally {
      clearTimeout(timer);
      if (deleteAttempt.current === controller) {
        deleteAttempt.current = undefined;
        setBusy(false);
      }
    }
  };
  const viewResult = (save: SaveMetadata) => {
    void perform(async () => {
      try {
        const record = await readSavedGame(save.id);
        if (!record.result)
          throw new Error("This saved game has no result to view.");
        setHistorical({ name: record.metadata.name, result: record.result });
      } catch (failure) {
        setUnavailable((previous) => ({
          ...previous,
          [save.id]: "Result unavailable",
        }));
        throw failure;
      }
    });
  };
  const loadSave = (save: SaveMetadata) => {
    void perform(async () => {
      await resumeSavedGame(save.id);
      if (save.id === saves.activeId && inGame) focusGameMenu();
    });
  };
  const focusGameMenu = () => {
    restoreMenuFocus(".gameMenuButton");
  };
  const loadUnsavedGame = () => {
    dispatch(navigate("FACILITIES"));
    focusGameMenu();
  };
  const activeId = saves.activeId;
  const pending =
    activeId && inGame && !saves.entries.some((entry) => entry.id === activeId);
  const entries = sortSaves(saves.entries.filter(({ id }) => !deleted.has(id)));
  const showSearch = entries.length > 3;
  const waitingForDialog = !!removal && removal.phase !== "collapsing";
  const query =
    showSearch || waitingForDialog ? search.trim().toLocaleLowerCase() : "";
  const filtered = entries.filter((entry) =>
    `${entry.name} ${entry.scenarioName}`.toLocaleLowerCase().includes(query),
  );
  const removalChild = (
    child: React.ReactElement<React.ComponentProps<typeof RemovalCollapse>>,
  ) => {
    // TransitionGroup escapes React keys. Use the row ID to find its retained child.
    const animate =
      !!removal &&
      (child.props.id === collapseId(removal.id) ||
        child.props.id === SEARCH_COLLAPSE_ID);
    return React.cloneElement(child, {
      animate,
      in: animate && waitingForDialog ? true : child.props.in,
    });
  };
  const collapseSpacing = { "&&": { marginTop: 0 } };
  return (
    <ScreenPage
      ref={page}
      id="gameCard"
      title="Saved games"
      onBack={onBack}
      trailing={<CloudSyncIndicator />}
    >
      <Box className="scrollable" sx={{ width: "100%", overflowY: "auto" }}>
        <Stack
          spacing={2}
          className="savedGames"
          sx={{
            width: "100%",
            pt: { xs: 2, sm: 3 },
            boxSizing: "border-box",
            pb: "max(24px, env(safe-area-inset-bottom))",
          }}
        >
          <CloudSaveStatus />
          <TransitionGroup component={null} childFactory={removalChild}>
            {showSearch && (
              <RemovalCollapse
                key="search"
                id={SEARCH_COLLAPSE_ID}
                sx={collapseSpacing}
              >
                <Box sx={{ pt: 2 }}>
                  <TextField
                    fullWidth
                    size="small"
                    className="saveSearch"
                    inputRef={searchInput}
                    label="Search saves"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </Box>
              </RemovalCollapse>
            )}
          </TransitionGroup>
          {error && !deleting && (
            <Alert severity="error" role="alert" onClose={() => setError("")}>
              {error}
            </Alert>
          )}
          {saves.error && (
            <Alert
              severity="error"
              action={
                <Button onClick={() => void refreshSavedGames()}>Retry</Button>
              }
            >
              {saves.error}
            </Alert>
          )}
          {saves.saveState === "failed" && !pending && (
            <Alert severity="warning">
              <Typography sx={{ fontWeight: 600 }}>Save failed</Typography>
              <Typography variant="body2">
                {saves.saveError || "Your latest progress hasn't been saved."}
              </Typography>
              <Stack
                direction="row"
                spacing={1}
                sx={{ mt: 1, flexWrap: "wrap" }}
              >
                <Button
                  disabled={busy}
                  onClick={() => void perform(retryCurrentSave)}
                >
                  Retry save
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void perform(exportCurrentSave)}
                >
                  Export current game
                </Button>
              </Stack>
            </Alert>
          )}
          <TransitionGroup component={null} childFactory={removalChild}>
            {pending && activeId && !deleted.has(activeId) && (
              <RemovalCollapse
                key={activeId}
                id={collapseId(activeId)}
                onExited={() => removalFinished(activeId)}
                sx={collapseSpacing}
              >
                <Box sx={{ pt: 2 }}>
                  <Paper
                    variant="outlined"
                    component="article"
                    className="saveEntry"
                    aria-label="Unsaved current game"
                  >
                    <Stack spacing={1}>
                      <Typography
                        component="h2"
                        variant="h6"
                        sx={{ overflowWrap: "anywhere" }}
                      >
                        {saves.pendingName || "Current game"}
                      </Typography>
                      <Typography color="warning.main" variant="body2">
                        Unsaved
                      </Typography>
                      <Typography
                        variant="body2"
                        role={
                          saves.saveState === "failed" ? "alert" : undefined
                        }
                      >
                        {saves.saveError ||
                          "Keep this game open while saving is unavailable."}
                      </Typography>
                      <Stack
                        direction={{ xs: "column", sm: "row" }}
                        spacing={1}
                      >
                        <Button
                          variant="contained"
                          data-dialog-primary
                          onClick={loadUnsavedGame}
                        >
                          Load
                        </Button>
                        <Button
                          onClick={() => void perform(retryCurrentSave)}
                          disabled={busy}
                        >
                          Retry save
                        </Button>
                        <Button
                          onClick={() => void perform(exportCurrentSave)}
                          disabled={busy}
                        >
                          Export current game
                        </Button>
                        <Button
                          color="primary"
                          onClick={(event) => {
                            setError("");
                            deleteTrigger.current = event.currentTarget;
                            setDeleting({
                              id: activeId,
                              name: saves.pendingName || "Current game",
                              pending: true,
                            });
                          }}
                          disabled={busy}
                        >
                          Discard and leave
                        </Button>
                      </Stack>
                    </Stack>
                  </Paper>
                </Box>
              </RemovalCollapse>
            )}
          </TransitionGroup>
          <TransitionGroup component={null} childFactory={removalChild}>
            {filtered.map((save) => {
              const current = save.id === saves.activeId && inGame;
              const resumable = isResumableStatus(save.status);
              const timestamp = new Date(save.savedAt).toLocaleString(
                undefined,
                {
                  dateStyle: "medium",
                  timeStyle: "short",
                },
              );
              const message = unavailableMessage(save) || unavailable[save.id];
              const title = save.name;
              const subtitle = `${save.date.month} ${save.date.year} · ${difficultyLabel(save.difficulty)} · ${save.locationName}`;
              return (
                <RemovalCollapse
                  key={save.id}
                  id={collapseId(save.id)}
                  onExited={() => removalFinished(save.id)}
                  sx={collapseSpacing}
                >
                  <Box sx={{ pt: 2 }}>
                    <Paper
                      variant="outlined"
                      component="article"
                      className="saveEntry"
                      data-save-id={save.id}
                      data-current-save={current || undefined}
                      aria-label={title}
                    >
                      <Stack
                        direction="row"
                        spacing={1}
                        useFlexGap
                        sx={{
                          alignItems: "flex-start",
                          flexWrap: "wrap",
                          justifyContent: "flex-end",
                        }}
                      >
                        <Typography
                          component="h2"
                          variant="h6"
                          sx={{
                            flex: "1 1 9.5rem",
                            minWidth: 0,
                            fontWeight: 600,
                            overflowWrap: "anywhere",
                          }}
                        >
                          {title}
                        </Typography>
                        <Stack direction="row" spacing={1}>
                          <IconButton
                            aria-label={`Actions for ${title}`}
                            aria-haspopup="menu"
                            aria-expanded={
                              menu?.save.id === save.id ? true : undefined
                            }
                            disabled={busy}
                            onClick={(event) =>
                              setMenu({ anchor: event.currentTarget, save })
                            }
                          >
                            <OverflowMenuGlyph />
                          </IconButton>
                          <Button
                            variant="contained"
                            data-dialog-primary
                            disabled={
                              busy || (!current && !!unavailableMessage(save))
                            }
                            onClick={() =>
                              resumable ? loadSave(save) : viewResult(save)
                            }
                          >
                            {resumable ? "Load" : "View result"}
                          </Button>
                        </Stack>
                      </Stack>
                      <Tooltip title={subtitle} describeChild>
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          sx={{ mt: 0.5 }}
                        >
                          {subtitle}
                        </Typography>
                      </Tooltip>
                      <Typography
                        component="div"
                        variant="caption"
                        color="text.secondary"
                        sx={{ mt: 0.5 }}
                      >
                        <Tooltip title={timestamp} describeChild>
                          <time
                            dateTime={save.savedAt}
                            aria-label={
                              current && saves.saveState === "saving"
                                ? undefined
                                : `Saved ${timestamp}`
                            }
                          >
                            {current && saves.saveState === "saving"
                              ? "Saving…"
                              : `Saved ${timestamp}`}
                          </time>
                        </Tooltip>
                      </Typography>
                      {save.status !== "inProgress" && (
                        <Typography
                          variant="body2"
                          color={resumable ? "text.primary" : "error.main"}
                          sx={{ mt: 0.5 }}
                        >
                          {STATUS_LABELS[save.status]}
                        </Typography>
                      )}
                      {message && (
                        <Typography
                          variant="body2"
                          sx={{
                            mt: 0.5,
                            color: save.unsupported
                              ? "var(--warning-icon)"
                              : "error.main",
                          }}
                        >
                          {message}
                        </Typography>
                      )}
                    </Paper>
                  </Box>
                </RemovalCollapse>
              );
            })}
          </TransitionGroup>
          {!removal &&
            !saves.loading &&
            !entries.length &&
            !pending &&
            !saves.error && (
              <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
                <Typography component="h2" variant="h6">
                  No saved games yet
                </Typography>
                <Typography color="text.secondary" sx={{ my: 1 }}>
                  Start a game to save your progress automatically.
                </Typography>
                <Button
                  variant="contained"
                  data-dialog-primary
                  onClick={() => dispatch(navigate("NEW_GAME"))}
                >
                  New game
                </Button>
              </Paper>
            )}
          {!removal && entries.length > 0 && !filtered.length && (
            <EmptyResults
              message="No saved games match your search."
              action="Clear search"
              onReset={() => {
                setSearch("");
                searchInput.current?.focus();
              }}
            />
          )}
        </Stack>
      </Box>
      <Menu
        anchorEl={menu?.anchor}
        open={!!menu}
        onClose={() => setMenu(undefined)}
        disableRestoreFocus={!!deleting || !!rename || !!historical}
      >
        <MenuItem
          onClick={() => {
            setRename(menu?.save);
            setMenu(undefined);
          }}
        >
          Rename
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (!menu) return;
            const { id } = menu.save;
            setMenu(undefined);
            if (unavailableMessage(menu.save))
              void perform(() => exportSaveRecovery(id));
            else if (process.env.REACT_APP_DESKTOP === "true" && isDesktopApp())
              void perform(() => exportSavedGame(id));
            else setSharing(id);
          }}
        >
          {menu && unavailableMessage(menu.save)
            ? "Download recovery data"
            : process.env.REACT_APP_DESKTOP === "true" && isDesktopApp()
              ? "Export save"
              : "Share"}
        </MenuItem>
        {menu?.save.status === "completed" &&
          !unavailableMessage(menu.save) && (
            <MenuItem
              onClick={() => {
                const save = menu.save;
                setMenu(undefined);
                viewResult(save);
              }}
            >
              View result
            </MenuItem>
          )}
        <MenuItem
          onClick={() => {
            if (!menu) return;
            setError("");
            deleteTrigger.current = menu.anchor;
            setDeleting(menu.save);
            setMenu(undefined);
          }}
        >
          Delete
        </MenuItem>
      </Menu>
      <RenameSaveDialog save={rename} onClose={() => setRename(undefined)} />
      <ShareSaveDialog id={sharing} onClose={() => setSharing(undefined)} />
      <Dialog
        open={!!deleting && !deleting.closing}
        onClose={busy ? undefined : closeDeleteDialog}
        disableRestoreFocus
        transitionDuration={reduceMotion ? 0 : undefined}
        fullWidth
        maxWidth="xs"
        aria-labelledby="delete-save-title"
        aria-describedby="delete-save-message"
        slotProps={{
          transition: {
            onEntered: () => deleteCancel.current?.focus(),
            onExited: deleteDialogExited,
          },
        }}
      >
        <DialogTitle id="delete-save-title">
          {deleting?.pending ? "Discard this game?" : "Delete saved game?"}
        </DialogTitle>
        <DialogContent>
          <Typography
            id="delete-save-message"
            sx={{ overflowWrap: "anywhere" }}
          >
            {deleting?.pending
              ? `“${deleting.name}” has never been saved. Its progress will be permanently discarded.`
              : `“${deleting?.name}” will be permanently deleted.${deleting?.id === saves.activeId ? " This will also close the current game." : ""}`}
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            autoFocus
            ref={deleteCancel}
            disabled={busy}
            onClick={closeDeleteDialog}
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy || deleting?.closing}
            onClick={() => void deleteGame()}
          >
            {busy || removal?.phase === "closing"
              ? "Deleting…"
              : deleting?.pending
                ? "Discard and leave"
                : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
      <SavedResultDialog
        result={historical?.result}
        name={historical?.name}
        onClose={() => setHistorical(undefined)}
      />
    </ScreenPage>
  );
}
