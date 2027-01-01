import { CouchPlayerText } from "../../couch/PlayerColor";
import { useMoney } from "./CurrencyContext";
import * as React from "react";
import { IconButton, Toolbar, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { useAppDispatch, useAppSelector } from "../../Store";
import { setSpeed } from "../../reducers/Game";
import { isDesktopScreen } from "../../Globals";
import { buildSpeedOptions, sharedClockSpeedProps } from "./SpeedControls";

export interface CatalogTitleBarProps {
  /** Sits before the title */
  icon: React.ReactNode;
  title: React.ReactNode;
  /** Sits after the title, such as a manual link */
  titleAdornment?: React.ReactNode;
  cash: number;
  /** Omit the cash suffix in compact headers. */
  compactCash?: boolean;
  onClose: () => void;
  closeLabel?: string;
  closeButtonId?: string;
  titleId?: string;
  /** The page's heading level, when the bar titles a dialog */
  titleComponent?: "h1";
  /** The game bar's id, for the one catalog that stands in for it (tutorials target it) */
  speedControlId?: string;
  disableGutters?: boolean;
}

/**
 * The title bar of a full-screen catalog that covers the game bar: close on the left, then the
 * title and cash, then the speed control the covered bar would otherwise have held. The clock
 * opens paused; a speed picked here is kept when the catalog closes.
 */
export default function CatalogTitleBar(
  props: CatalogTitleBarProps,
): React.JSX.Element {
  const dispatch = useAppDispatch();
  const { formatSummaryMoney } = useMoney();
  const inGame = useAppSelector((state) => state.game.inGame);
  const speed = useAppSelector((state) => state.game.speed);
  const multiplayer = useAppSelector((state) => state.game.multiplayer);
  const clock = multiplayer?.clock;
  const cash = formatSummaryMoney(props.cash);
  return (
    <Toolbar
      className="constructionTitleBar"
      disableGutters={props.disableGutters}
    >
      <IconButton
        id={props.closeButtonId}
        color="primary"
        onClick={props.onClose}
        aria-label={props.closeLabel ?? "close"}
        size="large"
      >
        <AppIcon glyph={XIcon} weight="bold" />
      </IconButton>
      <Typography
        variant="h6"
        component={props.titleComponent ?? "h6"}
        id={props.titleId}
        className="constructionTitle"
      >
        <span className="iconLabel">
          {props.icon}
          {props.title}
        </span>
        {props.titleAdornment}
        <span
          className="weak constructionCash"
          aria-label={`Available cash ${cash}`}
        >
          <CouchPlayerText seatId={multiplayer?.seat}>{cash}</CouchPlayerText>
          {props.compactCash ? "" : " cash"}
        </span>
      </Typography>
      {inGame && (
        <div className="constructionSpeed" id={props.speedControlId}>
          {buildSpeedOptions({
            speed: clock?.selectedSpeed ?? speed,
            onSpeedChange: (next) => dispatch(setSpeed(next)),
            desktop: isDesktopScreen(),
            multiplayer: sharedClockSpeedProps(multiplayer),
          })}
        </div>
      )}
    </Toolbar>
  );
}
