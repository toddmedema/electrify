import { currentTick } from "../../helpers/GameSelectors";
import * as React from "react";
import { Toolbar, Typography } from "@mui/material";
import { useAppSelector } from "../../Store";

/** Content frame for views hosted by the map workspace. */

export interface GameCardProps extends React.ComponentPropsWithoutRef<"div"> {
  children?: React.JSX.Element | React.JSX.Element[] | undefined;
  className?: string | undefined;
  // Optional heading for standalone content. The workspace supplies each tool's header.
  title?: string;
}

export default function GameCard(props: GameCardProps) {
  const ready = useAppSelector(
    ({ game }) => game.inGame && !!currentTick(game),
  );
  if (!ready) {
    return <span />;
  }

  const classes = ["flexContainer", props.className].filter(Boolean).join(" ");

  return (
    <div id={props.id} className={classes + " pane"}>
      {props.title && (
        <Toolbar className="paneHeader">
          <Typography variant="h6">{props.title}</Typography>
        </Toolbar>
      )}
      {props.children}
    </div>
  );
}
