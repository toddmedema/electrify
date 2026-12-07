import * as React from "react";
import { Button, Stack, Typography, useTheme } from "@mui/material";
import { GameType } from "../../Types";
import "./Loading.scss";

export interface StateProps {
  game: GameType;
}

export interface DispatchProps {
  load: (game: GameType, onError: (message: string) => void) => void;
  onExit: () => void;
}

export interface Props extends StateProps, DispatchProps {}

interface LoadingState {
  error?: string;
}

// An <img> can't read the page's custom properties, so dark mode swaps in a copy of the logo
// painted in dark's desaturated blue rather than recolouring this one
function LoadingLogo(): React.JSX.Element {
  const dark = useTheme().palette.mode === "dark";
  return (
    <img
      src={dark ? "images/logo-dark.svg" : "images/logo.svg"}
      alt="Electrify"
    />
  );
}

function LoadingPlug() {
  return (
    <>
      <div className="missionLoadingArt" aria-hidden="true">
        <span className="missionLoadingPlug" />
        <span className="missionLoadingSpark" />
        <span className="missionLoadingSpark missionLoadingSparkRight" />
      </div>
      <span className="srOnly" role="status">
        Loading
      </span>
    </>
  );
}

/** Also cover direct workspace entries that don't use the mission loader. */
export function WorkspaceLoading() {
  return (
    <div className="flex-fully-centered missionLoading">
      <LoadingPlug />
    </div>
  );
}

export default class Loading extends React.PureComponent<Props, LoadingState> {
  public state: LoadingState = {};
  private mounted = false;

  public componentDidMount() {
    this.mounted = true;
    this.beginLoad();
  }

  public componentWillUnmount() {
    this.mounted = false;
  }

  private beginLoad = () => {
    this.setState({ error: undefined });
    this.props.load(
      this.props.game,
      (error) => this.mounted && this.setState({ error }),
    );
  };

  public render() {
    return (
      <div className="flex-fully-centered missionLoading">
        <div id="logo" className="fadein-slow">
          <LoadingLogo />
        </div>
        {this.state.error ? (
          <Stack
            spacing={2}
            role="alert"
            sx={{ px: 3, textAlign: "center", maxWidth: 420 }}
          >
            <Typography component="h1" variant="h6">
              We couldn't prepare this grid
            </Typography>
            <Typography>{this.state.error}</Typography>
            {!navigator.onLine && (
              <Typography variant="body2">
                You're offline. Reconnect, then retry. Games already cached on
                this device remain available.
              </Typography>
            )}
            <Button variant="contained" onClick={this.beginLoad}>
              Retry
            </Button>
            <Button onClick={this.props.onExit}>Back to missions</Button>
          </Stack>
        ) : (
          <LoadingPlug />
        )}
      </div>
    );
  }
}
