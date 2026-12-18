import { Button, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { DesktopInputFrame } from "../Desktop";
import type { Seat } from "../multiplayer/Types";
import ControllerGlyph from "../desktop/ControllerGlyph";
import UtilityLogoIcon from "../components/base/UtilityLogoIcon";
import {
  assignUtilityColors,
  UTILITY_COLORS,
  type UtilityColor,
  UTILITY_LOGOS,
  type UtilityLogoId,
} from "../data/UtilityLogos";
import { playerColor } from "../components/base/PlayerColor";
import { CouchPlayerText } from "./PlayerColor";

export const JOIN_HOLD_MS = 1000;
export const ROSTER_ADVANCE_MS = 960;
export const LOGO_COLUMNS = 3;

export function logoCursor(seats: Seat[], seat: Seat, preferred: number) {
  const available = ({ id }: (typeof UTILITY_LOGOS)[number]) =>
    !seats.some((other) => other.id !== seat.id && other.utilityLogo === id);
  return available(UTILITY_LOGOS[preferred])
    ? preferred
    : UTILITY_LOGOS.findIndex(available);
}

export function JoinRoster({
  seats,
  joined,
  joining,
  devices,
  cursors,
  advancing,
  complete,
  onPick,
  onColor,
}: {
  seats: Seat[];
  joined: Record<string, string>;
  joining: Readonly<Record<string, string>>;
  devices: (DesktopInputFrame & { id: string })[];
  cursors: Readonly<Record<string, number>>;
  advancing: boolean;
  complete: boolean;
  onColor: (seatId: string, color: UtilityColor) => void;
  onPick: (seatId: string, logo?: UtilityLogoId) => void;
}) {
  const colors = assignUtilityColors(seats);
  const mode = useTheme().palette.mode;
  const unassigned = devices.filter(
    (device) =>
      device.connected &&
      !Object.values(joined).includes(device.id) &&
      !Object.values(joining).includes(device.id),
  );
  let unassignedIndex = 0;
  return (
    <>
      <div
        className="couchRoster couchJoinRoster"
        role="group"
        aria-label="Co-op players"
        data-complete={complete || undefined}
      >
        {seats.map((seat, index) => {
          const color = playerColor(mode, index, seat.id, colors[seat.id]);
          const cursor = logoCursor(seats, seat, cursors[seat.id] ?? index);
          const binding = joined[seat.id];
          const pending = joining[seat.id];
          const device =
            binding || pending
              ? devices.find(({ id }) => id === (pending ?? binding))
              : unassigned[unassignedIndex++];
          const connected = binding && device?.connected;
          return (
            <section
              className="couchJoinSeat"
              key={seat.id}
              aria-label={`Player ${index + 1}`}
            >
              <Typography component="h3" variant="body1">
                <CouchPlayerText seatId={seat.id}>{seat.name}</CouchPlayerText>
              </Typography>
              {complete && seat.utilityLogo ? (
                <UtilityLogoIcon
                  logo={seat.utilityLogo}
                  color={color}
                  alt={
                    UTILITY_LOGOS.find(({ id }) => id === seat.utilityLogo)
                      ?.name
                  }
                />
              ) : pending ? (
                <div
                  role="progressbar"
                  aria-label="Joining"
                  className="couchJoinProgress"
                  style={{ animationDuration: `${JOIN_HOLD_MS}ms` }}
                >
                  <svg viewBox="0 0 40 40" aria-hidden="true">
                    <circle cx="20" cy="20" r="17" />
                    <circle
                      cx="20"
                      cy="20"
                      r="17"
                      pathLength="100"
                      className="couchJoinProgressFill"
                    />
                  </svg>
                </div>
              ) : connected ? (
                <>
                  <Typography variant="body2" className="couchLogoPrompt">
                    {seat.utilityLogo ? "Logo selected" : "Choose a logo"}
                  </Typography>
                  <div className="couchBranding">
                    <div
                      className="couchLogoGrid"
                      role="group"
                      aria-label={`P${index + 1} logo`}
                    >
                      {UTILITY_LOGOS.map(({ id, name }, logoIndex) => {
                        const selected = seat.utilityLogo === id;
                        const owner = seats.find(
                          (other) =>
                            other.id !== seat.id && other.utilityLogo === id,
                        );
                        return (
                          <Button
                            key={id}
                            variant={selected ? "contained" : "outlined"}
                            aria-label={name}
                            aria-pressed={selected}
                            disabled={!!owner}
                            data-couch-cursor={
                              !seat.utilityLogo && cursor === logoIndex
                                ? "true"
                                : undefined
                            }
                            onClick={() =>
                              onPick(seat.id, selected ? undefined : id)
                            }
                          >
                            <UtilityLogoIcon
                              logo={id}
                              color={
                                owner
                                  ? playerColor(
                                      mode,
                                      0,
                                      owner.id,
                                      colors[owner.id],
                                    )
                                  : color
                              }
                            />
                          </Button>
                        );
                      })}
                    </div>
                    <div
                      className="couchLogoGrid couchColorGrid"
                      role="group"
                      aria-label={`P${index + 1} color`}
                    >
                      {UTILITY_COLORS.map((choice) => (
                        <Button
                          key={choice}
                          variant="outlined"
                          aria-label={choice}
                          aria-pressed={colors[seat.id] === choice}
                          disabled={seats.some(
                            (other) =>
                              other.id !== seat.id &&
                              other.utilityColor === choice,
                          )}
                          onClick={() => onColor(seat.id, choice)}
                        >
                          <span
                            className="utilityColorSwatch"
                            style={{
                              backgroundColor: playerColor(
                                mode,
                                0,
                                undefined,
                                choice,
                              ),
                            }}
                          />
                        </Button>
                      ))}
                    </div>
                  </div>
                  <Typography variant="body2">
                    <ControllerGlyph
                      glyph={device.glyphs.previousPane ?? { label: "LB" }}
                    />{" "}
                    Color{" "}
                    <ControllerGlyph
                      glyph={device.glyphs.nextPane ?? { label: "RB" }}
                    />
                  </Typography>
                </>
              ) : (
                <Typography className="couchJoinHint">
                  Hold{" "}
                  <ControllerGlyph
                    glyph={device?.glyphs.confirm ?? { label: "Confirm" }}
                  />{" "}
                  to join
                </Typography>
              )}
            </section>
          );
        })}
      </div>
      {advancing && (
        <div
          role="progressbar"
          aria-label="Opening co-op setup"
          className="couchRosterAdvance"
          style={{ animationDuration: `${ROSTER_ADVANCE_MS}ms` }}
        >
          <div className="couchRosterAdvanceFill" aria-hidden="true" />
        </div>
      )}
    </>
  );
}
