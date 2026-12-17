import { Valley } from "./Valley";
import { useTheme } from "@mui/material/styles";
import { DISCORD_URL } from "../../CommunityLinks";
import * as React from "react";
import { homeLogoSource } from "../../HomeLogo";
import { Box, Button, Stack, Typography } from "@mui/material";
import { DiscordLogoIcon } from "@phosphor-icons/react/dist/csr/DiscordLogo";
import AppIcon from "../base/AppIcon";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react/dist/csr/EnvelopeSimple";
import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork";
import { BookOpenIcon } from "@phosphor-icons/react/dist/csr/BookOpen";
import { TrophyIcon } from "@phosphor-icons/react/dist/csr/Trophy";
import {
  buildGameShareContent,
  canShare,
  shareText,
} from "../../helpers/ShareTransport";
import MenuIconButton from "../base/MenuIconButton";
import { getDesktop, isDesktopApp } from "../../Desktop";
import { useConnectedController } from "../../desktop/InputPresentation";
import { useMenuKeys } from "../base/useMenuKeys";

const InstallAppButton = React.lazy(() => import("../base/InstallAppButton"));
export interface StateProps {
  audioEnabled?: boolean;
  deferServices?: boolean;
  reduceMotion?: boolean;
  hasSavedGame: boolean;
  hasSavedGames: boolean;
  resumeTutorials?: boolean;
}

export interface DispatchProps {
  onAudioChange: (change: boolean) => void;
  onContinue: () => void;
  onPlayWithFriends?: () => void;
  onLocalCoop?: () => void;
  onTutorials: () => void;
  onSavedGames: () => void;
  /** Saves is on screen: fetch the screen behind it now, so pressing it opens instantly. */
  onSavedGamesVisible?: () => void;
  onSettings: () => void;
  onMods: () => void;
  onAchievements?: () => void;
  onManual: () => void;
  onFeedback: () => void;
  onStart: () => void;
}

export interface Props extends StateProps, DispatchProps {}

// Mouse movement shares selection with keyboard/controller focus. A touch drag is scrolling,
// not hover selection. Boundary events alone can also come from the entrance moving beneath
// a stationary pointer.
const HOME_MENU_BUTTONS = "button,a[href]";
function focusHomeButton(event: React.PointerEvent) {
  if (event.pointerType !== "mouse") return;
  const target = event.target as HTMLElement;
  const button = target.closest<HTMLElement>(HOME_MENU_BUTTONS);
  if (button) {
    delete document.documentElement.dataset.touchInput;
    if (button !== document.activeElement)
      button.focus({ preventScroll: true });
  }
}

