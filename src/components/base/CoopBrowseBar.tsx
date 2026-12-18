import { CouchPlayerText } from "../../couch/PlayerColor";
import * as React from "react";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "./RemovalCollapse";
import { Button, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Tooltip } from "./ThemedTooltip";
import AppIcon from "./AppIcon";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { HourglassSimpleIcon } from "@phosphor-icons/react/dist/csr/HourglassSimple";
import { StarIcon } from "@phosphor-icons/react/dist/csr/Star";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowsClockwise";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { PlayCircleIcon } from "@phosphor-icons/react/dist/csr/PlayCircle";
import { QuestionMarkIcon } from "@phosphor-icons/react/dist/csr/QuestionMark";
import { coopControls } from "../../multiplayer/Registry";
import type { CoopSelectionType } from "../../Types";
import CoopInviteCode from "./CoopInviteCode";
import UtilityLogoIcon from "./UtilityLogoIcon";
import UtilityLogoPicker from "./UtilityLogoPicker";
import { playerColor } from "./PlayerColor";
import { readLogoPreference } from "../../multiplayer/SetupPreferences";
import {
  assignUtilityColors,
  type UtilityColor,
  claimedUtilityLogo,
  type UtilityLogoId,
} from "../../data/UtilityLogos";
import { firstYearReadyAllowed } from "./FirstYearOutlook";
import { formatRequiredShare } from "../../helpers/ObjectiveRules";

/**
 * What this player's first-year forecast stands against the difficulty's requirement: the bar's
 * words and the Ready gate both read it.
 */
export type FirstYearStatus =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; served: number; required: number };

/** State labels stay visible alongside the roster icons. */
function PlayerState({
  player,
}: {
  player: CoopSelectionType["players"][number];
}): React.JSX.Element {
  const state = player.host
    ? "Host"
    : !player.connected
      ? "Connecting"
      : player.ready
        ? "Ready"
        : "Reviewing";
  const glyph = {
    Host: StarIcon,
    Connecting: ArrowsClockwiseIcon,
    Ready: CheckCircleIcon,
    Reviewing: HourglassSimpleIcon,
  }[state];
  const colorClass =
    state === "Ready"
      ? " coopBrowseReady"
      : state === "Connecting"
        ? " coopBrowseConnecting"
        : "";
  return (
    <>
      <Tooltip title={state}>
        <AppIcon
          glyph={glyph}
          weight={state === "Ready" ? "fill" : "regular"}
          className={"coopBrowseState" + colorClass}
          role="img"
          aria-hidden={false}
          aria-label={state}
        />
      </Tooltip>
      <span className="coopBrowseStateLabel" aria-hidden="true">
        {state}
      </span>
    </>
  );
}

/** The company a player picked for the match, or the picker's "?" for Random. */
function PlayerLogo({
  logo,
  color,
}: {
  logo?: UtilityLogoId;
  color: string;
}): React.JSX.Element {
  return logo ? (
    <UtilityLogoIcon
      logo={logo}
      color={color}
      className="coopBrowsePlayerLogo"
    />
  ) : (
    <AppIcon
      glyph={QuestionMarkIcon}
      weight="bold"
      className="coopBrowsePlayerLogo"
      style={{ color }}
      aria-hidden
    />
  );
}

