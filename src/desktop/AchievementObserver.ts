import { standardCoopAchievements } from "../multiplayer/AchievementEligibility";
import type { AppStore } from "../Store";
import type { DesktopBridge } from "../Desktop";

/** Reducer telemetry is already earned evidence; restores only retry its durable intent. */
export function startAchievements(
  store: Pick<AppStore, "getState" | "subscribe">,
  desktop: DesktopBridge,
): () => void {
  let stopped = false;
  let sent = "";
  let standardRun: number | undefined;
  let restoredAwards = new Set<string>();
  const publish = () => {
    const { game, saves, ui } = store.getState();
    const progress = game.desktopAchievements;
    const standard = standardCoopAchievements(game);
    const run = standard ? (ui.evidenceRunId ?? 0) : undefined;
    if (run !== standardRun) {
      standardRun = run;
      restoredAwards = new Set(standard ? progress?.earned : undefined);
      sent = "";
    }
    if (
      stopped ||
      saves.transitioning ||
      (game.customScenario && !standard) ||
      !progress ||
      !desktop.submitAchievements
    )
      return;
    const intent = {
      earned: progress.earned.filter((id) => !restoredAwards.has(id)),
      completion: standard ? undefined : progress.completion,
    };
    const key = JSON.stringify(intent);
    if (key === sent || (!intent.earned.length && !intent.completion)) return;
    sent = key;
    void desktop.submitAchievements(intent).catch(() => {
      if (sent === key) sent = "";
    });
  };
  publish();
  const unsubscribe = store.subscribe(publish);
  const retry = setInterval(publish, 5000);
  return () => {
    stopped = true;
    clearInterval(retry);
    unsubscribe();
  };
}
