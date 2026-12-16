import * as React from "react";
import { Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { GameType } from "../../Types";
import { CouchPlayerText } from "../../couch/PlayerColor";
import DecisionImpactPreview from "../base/DecisionImpactPreview";
import UtilityLogoIcon from "../base/UtilityLogoIcon";
import { gamePlayerColor } from "../base/PlayerColor";
import { claimedUtilityLogo } from "../../data/UtilityLogos";
import { formatWatts } from "../../helpers/Format";
import { useMoney } from "../base/CurrencyContext";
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
  const { formatPricePerMWh } = useMoney();
  const peers = game.multiplayer?.peers ?? [];
  const first = peers.find(({ id }) => id === selectedPeer);
  const listedPeers = first
    ? [first, ...peers.filter((peer) => peer !== first)]
    : peers;
  const price = game.multiplayer?.pricePerMWh;
  return (
    <div className="territoryAgreements multiplayerAgreements">
      {game.multiplayer?.peers?.some(({ connected }) => connected) && (
        <section aria-label="Co-op trade rules">
          {price !== undefined && (
            <Typography variant="body2">
              Peer market price {formatPricePerMWh(price)}
            </Typography>
          )}
          <Typography variant="body2">
            Other buyers and trade rules affect how much you can import.
          </Typography>
          <TradingControls
            game={game}
            onBuyingRule={onBuyingRule}
            onSellingRule={onSellingRule}
          />
        </section>
      )}
      {listedPeers.map((peer) => (
        <PeerAgreement key={peer.id} game={game} peer={peer} />
      ))}
    </div>
  );
}

function PeerAgreement({ game, peer }: { game: GameType; peer: Peer }) {
  const mode = useTheme().palette.mode;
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
    if (peer.connected) return "Connected";
    if (peer.border)
      return "Trade starts when both tile connections are complete.";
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
            color={gamePlayerColor(mode, game.multiplayer, peer.id)}
          />
        )}
        <CouchPlayerText seatId={peer.id}>{peer.name}</CouchPlayerText>
      </Typography>
      <Typography variant="body2" color="textSecondary" role="status">
        {statusLabel()}
      </Typography>
      {!ceased && peer.connected && (
        <DecisionImpactPreview
          label={peer.name + " power exchange"}
          facts={[
            {
              concept: "supply",
              label: "Current flow",
              value:
                flow > 0
                  ? `Importing ${formatWatts(flow)}`
                  : flow < 0
                    ? `Exporting ${formatWatts(-flow)}`
                    : "No power flowing",
              detail: `Line limit ${formatWatts(rating)}`,
            },
            {
              concept: "supply",
              label: "Reported surplus or exports",
              value:
                game.transmission?.buyingRule === "NONE"
                  ? "Buying is off"
                  : peer.availableSupplyW === undefined
                    ? "Unknown"
                    : formatWatts(peer.availableSupplyW),
              detail:
                game.transmission?.buyingRule === "NONE"
                  ? "Change Buying to import power."
                  : undefined,
            },
          ]}
        />
      )}
    </section>
  );
}