/** The host removes a guest by hovering their chip, then clicking it. */
function RosterPlayer({
  player,
  logo,
  color,
  canKick,
  onKick,
}: {
  player: CoopSelectionType["players"][number];
  logo?: UtilityLogoId;
  color: string;
  canKick: boolean;
  onKick: (id: string, trigger: HTMLButtonElement) => void;
}): React.JSX.Element {
  const [armed, setArmed] = React.useState(false);
  // Set only by a hover or a previous tap. Focus and the tap's own mouseenter
  // must not count, or the first press removes the guest immediately.
  const prompted = React.useRef(false);
  const confirmGesture = React.useRef(false);
  const touchGesture = React.useRef(false);
  const reveal = () => {
    prompted.current = true;
    setArmed(true);
  };
  const hide = () => {
    prompted.current = false;
    setArmed(false);
  };
  const hideUnlessFocused = (target: EventTarget) => {
    if (target === document.activeElement) return;
    hide();
  };
  const identity = (
    <CouchPlayerText className="coopBrowseName" seatId={player.id}>
      {player.name}
    </CouchPlayerText>
  );
  if (!canKick)
    return (
      <div className="coopBrowsePlayer">
        {identity}
        <PlayerLogo logo={logo} color={color} />
        <PlayerState player={player} />
      </div>
    );
  return (
    <div className="coopBrowsePlayer">
      <button
        type="button"
        className="coopBrowseKickTarget"
        aria-label={`Kick ${player.name}`}
        onPointerDown={(event) => {
          touchGesture.current = event.pointerType !== "mouse";
          confirmGesture.current = prompted.current;
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") reveal();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse") return;
          hideUnlessFocused(event.currentTarget);
        }}
        onMouseEnter={() => {
          // A tap's compatibility mouseenter follows pointerdown. Ignore it.
          if (touchGesture.current) return;
          reveal();
        }}
        onMouseLeave={(event) => {
          if (touchGesture.current) return;
          hideUnlessFocused(event.currentTarget);
        }}
        onFocus={() => setArmed(true)}
        onBlur={hide}
        onClick={(event) => {
          const wasTouch = touchGesture.current;
          touchGesture.current = false;
          // Keyboard activation follows focus, which already showed Kick?.
          // A mouse click confirms a hover. A second tap confirms the first.
          if (
            event.detail === 0 ||
            confirmGesture.current ||
            (prompted.current && !wasTouch)
          ) {
            onKick(player.id, event.currentTarget);
            return;
          }
          reveal();
        }}
      >
        {identity}
        <PlayerLogo logo={logo} color={color} />
        {armed ? (
          <span className="coopBrowseKick">Kick?</span>
        ) : (
          <PlayerState player={player} />
        )}
      </button>
    </div>
  );
}

/**
 * Who is choosing a co-op game together and who is ready. Hosts drive the selection screens and
 * invite friends from here; guests follow them read-only. Friends may join or leave until the
 * host starts.
 */
