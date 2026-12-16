import type { AppThunk, RootState } from "../Store";
import { setPlanningComparison } from "../reducers/UI";
import { forecastWorkerSnapshot } from "../components/base/ForecastWorkerSnapshot";
import { createOutlookWorker } from "../components/base/OutlookWorkerClient";
import type {
  OutlookReply,
  OutlookRequest,
} from "../components/base/OutlookForecast";
import type {
  FacilityShoppingType,
  TerritoryId,
  TerritoryTileId,
} from "../Types";

// A later purchase supersedes the earlier estimate in this store only.
const pending = new WeakMap<() => RootState, Worker>();

/** Re-run from the immutable state immediately before the accepted order. The
 * preview could still be loading or showing a different payment method. */
export const trackPurchase =
  (
    initial: RootState,
    facility: FacilityShoppingType,
    financed: boolean,
    territoryId?: TerritoryId,
    tileId?: TerritoryTileId,
  ): AppThunk =>
  (dispatch, getState) => {
    const { game, ui } = initial;
    const planningMonth = ui?.planningMonth;
    if (
      planningMonth === undefined ||
      planningMonth < game.date.monthsElapsed ||
      game.multiplayer ||
      game.tutorialStep >= 0
    )
      return;
    const current = () => {
      const state = getState();
      return (
        state.ui.evidenceRunId === ui.evidenceRunId &&
        state.ui.planningRevision === ui.planningRevision &&
        state.ui.planningMonth === planningMonth
      );
    };
    if (!current()) return;
    pending.get(getState)?.terminate();
    pending.delete(getState);
    dispatch(setPlanningComparison(undefined));
    const finish = (worker: Worker) => {
      if (pending.get(getState) !== worker) return false;
      pending.delete(getState);
      worker.terminate();
      return true;
    };
    try {
      const worker = createOutlookWorker();
      pending.set(getState, worker);
      worker.onerror = (event) => {
        event.preventDefault();
        finish(worker);
      };
      worker.onmessageerror = () => finish(worker);
      worker.onmessage = ({
        data: { result, error },
      }: MessageEvent<OutlookReply>) => {
        if (
          finish(worker) &&
          current() &&
          !error &&
          typeof result === "object" &&
          result &&
          "baseline" in result &&
          "commissionedMinute" in result &&
          result.financed === financed &&
          result.month === planningMonth
        )
          dispatch(
            setPlanningComparison({
              ...result,
              projectName: facility.name,
              purchasedMinute: game.date.minute,
              site: tileId,
            }),
          );
      };
      const request: OutlookRequest = {
        requestId: 1,
        kind: "buildComparison",
        game: forecastWorkerSnapshot(game),
        facility,
        territoryId,
        tileId,
        comparison: { financed, planningMonth },
      };
      worker.postMessage(request);
    } catch {
      // A forecast failure never reverses an accepted order. Actuals remain available.
      const worker = pending.get(getState);
      if (worker) finish(worker);
    }
  };
