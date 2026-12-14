import * as React from "react";
import { Button, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { GameType } from "../../Types";
import { CouchPlayerText } from "../../couch/PlayerColor";
import UtilityLogoIcon from "../base/UtilityLogoIcon";
import { gamePlayerColor } from "../base/PlayerColor";
import { claimedUtilityLogo } from "../../data/UtilityLogos";
import { getCostTableIndex } from "../../data/Economy";
import { formatBuildMonths, formatWatts } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import { multiplayerRuntime } from "../../multiplayer/Registry";
import type { ConnectionDecision } from "../../multiplayer/Types";
import { useMoney } from "../base/CurrencyContext";
import PurchaseReviewDialog from "../base/PurchaseReviewDialog";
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
  const [review, setReview] = React.useState<ConnectionDecision>();
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string>();
  const title = React.useId();
  const corridor = peer.corridor;
  const logo = claimedUtilityLogo(
    game.multiplayer?.utilityLogos ?? {},
    peer.id,
  );
  const line = game.transmission?.lines.find(
    (line) => line.corridorId === corridor.id,
  );
  const cash = currentTick(game)?.cash ?? 0;
  const ceased = peer.retired || !!game.multiplayer?.ending;
  const connecting = !!line && !peer.connected;
  const request = peer.connectionRequestedBy;
  const requestedHere = peer.connectionRequestedBySelf;
  const building = !!game.multiplayer?.buildingStartingGrid;
  const canReview = !ceased && !line && !!peer.border;
  const { connectionProposalRevision: proposalRevision } = peer;
  const activeReview = canReview && !requestedHere ? review : undefined;
  const reviewLabel =
    activeReview?.intent === "accept"
      ? "Accept connection"
      : "Propose connection";
  const status = ceased
    ? "retired"
    : line
      ? connecting
        ? "construction"
        : "connected"
      : request
        ? "proposed"
        : peer.border
          ? "border"
          : "no-border";
  const rating = peer.ratingW ?? 0;
  const flow = line?.currentFlowW ?? 0;
  const costIndex = getCostTableIndex(game.date, game.startingYear, game.seed);

  function openReview() {
    if (!peer.border) return;
    setReview(
      proposalRevision === undefined
        ? { intent: "propose", border: peer.border }
        : { intent: "accept", proposalRevision },
    );
  }

  async function submit(
    financed: boolean,
    decision: ConnectionDecision,
  ): Promise<string | undefined> {
    const runtime = multiplayerRuntime();
    if (!runtime) return "The shared game is unavailable.";
    try {
      await runtime.submit({
        kind: "action",
        name: "buildTransmissionLine",
        payload: { corridorId: corridor.id, financed, ...decision },
      });
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "The request was not accepted.";
    }
  }
  async function withdraw() {
    if (busy || proposalRevision === undefined) return;
    setBusy(true);
    setNotice(await submit(false, { intent: "withdraw", proposalRevision }));
    setBusy(false);
  }
  function statusLabel() {
    if (peer.retired) return "Company retired";
    if (game.multiplayer?.ending) return "Your company retired";
    if (connecting)
      return `Construction underway · ${formatBuildMonths(line.yearsToBuildLeft)} left`;
    if (request)
      return requestedHere
        ? `${peer.name} must approve`
        : `${peer.name} proposed a connection`;
    if (peer.connected) return "Connected";
    if (peer.border) return "Shared border";
    return "Expand to a shared border to connect.";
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
        <Typography variant="body2">
          {flow > 0
            ? `Importing ${formatWatts(flow)}`
            : flow < 0
              ? `Exporting ${formatWatts(-flow)}`
              : "No power flowing"}
          {" · "}
          {formatWatts(rating)} available
        </Typography>
      )}
      {canReview && requestedHere && (
        <Button disabled={busy} onClick={withdraw}>
          Withdraw proposal
        </Button>
      )}
      {canReview && !requestedHere && (
        <Button
          variant="outlined"
          data-dialog-primary
          aria-label={
            request
              ? `Review connection from ${peer.name}`
              : `Review connection with ${peer.name}`
          }
          onClick={openReview}
        >
          {request ? "Review proposed connection" : "Review connection"}
        </Button>
      )}
      {notice && (
        <Typography role="alert" variant="body2" color="error">
          {notice}
        </Typography>
      )}
      {activeReview && (
        <PurchaseReviewDialog
          open
          title={`${reviewLabel} to ${peer.name}?`}
          cash={cash}
          buildCost={corridor.buildCost}
          interestRate={game.interestRate}
          upkeepPerMonth={(corridor.annualOperatingCost * costIndex) / 12}
          onlineInMonths={
            building ? undefined : Math.round(corridor.yearsToBuild * 12)
          }
          cashButtonLabel={
            activeReview.intent === "accept" ? "Pay cash" : reviewLabel
          }
          extraFacts={[
            {
              concept: "supply",
              label: "Design capacity",
              value: formatWatts(corridor.capacityW),
            },
            ...(building
              ? [
                  {
                    concept: "time" as const,
                    label: "Construction",
                    value: "Instant",
                  },
                ]
              : []),
          ]}
          preface={
            <Typography variant="body2" sx={{ px: 2, pb: 1 }}>
              Each company pays for its half when both companies approve.
            </Typography>
          }
          onClose={() => setReview(undefined)}
          onPurchase={async (financed) => {
            const error = await submit(financed, activeReview);
            if (error) return error;
            setReview(undefined);
          }}
        />
      )}
    </section>
  );
}
