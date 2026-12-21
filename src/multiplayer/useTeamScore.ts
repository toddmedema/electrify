import { useEffect, useRef, useState } from "react";
import { notifyCoopScoreSaved, readPlacement } from "./Leaderboard";

export type TeamScoreStatus = "saving" | "failed" | { rank: number | null };

export function useTeamScore(
  matchId: string | undefined,
  submit: (userAction: boolean) => Promise<unknown>,
) {
  const [result, setResult] = useState<{
    matchId: string;
    status: TeamScoreStatus;
  }>();
  const [retry, setRetry] = useState({ matchId: "", attempt: 0 });
  const request = useRef(submit);
  request.current = submit;
  useEffect(() => {
    if (!matchId) return;
    let live = true;
    setResult({ matchId, status: "saving" });
    void request
      .current(retry.matchId === matchId)
      .then(readPlacement)
      .then(
        (status) => {
          notifyCoopScoreSaved();
          if (live) setResult({ matchId, status });
        },
        () => {
          if (live) setResult({ matchId, status: "failed" });
        },
      );
    return () => {
      live = false;
    };
  }, [matchId, retry]);
  return {
    scoreStatus:
      result && result.matchId === matchId ? result.status : undefined,
    onRetryScore: () => {
      if (matchId) setRetry((prev) => ({ matchId, attempt: prev.attempt + 1 }));
    },
  };
}