export default function CoopBrowseBar({
  coop,
  firstYear,
}: {
  coop?: CoopSelectionType;
  /** This player's first-year forecast, for the bar's setup line and the Ready gate. */
  firstYear?: FirstYearStatus;
}): React.JSX.Element | null {
  const kicked = React.useRef<string>();
  // A resized setup can remount this bar between the pick and its reply.
  const triedPreference = React.useRef(!!coop?.utilityLogoPending);
  const mode = useTheme().palette.mode;
  const pickUtilityLogo =
    coop && !coop.local ? coopControls()?.pickUtilityLogo : undefined;
  const selfId = coop?.selfId;
  const selfLogo =
    selfId && coop?.utilityLogos
      ? claimedUtilityLogo(coop.utilityLogos, selfId)
      : undefined;
  const logoLocked = !!(
    coop?.starting ||
    coop?.ready ||
    coop?.utilityLogoPending
  );
  React.useEffect(() => {
    if (!selfId || !pickUtilityLogo || logoLocked || triedPreference.current)
      return;
    triedPreference.current = true;
    const preferred = readLogoPreference();
    if (
      preferred &&
      !selfLogo &&
      !Object.values(coop?.utilityLogos ?? {}).includes(preferred)
    )
      pickUtilityLogo(preferred);
  }, [coop?.utilityLogos, logoLocked, pickUtilityLogo, selfId, selfLogo]);

  if (!coop || coop.local) return null;
  const firstYearMet = firstYearReadyAllowed(firstYear);
  const served =
    firstYear?.status === "ready" ? formatRequiredShare(firstYear.served) : "";
  const required =
    firstYear?.status === "ready"
      ? formatRequiredShare(firstYear.required)
      : "";
  const choices = coop.utilityLogos ?? {};
  const taken = new Map<UtilityLogoId, { name: string; color: string }>();
  const colors = assignUtilityColors(coop.players, coop.utilityColors);
  const takenColors = new Map<UtilityColor, { name: string; color: string }>();
  const colorFor = (id: string, index: number) =>
    playerColor(mode, index, id, colors[id]);
  coop.players.forEach((player, index) => {
    const picked = coop.utilityColors?.[player.id];
    if (picked && player.id !== selfId)
      takenColors.set(picked, {
        name: player.name,
        color: colorFor(player.id, index),
      });
    const logo = claimedUtilityLogo(choices, player.id);
    if (logo && player.id !== selfId)
      taken.set(logo, { name: player.name, color: colorFor(player.id, index) });
  });
  const guests = coop.players.filter((player) => !player.host);
  const ready = guests.filter((player) => player.ready).length;
  const host = coop.role === "host";
  const alone = !guests.length;
  return (
    <>
      <section className="coopBrowseBar" aria-label="Playing together">
        <div className="coopBarColumn">
          <div className="coopBrowseStatus" role="status" aria-live="polite">
            {coop.starting && (
              <Typography component="p" variant="subtitle2">
                Starting the game for everyone…
              </Typography>
            )}
            {!host && !coop.starting && coop.viewing && (
              <span className="srOnly">{coop.viewing}</span>
            )}
            {host && !coop.starting && !alone && (
              <span className="srOnly">
                {ready} of {guests.length} ready
              </span>
            )}
          </div>
          {/* Outside the status row above, which readers of the bar's exact status text rely on. */}
          {!coop.starting &&
            firstYear &&
            firstYear.status !== "unavailable" && (
              <Typography
                component="p"
                variant="subtitle2"
                aria-live="polite"
                className={
                  "coopBrowseFirstYear " +
                  (firstYear.status === "ready"
                    ? firstYearMet
                      ? "coopBrowseFirstYearMet"
                      : "coopBrowseFirstYearShort"
                    : "")
                }
              >
                {firstYear.status === "ready"
                  ? `Year 1: ${!firstYearMet && served === required ? "<" : ""}${served} of demand · ${required} needed`
                  : "Checking Year 1 demand…"}
              </Typography>
            )}
          <TransitionGroup
            component="ul"
            className="coopBrowseRoster"
            aria-label="Players"
            childFactory={(
              child: React.ReactElement<
                React.ComponentProps<typeof RemovalCollapse>
              >,
            ) =>
              React.cloneElement(child, {
                animate: child.props.id === kicked.current,
              })
            }
          >
            {coop.players.map((player, index) => (
              <RemovalCollapse
                orientation="horizontal"
                component="li"
                key={player.id}
                id={player.id}
              >
                <RosterPlayer
                  player={player}
                  logo={claimedUtilityLogo(choices, player.id)}
                  color={colorFor(player.id, index)}
                  canKick={
                    host &&
                    !coop.starting &&
                    !player.host &&
                    !!coopControls()?.kick
                  }
                  onKick={(id, trigger) => {
                    kicked.current = id;
                    const actions = trigger
                      .closest(".coopBarColumn")
                      ?.querySelectorAll<HTMLButtonElement>(
                        ".coopBrowseKickTarget, .coopBrowseActions button",
                      );
                    Array.from(actions ?? [])
                      .find(
                        (button) =>
                          button !== trigger && !button.closest("[inert]"),
                      )
                      ?.focus();
                    coopControls()?.kick?.(id);
                  }}
                />
              </RemovalCollapse>
            ))}
          </TransitionGroup>
          {selfId && pickUtilityLogo && (
            <UtilityLogoPicker
              logo={selfLogo}
              utilityColor={coop.utilityColors?.[selfId]}
              takenColors={takenColors}
              onColor={(color) => pickUtilityLogo(selfLogo ?? null, color)}
              color={colorFor(
                selfId,
                coop.players.findIndex(({ id }) => id === selfId),
              )}
              onChange={(logo) => {
                triedPreference.current = true;
                pickUtilityLogo(logo);
              }}
              taken={taken}
              disabled={logoLocked}
            />
          )}
          {coop.utilityLogoPending && (
            <span className="srOnly" role="status">
              Confirming choice…
            </span>
          )}
          {coop.utilityLogoError && (
            <Typography variant="body2" color="error" role="status">
              {coop.utilityLogoError}
            </Typography>
          )}
          {!coop.starting && host && coop.inviteCode && (
            <div className="coopBrowseActions">
              <CoopInviteCode
                code={coop.inviteCode}
                prominent={alone}
                onCopy={() => coopControls()?.copyCode()}
                onCopyLink={
                  coop.hasInviteLink ? coopControls()?.copyLink : undefined
                }
              />
            </div>
          )}
        </div>
      </section>
    </>
  );
}

