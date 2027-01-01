import SeasonalAgreement from "./SeasonalAgreement";
import * as React from "react";
import { Typography } from "@mui/material";
import type { GameType } from "../../Types";
import { CouchPlayerText } from "../../couch/PlayerColor";
import UtilityLogoIcon from "../base/UtilityLogoIcon";
import { gamePlayerColor } from "../base/PlayerColor";
import { claimedUtilityLogo } from "../../data/UtilityLogos";
import { formatForecastWatts, formatForecastMoney } from "../../helpers/Format";

import {
  TradingControls,
  type TransmissionPanelProps,
} from "./TransmissionPanel";

type Peer = NonNullable<NonNullable<GameType["multiplayer"]>["peers"]>[number];
export default function TerritorialAgreements({
  game,
  selectedPeer,
  onBuyingRule,
  onSellingRule,
}: Pick<TransmissionPanelProps, "game" | "onBuyingRule" | "onSellingRule"> & {
  selectedPeer?: string;
}) {
  const peers = game.multiplayer?.peers ?? [];
  const first =
    peers.find(({ id }) => id === selectedPeer) ??
    peers.find(
      ({ trading }) =>
        trading?.season &&
        !trading.season.accepted &&
        trading.season.end >= game.date.monthsElapsed &&
        trading.side !== trading.season.proposer,
    ) ??
    peers.find((p) => p.connected);
  const listedPeers = first
    ? [first, ...peers.filter((peer) => peer !== first)]
    : peers;
  const price = game.multiplayer?.pricePerMWh;
  return (
    <div className="territoryAgreements multiplayerAgreements">
      {listedPeers.map((peer) => (
        <PeerAgreement key={peer.id} game={game} peer={peer} />
      ))}
      {game.multiplayer?.peers?.some(({ connected }) => connected) && (
        <section aria-label="Co-op agreement rules">
          {price !== undefined && (
            <Typography variant="body2">
              Spot price {formatForecastMoney(price)}/MWh USD
            </Typography>
          )}
          <Typography variant="body2" color="textSecondary">
            These settings only affect spot trades.
          </Typography>
          <TradingControls
            game={game}
            onBuyingRule={onBuyingRule}
            onSellingRule={onSellingRule}
          />
        </section>
      )}
    </div>
  );
}

function PeerAgreement({ game, peer }: { game: GameType; peer: Peer }) {
  const title = React.useId();
  const corridor = peer.corridor;
  const logo = claimedUtilityLogo(
    game.multiplayer?.utilityLogos ?? {},
    peer.id,
  );
  const line = game.transmission?.lines.find(
    (line) => line.corridorId === corridor.id,
  );
  const ceased = peer.retired || !!game.multiplayer?.ending;
  const status = ceased
    ? "retired"
    : peer.connected
      ? "connected"
      : peer.border
        ? "construction"
        : "no-border";
  const rating = peer.ratingW ?? 0;
  const flow = line?.currentFlowW ?? 0;
  function statusLabel() {
    if (peer.retired) return "Company retired";
    if (game.multiplayer?.ending) return "Your company retired";
    if (peer.border)
      return "Power can flow once both tile connections are complete.";
    return "Connect a tile next to this company’s grid to trade.";
  }

  return (
    <section
      className="multiplayerPeerAgreement"
      aria-labelledby={title}
      data-peer-id={peer.id}
      data-connection-status={status}
    >
      <Typography
        component="h3"
        variant="subtitle1"
        id={title}
        className="tradeUtilityName"
      >
        {logo && (
          <UtilityLogoIcon
            logo={logo}
            color={gamePlayerColor(game.multiplayer, peer.id)}
          />
        )}
        <CouchPlayerText seatId={peer.id}>{peer.name}</CouchPlayerText>
      </Typography>
      {(!peer.connected || ceased) && (
        <Typography variant="body2" color="textSecondary" role="status">
          {statusLabel()}
        </Typography>
      )}
      {!ceased && peer.connected && (
        <Typography variant="body2">
          {flow > 0 ? (
            `Importing ${formatForecastWatts(flow)}`
          ) : flow < 0 ? (
            `Exporting ${formatForecastWatts(-flow)}`
          ) : (
            <span>Connected</span>
          )}
          {" · "}
          Current limit {formatForecastWatts(rating)}
        </Typography>
      )}
      {!ceased && <SeasonalAgreement game={game} peer={peer} />}
    </section>
  );
}
