import { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { DIFFICULTY_LABELS } from "../Constants";
import { formatScore } from "../helpers/Format";
import type { CoopScoreBoard, CoopScoreEntry } from "./Leaderboard";
import {
  localCoopScores,
  readScoreEntries,
  subscribeCoopScores,
} from "./Leaderboard";
import { coopControls } from "./Registry";

export default function CoopLeaderboard({
  board,
  locationName,
  local,
}: {
  board: CoopScoreBoard;
  locationName: string;
  local: boolean;
}) {
  const [entries, setEntries] = useState<CoopScoreEntry[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestedRetry = useRef(false);
  const [revision, setRevision] = useState(0);
  const { locationId, difficulty, playerCount, ownership, durationMonths } =
    board;
  useEffect(
    () =>
      local
        ? undefined
        : subscribeCoopScores(() => setRevision((value) => value + 1)),
    [local],
  );
  useEffect(() => {
    const selection: CoopScoreBoard = {
      mode: "standard",
      locationId,
      difficulty,
      playerCount,
      ownership,
      durationMonths,
    };
    if (local) {
      try {
        setEntries(localCoopScores(selection));
        setFailed(false);
      } catch (_error) {
        setFailed(true);
      }
      return;
    }
    const controller = new AbortController();
    const read = coopControls()?.readScores;
    if (!read) {
      setFailed(true);
      return;
    }
    const retry = requestedRetry.current;
    requestedRetry.current = false;
    void read(selection, controller.signal, retry)
      .then((value) => {
        const scores = readScoreEntries(value, selection);
        if (!controller.signal.aborted) {
          setEntries(scores);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [
    locationId,
    difficulty,
    playerCount,
    ownership,
    durationMonths,
    local,
    attempt,
    revision,
  ]);
  const selection = `${locationName} · ${DIFFICULTY_LABELS[difficulty]} · ${playerCount} players · ${ownership === "Public" ? "Public" : "Investor-owned"} · ${durationMonths} ${durationMonths === 1 ? "month" : "months"}`;
  return (
    <Box
      component="section"
      aria-label="Co-op high scores"
      className="coopLeaderboard"
      sx={{ borderColor: "divider" }}
    >
      <Typography component="h2" variant="h6">
        Co-op high scores
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {selection} · {local ? "This device" : "Online"}
      </Typography>
      <Table size="small" aria-label={`High scores for ${selection}`}>
        <TableHead>
          <TableRow>
            <TableCell>Rank</TableCell>
            <TableCell>Team</TableCell>
            <TableCell align="right">Score</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {entries?.map((entry, rank) => (
            <TableRow key={rank}>
              <TableCell>{rank + 1}</TableCell>
              <TableCell
                component="th"
                scope="row"
                sx={{ overflowWrap: "anywhere" }}
              >
                {entry.companies.join(" · ")}
              </TableCell>
              <TableCell align="right">{formatScore(entry.score)}</TableCell>
            </TableRow>
          ))}
          {(failed || !entries?.length) && (
            <TableRow>
              <TableCell colSpan={3}>
                <Typography role="status" variant="body2">
                  {failed
                    ? "Couldn’t load co-op high scores."
                    : entries
                      ? "Win together to set the first high score."
                      : "Loading high scores…"}
                </Typography>
                {failed && (
                  <Button
                    onClick={() => {
                      requestedRetry.current = true;
                      setFailed(false);
                      setAttempt((value) => value + 1);
                    }}
                  >
                    Try again
                  </Button>
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Box>
  );
}