/**
 * The host's way back into a multiplayer save, offered at the right of a selection screen's
 * header once this computer's saves are known. Phones collapse it to its glyph so the screen
 * title keeps room.
 */
export function CoopSavesButton({
  coop,
}: {
  coop?: CoopSelectionType;
}): React.JSX.Element | null {
  const narrow = useMediaQuery("(max-width: 599px)");
  if (!coop || coop.role !== "host" || !coop.hasSaves || coop.starting)
    return null;
  const label = "Load multiplayer save";
  return (
    <Tooltip title={narrow ? label : ""} placement="bottom">
      <Button
        className="coopSavesTrailing"
        data-compact={narrow || undefined}
        aria-label={label}
        startIcon={<AppIcon glyph={FolderOpenIcon} />}
        onClick={() => coopControls()?.openSaves()}
      >
        {narrow ? null : label}
      </Button>
    </Tooltip>
  );
}

/** Saves and the start slot, pinned to the right of a setup screen's header. */
export function SetupHeaderActions({
  coop,
}: {
  coop?: CoopSelectionType;
}): React.JSX.Element {
  return (
    <div className="screenHeaderEnd">
      <CoopSavesButton coop={coop} />
      <div id="screen-header-start" />
    </div>
  );
}

/**
 * A co-op lobby's one action on a selection screen: the host starts the game for everyone,
 * and each guest marks Ready for exactly what the host is showing.
 */
export function CoopStartButton({
  coop,
  onStart,
  className,
  disabled,
  firstYear,
  size = "large",
}: {
  coop: CoopSelectionType;
  onStart: () => void;
  className?: string;
  size?: "medium" | "large";
  /** The selection can't be played as it stands, such as an unbuildable custom fleet. */
  disabled?: boolean;
  firstYear?: FirstYearStatus;
}): React.JSX.Element {
  if (coop.role === "host") {
    // Online guests mark Ready. Local couch has no ready step, so connection is enough.
    const needsReady = !!coop.inviteCode || !!coop.modSummary;
    const waiting =
      coop.players.length < 2 ||
      coop.players.some(
        (p) => !p.connected || (needsReady && !p.host && !p.ready),
      );
    return (
      <Button
        className={className}
        data-dialog-primary
        size={size}
        variant="contained"
        color="primary"
        disabled={coop.starting || disabled || waiting}
        onClick={onStart}
        startIcon={<AppIcon glyph={PlayCircleIcon} />}
      >
        {coop.starting
          ? "Starting…"
          : coop.players.length < 2
            ? "Invite a friend to start"
            : waiting
              ? "Waiting for players"
              : "Start"}
      </Button>
    );
  }
  return (
    <Button
      className={className}
      data-dialog-primary
      size={size}
      variant={coop.ready ? "outlined" : "contained"}
      color="primary"
      disabled={
        coop.starting ||
        disabled ||
        (!coop.ready && !firstYearReadyAllowed(firstYear)) ||
        coop.receivingScenario ||
        coop.utilityLogoPending
      }
      aria-pressed={coop.ready}
      onClick={() => coopControls()?.ready(!coop.ready)}
      startIcon={
        coop.ready ? <AppIcon glyph={CheckIcon} weight="bold" /> : undefined
      }
    >
      {coop.receivingScenario
        ? "Receiving scenario…"
        : coop.ready
          ? "Ready"
          : "I'm ready"}
    </Button>
  );
}
