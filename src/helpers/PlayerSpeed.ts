import type { AppThunk } from "../Store";
import type { SpeedType } from "../Types";
import { setSpeed } from "../reducers/Game";
import { advanceThroughMonth } from "../reducers/UI";

/** Player controls can resume an interrupted target. Automatic speed restoration cannot. */
export const playerSpeed =
  (speed: SpeedType): AppThunk =>
  (dispatch, getState) => {
    const { ui, game } = getState();
    if (
      speed !== "PAUSED" &&
      game.speed === "PAUSED" &&
      ui.advanceMonth !== undefined
    ) {
      dispatch(advanceThroughMonth(ui.advanceMonth));
      if (getState().game.speed === "PAUSED") return;
    }
    dispatch(setSpeed(speed));
  };
