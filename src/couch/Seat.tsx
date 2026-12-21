import { loadSimulationData } from "../data/SimulationData";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { StyledEngineProvider } from "@mui/material/styles";
import { ThemedApp } from "../App";
import { getDesktop } from "../Desktop";
import { store } from "../Store";
import CompositorContainer from "../components/CompositorContainer";
import { CouchColors } from "./PlayerColor";
import CurrencyProvider from "../components/base/CurrencyProvider";
import UnitsProvider from "../components/base/UnitsContext";
import ScenarioChoiceDialog from "../components/base/ScenarioChoiceDialog";
import {
  hideCursor,
  routeCouchCursor,
  showCursor,
} from "../desktop/CursorPresence";
import { startDesktopInput } from "../desktop/Input";
import { multiplayerSnapshot } from "../reducers/GameActions";
import { applyPresentation } from "../reducers/Settings";
import { layoutChanged } from "../reducers/UI";
import { registerMultiplayerRuntime } from "../multiplayer/Registry";
import { CouchClient } from "./Client";
import { seatPresentation } from "./Presentation";
import type { SettingsType } from "../Types";
import type { GameType } from "../Types";
import type { RoomView } from "../multiplayer/Types";
import { hasMilestoneFeedback } from "../audio/SoundEvents";
import type { EvidenceTargetType } from "../Types";
import { openEvidence } from "../helpers/Evidence";
import "./couch.scss";

const hapticSnapshot = (game: GameType) => ({
  inGame: game.inGame,
  events: game.eventLog ?? [],
  victoryOpen: game.multiplayer?.ending?.outcome === "completed",
  dialogOpen: false,
  dialogTitle: "",
});

/** A seat deliberately boots no save leases, account observers, music or solo clock. */
export default function CouchSeat() {
  const bridge = window.electrifyCouch!;
  const [client] = useState(
    () => new CouchClient(bridge.seatId, bridge.getGeneration(), bridge.post),
  );
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    document.documentElement.dataset.couchSeat = bridge.seatId;
    store.dispatch(
      applyPresentation({
        screenEdgePadding: 0,
        audioEnabled: false,
        controllerVibrationEnabled: false,
      }),
    );
    registerMultiplayerRuntime(client);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const canVibrate = () => {
      const { view, closing } = client.getSnapshot();
      return (
        !!view &&
        !closing &&
        !reducedMotion.matches &&
        store.getState().settings.controllerVibrationEnabled
      );
    };
    let previous: RoomView | undefined;
    const stopStore = client.subscribe(() => {
      const view = client.getSnapshot().view;
      if (!view?.game || view === previous) return;
      const old = previous;
      previous = view;
      const replacesNoticeScope =
        old?.matchId !== view.matchId || old.epoch !== view.epoch;
      if (view.game !== old?.game || replacesNoticeScope)
        store.dispatch(multiplayerSnapshot(view.game, replacesNoticeScope));
      if (
        old?.game &&
        old.matchId === view.matchId &&
        old.epoch === view.epoch &&
        old.revision < view.revision &&
        old.game.date.minute <= view.game.date.minute &&
        canVibrate() &&
        hasMilestoneFeedback(
          hapticSnapshot(old.game),
          hapticSnapshot(view.game),
        )
      )
        bridge.post({ kind: "haptic", cue: "milestone" });
    });
    const stopMessages = bridge.onMessage((message) => {
      const event = message as {
        kind?: string;
        hidden?: boolean;
        generation?: number;
        settings?: SettingsType;
        target?: EvidenceTargetType;
      };
      if (
        event.kind === "cursor" &&
        event.generation === client.generation &&
        typeof event.hidden === "boolean"
      ) {
        if (event.hidden) hideCursor();
        else showCursor();
      } else if (
        event.kind === "presentation" &&
        event.generation === client.generation &&
        event.settings
      ) {
        store.dispatch(
          applyPresentation({
            ...seatPresentation(event.settings),
            controllerVibrationEnabled:
              event.settings.controllerVibrationEnabled,
          }),
        );
      } else if (
        event.kind === "evidence" &&
        event.generation === client.generation &&
        event.target
      ) {
        store.dispatch(openEvidence(event.target));
      } else client.receive(message);
    });
    const stopCursor = routeCouchCursor((source) => {
      if (source === "restore") bridge.post({ kind: "cursor-restore" });
    });
    const stopInput = startDesktopInput(store, getDesktop()!, (cue) => {
      if (cue === "confirm" && canVibrate())
        bridge.post({ kind: "haptic", cue });
    });
    const resize = () => store.dispatch(layoutChanged());
    window.addEventListener("resize", resize);
    // The preload buffers the initial baseline until this subscription is installed.
    return () => {
      stopStore();
      stopMessages();
      stopCursor();
      stopInput();
      client.dispose();
      registerMultiplayerRuntime(undefined);
      window.removeEventListener("resize", resize);
    };
    // Client lifetime matches this isolated document, not individual world publications.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, bridge]);
  const location = state.view?.game?.location;
  const ending = state.view?.game?.multiplayer?.ending;
  const allRetired = (state.view?.grids ?? []).every((grid) => grid.retired);
  useEffect(() => {
    if (!location) return;
    let live = true;
    void loadSimulationData(location)
      .then(() => {
        if (live) setLoaded(true);
      })
      .catch((error: Error) => {
        if (live) setLoadError(error.message);
      });
    return () => {
      live = false;
    };
  }, [location?.id, location?.watershedId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <StyledEngineProvider injectFirst>
      <ThemedApp>
        <CouchColors.Provider
          value={state.view?.game?.multiplayer?.utilityColors}
        >
          <UnitsProvider>
            <CurrencyProvider>
              <div className="appFrame couchSeat">
                {state.error && <div role="alert">{state.error}</div>}
                <div className="appFrameBody">
                  {loadError ? (
                    <div role="alert">
                      <p>{loadError}</p>
                      <button onClick={() => window.location.reload()}>
                        Reload this company
                      </button>
                    </div>
                  ) : loaded ? (
                    <CompositorContainer store={store} />
                  ) : (
                    <p role="status">Preparing your company…</p>
                  )}
                </div>
                {/* Keep the frozen map mounted and put entry focus on the result action. */}
                {loaded && !loadError && ending && (
                  <Dialog
                    open
                    className="couchCompanyResult"
                    aria-labelledby="couch-result-title"
                    fullWidth
                    maxWidth="xs"
                    disableAutoFocus
                  >
                    <DialogTitle
                      id="couch-result-title"
                      data-outcome={ending.outcome}
                    >
                      {ending.title}
                    </DialogTitle>
                    <DialogContent>
                      {ending.reason && (
                        <Typography>{ending.reason}</Typography>
                      )}
                      <Typography>
                        Your grid stays as it ended.
                        {!allRetired && " The other companies can play on."}
                      </Typography>
                    </DialogContent>
                    <DialogActions>
                      <Button
                        autoFocus
                        onClick={() =>
                          void client.leave().catch(() => undefined)
                        }
                      >
                        Save & Quit for everyone
                      </Button>
                    </DialogActions>
                  </Dialog>
                )}
                <ScenarioChoiceDialog />
              </div>
            </CurrencyProvider>
          </UnitsProvider>
        </CouchColors.Provider>
      </ThemedApp>
    </StyledEngineProvider>
  );
}