const MainMenu = (props: Props): React.JSX.Element => {
  const menuKeys = useMenuKeys();
  const controllerConnected = useConnectedController();
  const mode = useTheme().palette.mode;
  // Native :active can wait until touch release. Track contact without delaying the click
  // or taking over the browser's scrolling and pointer-cancellation behavior.
  const pressedButton = React.useRef<HTMLElement | null>(null);
  const clearTouchPress = () => {
    pressedButton.current?.removeAttribute("data-touch-pressed");
    pressedButton.current = null;
  };
  const onTouchPress = (event: React.PointerEvent) => {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    clearTouchPress();
    const button = (event.target as HTMLElement).closest<HTMLElement>(
      "button,a[href]",
    );
    if (button && !button.matches(":disabled,[aria-disabled=true]")) {
      pressedButton.current = button;
      button.setAttribute("data-touch-pressed", "");
    }
  };
  const onTouchMove = (event: React.PointerEvent) => {
    if (!pressedButton.current) return;
    const { left, right, top, bottom } =
      pressedButton.current.getBoundingClientRect();
    if (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    )
      clearTouchPress();
  };
  const desktopApp = process.env.REACT_APP_DESKTOP === "true" && isDesktopApp();
  const { hasSavedGames, onSavedGamesVisible } = props;
  React.useEffect(() => {
    if (hasSavedGames) onSavedGamesVisible?.();
  }, [hasSavedGames, onSavedGamesVisible]);
  const [shareStatus, setShareStatus] = React.useState("");
  const onShare = async () => {
    const result = await shareText(buildGameShareContent());
    if (result === "clipboard") {
      setShareStatus("Game link copied.");
    } else if (result === "unavailable") {
      setShareStatus("Sharing isn't available in this browser.");
    }
  };

  return (
    <div
      id="menuCard"
      style={{ isolation: "isolate", maxWidth: "none" }}
      className="keyboardMenu"
      {...menuKeys}
      onKeyDown={(event) => {
        // Keep the first-launch couch suggestion reachable in the shared frame.
        if (
          event.key.startsWith("Arrow") &&
          document.querySelector(".couchSettingsPrompt")
        )
          return;
        menuKeys.onKeyDown(event);
      }}
      onPointerDown={onTouchPress}
      onPointerMove={(event) => {
        onTouchMove(event);
        focusHomeButton(event);
      }}
      onPointerUp={clearTouchPress}
      onPointerCancel={clearTouchPress}
      onPointerLeave={clearTouchPress}
    >
      <Valley dark={mode === "dark"} reduceMotion={props.reduceMotion} />
      <div id="logo">
        <div className="homeLogo">
          <img
            className="homeWordmark"
            src={homeLogoSource(mode)}
            alt="Electrify"
            width="300"
            height="70"
          />
          <svg
            className="homeEnergyTrace"
            viewBox="0 0 300 70"
            aria-hidden="true"
            focusable="false"
          >
            <path
              className="homeEnergyPulse"
              d="M57.7873 5.39465C57.7873 5.39465 85.2179 11.978 107.162 11.978C129.107 11.978 150.32 8.22915 150.32 8.22915"
              pathLength="100"
            />
            <g className="homeSmoke">
              <g className="homeSmokePuff">
                <g className="homeSmokeLift">
                  <circle cx="222" cy="8.1" r="4.4" />
                </g>
              </g>
              <g className="homeSmokePuff">
                <g className="homeSmokeLift">
                  <circle cx="222" cy="8.1" r="4.4" />
                </g>
              </g>
            </g>
          </svg>
        </div>
      </div>
      <Typography component="h1" className="srOnly">
        Electrify
      </Typography>
      <Box id="centeredMenu" sx={{ px: 3 }}>
        <Stack
          component="section"
          aria-label="Primary actions"
          className="mainActions"
          spacing={1}
          useFlexGap
        >
          {/* Exactly one button here carries data-main-action: it is the filled default the
              menu focuses and returns to. A second one fills two buttons at once. */}
          {props.hasSavedGame && (
            <Button
              data-main-action
              size="large"
              color="primary"
              onClick={props.onContinue}
            >
              Continue
            </Button>
          )}
          <Button
            data-main-action={props.hasSavedGame ? undefined : true}
            size="large"
            color="primary"
            onClick={props.onStart}
          >
            Play
          </Button>
          {/* One campaign, not a lesson list: always on offer, resuming wherever the player left it. */}
          <Button size="large" color="primary" onClick={props.onTutorials}>
            {props.resumeTutorials ? "Resume tutorial" : "Tutorial"}
          </Button>
          {props.hasSavedGames && (
            <Button
              data-saves-trigger
              size="large"
              color="primary"
              onClick={props.onSavedGames}
            >
              Saves
            </Button>
          )}
          {controllerConnected &&
            getDesktop()?.steamEdition &&
            getDesktop()?.couchRequest &&
            props.onLocalCoop && (
              <Button size="large" color="primary" onClick={props.onLocalCoop}>
                Local Co-op
              </Button>
            )}
          {props.onPlayWithFriends && (
            <Button
              data-multiplayer-entry
              size="large"
              color="primary"
              onClick={props.onPlayWithFriends}
            >
              Play online
            </Button>
          )}
        </Stack>
        <Stack
          component="nav"
          aria-label="Game resources"
          className="resourceActions"
          direction="column"
          spacing={1}
          useFlexGap
          sx={{
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {desktopApp && getDesktop()?.mods && (
            <Button
              data-mods-trigger
              variant="text"
              color="primary"
              onClick={props.onMods}
            >
              Mods
            </Button>
          )}
          <Button
            data-settings-trigger
            variant="text"
            color="primary"
            onClick={props.onSettings}
          >
            Settings
          </Button>
          {desktopApp && (
            <Button
              variant="text"
              color="primary"
              onClick={() => void getDesktop()?.quit()}
            >
              Quit
            </Button>
          )}
        </Stack>
        <Box className="utilityActions">
          <Stack
            component="section"
            aria-label="Discovery actions"
            className="discoveryActions"
            direction="column"
            spacing={1}
            useFlexGap
            sx={{
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {props.audioEnabled === undefined && !desktopApp && (
              <Button
                data-audio-trigger
                color="primary"
                onClick={() => props.onAudioChange(true)}
              >
                Turn on sound
              </Button>
            )}
          </Stack>
        </Box>
        <Typography className="srOnly" role="status" aria-live="polite">
          {shareStatus}
        </Typography>
      </Box>
      <footer className="mainMenuFooter">
        <MenuIconButton
          data-manual-trigger
          label="Manual"
          onClick={props.onManual}
        >
          <AppIcon glyph={BookOpenIcon} />
        </MenuIconButton>
        {!desktopApp && !props.deferServices && (
          <React.Suspense fallback={null}>
            <InstallAppButton iconOnly />
          </React.Suspense>
        )}
        {!desktopApp && (
          <MenuIconButton
            data-achievements-trigger
            label="Achievements"
            onClick={props.onAchievements}
          >
            <AppIcon glyph={TrophyIcon} />
          </MenuIconButton>
        )}
        <MenuIconButton
          href={DISCORD_URL}
          target="_blank"
          rel="noopener noreferrer"
          label="Join the Electrify Discord"
        >
          <AppIcon glyph={DiscordLogoIcon} weight="fill" />
        </MenuIconButton>
        <MenuIconButton onClick={props.onFeedback} label="Send feedback">
          <AppIcon glyph={EnvelopeSimpleIcon} weight="fill" />
        </MenuIconButton>
        {canShare() && (
          <MenuIconButton onClick={onShare} label="Share Electrify">
            {/* Match the visible gaps beside Feedback despite Share's asymmetric shape. */}
            <AppIcon
              glyph={ShareNetworkIcon}
              weight="fill"
              sx={{ transform: "translateX(-0.078em)" }}
            />
          </MenuIconButton>
        )}
      </footer>
      {/* The desktop game bundles no website pages, so it has no explore links to offer. */}
      {!desktopApp && (
        <nav className="homeExplore" aria-label="Explore Electrify">
          {[
            ["/power-grid-simulator.html", "How to play"],
            ["/scenarios.html", "Scenarios"],
            ["/classroom.html", "Classroom"],
            ["/data-centers.html", "Data centers"],
            ["/energy-simulators.html", "Compare simulators"],
            ["/about.html", "About"],
            ["/privacy.html", "Privacy"],
          ].map(([path, label]) => (
            <a key={path} href={path}>
              {label}
            </a>
          ))}
        </nav>
      )}
    </div>
  );
};

export default MainMenu;
