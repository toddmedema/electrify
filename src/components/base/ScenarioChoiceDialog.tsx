import { Fragment, useLayoutEffect, useRef } from "react";
import type { GameType, ScenarioChoiceType } from "../../Types";
import { CouchPlayerText } from "../../couch/PlayerColor";
import { useMoney } from "./CurrencyContext";
import { currentCash } from "../../helpers/GameSelectors";
import { Box, Button, Typography } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import {
  pendingScenarioChoice,
  scenarioChoiceDescription,
} from "../../helpers/ScenarioChoices";
import { chooseScenarioResponse } from "../../reducers/GameActions";
import ConceptIcon from "./ConceptIcon";
import "./ScenarioChoiceDialog.scss";

export default function ScenarioChoiceDialog() {
  const game = useAppSelector((state) => state.game);
  const decision = game.inGame ? pendingScenarioChoice(game) : undefined;
  return decision ? <ScenarioChoice game={game} decision={decision} /> : null;
}

function ScenarioChoice({
  game,
  decision,
}: {
  game: GameType;
  decision: ScenarioChoiceType;
}) {
  const { currency, formatMoneyConcise } = useMoney();
  const dispatch = useAppDispatch();
  const dialogRef = useRef<HTMLElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const doc = dialog.ownerDocument;
    const origin = doc.activeElement;
    return () => {
      if (
        origin instanceof HTMLElement &&
        origin.isConnected &&
        dialog.contains(doc.activeElement)
      )
        origin.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    // Consecutive decisions share this scroll pane, even after the player scrolled to an answer.
    if (dialogRef.current) dialogRef.current.scrollTop = 0;
    primaryRef.current?.focus({ preventScroll: true });
  }, [decision.id]);
  const company = game.multiplayer?.clock?.players.find(
    (player) => player.id === game.multiplayer?.seat,
  )?.name;
  const deciding =
    game.multiplayer?.clock?.players.filter(
      (player) => player.pauseReason === "Choosing a response",
    ) ?? [];
  const cash = currentCash(game);
  const options = decision.options.map((option) => {
    const cost = option.cost(game.difficulty);
    return {
      option,
      cost,
      grant: option.upfrontGrant?.(game.difficulty) ?? 0,
      affordable: cost === 0 || cash >= cost,
    };
  });
  const primaryOption = options.find(({ affordable }) => affordable)?.option.id;
  return (
    <section
      ref={dialogRef}
      className="scenarioChoice"
      role="dialog"
      aria-modal="false"
      aria-labelledby="scenarioChoiceTitle"
      aria-describedby="scenarioChoiceDescription"
      data-scenario-choice="true"
    >
      <div className="scenarioChoiceHeader">
        <h2 id="scenarioChoiceTitle">{decision.title}</h2>
        <span className="pausedChip">
          <span aria-hidden="true">
            <ConceptIcon concept="pause" fontSize="small" />
          </span>
          Paused
        </span>
      </div>
      {company && (
        <Typography
          variant="subtitle2"
          sx={{ mb: 1, overflowWrap: "anywhere" }}
        >
          Your company:{" "}
          <CouchPlayerText seatId={game.multiplayer?.seat}>
            {company}
          </CouchPlayerText>
        </Typography>
      )}
      {!!deciding.length && (
        <Typography
          role="status"
          variant="body2"
          color="text.secondary"
          sx={{ mb: 2, overflowWrap: "anywhere" }}
        >
          Still deciding:{" "}
          {deciding.map((player, index) => (
            <Fragment key={player.id}>
              {index > 0 && ", "}
              <CouchPlayerText seatId={player.id}>
                {player.name}
              </CouchPlayerText>
            </Fragment>
          ))}
          . Each company chooses for its own grid.
        </Typography>
      )}
      <Typography
        id="scenarioChoiceDescription"
        sx={{ mb: 2, overflowWrap: "anywhere" }}
      >
        {decision.message}
      </Typography>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))" },
          gap: 2,
        }}
      >
        {options.map(({ option, cost, grant, affordable }) => {
          return (
            <Box
              key={option.id}
              sx={{ display: "flex", flexDirection: "column", gap: 1 }}
            >
              <Typography
                id={`scenarioChoiceOption-${option.id}`}
                variant="body2"
                sx={{
                  color: "text.secondary",
                  overflowWrap: "anywhere",
                }}
              >
                {scenarioChoiceDescription(option, game.difficulty, currency)}
                {!affordable && " · Insufficient cash"}
              </Typography>
              {grant > 0 && (
                <Typography
                  id={`scenarioChoiceGrant-${option.id}`}
                  variant="body2"
                >
                  One-time grant: {formatMoneyConcise(grant)}
                </Typography>
              )}
              {(cost > 0 || grant > 0) && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {affordable ? "Cash after choice" : "More cash needed"}{" "}
                  <strong>
                    {formatMoneyConcise(
                      affordable ? cash + grant - cost : cost - cash,
                    )}
                  </strong>
                </Typography>
              )}
              <Button
                ref={option.id === primaryOption ? primaryRef : undefined}
                fullWidth
                variant={option.id === primaryOption ? "contained" : "outlined"}
                disabled={!affordable}
                aria-describedby={[
                  `scenarioChoiceOption-${option.id}`,
                  ...(grant > 0 ? [`scenarioChoiceGrant-${option.id}`] : []),
                ].join(" ")}
                sx={{
                  mt: "auto",
                  minHeight: 44,
                  whiteSpace: "normal",
                  overflowWrap: "anywhere",
                }}
                onClick={() =>
                  dispatch(
                    chooseScenarioResponse({
                      decisionId: decision.id,
                      optionId: option.id,
                    }),
                  )
                }
              >
                {cost > 0
                  ? `${option.label} (${formatMoneyConcise(cost)})`
                  : option.label}
              </Button>
            </Box>
          );
        })}
      </Box>
    </section>
  );
}
