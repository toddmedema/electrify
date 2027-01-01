import ManualLink from "../base/ManualLink";
import { MANUAL_SECTION } from "../base/ManualEntries";
import DecisionDialog from "../base/DecisionDialog";

import * as React from "react";
import {
  Button,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import {
  PEER_TRADE_MIN_PRICE_PER_MWH,
  SEASONAL_PENALTY_MULTIPLIER,
} from "../../data/Multiplayer";
import { HOURS_PER_YEAR_REAL } from "../../Constants";
import { tradeSeasons, tradeSeasonLabel } from "../../helpers/TradeSeasons";
import { currentTick } from "../../helpers/GameSelectors";
import type { OutlookResults } from "../base/OutlookForecast";
import { useOutlookWorker } from "../base/useOutlookWorker";
import { signature } from "../base/DeferredProjection";
import {
  formatForecastMoney,
  formatNumber,
  formatForecastWatts,
  formatForecastNumber,
  formatMoneyFull,
} from "../../helpers/Format";
import { multiplayerRuntime } from "../../multiplayer/Registry";
import type { Season, SeasonRequest } from "../../multiplayer/Seasonal";
import type { GameType } from "../../Types";

type Peer = NonNullable<NonNullable<GameType["multiplayer"]>["peers"]>[number];
const send = (payload: SeasonRequest) =>
  multiplayerRuntime()?.command({
    kind: "action",
    name: "seasonalAgreement",
    payload,
  });

export default function SeasonalAgreement({
  game,
  peer,
}: {
  game: GameType;
  peer: Peer;
}) {
  const formId = React.useId();

  const [editing, setEditing] = React.useState(false);
  const [buy, setBuy] = React.useState(true);
  const max = Math.floor(peer.corridor.capacityW / 1e6);
  const [power, setPower] = React.useState(String(Math.min(max, 30)));
  const [price, setPrice] = React.useState("");
  const month = game.date.monthsElapsed;
  const [selectedEnd, setSelectedEnd] = React.useState<number>();
  const season = peer.trading?.season;
  const expired = season && season.end < month;
  const incoming = season?.proposer !== peer.trading?.side;
  const reviewing = season && !season.accepted && incoming && !expired;
  const needsForecast = (editing || reviewing) && currentTick(game);
  const outlook = useOutlookWorker(
    "seasonalTrade",
    needsForecast
      ? `${signature(game)}|${peer.id}|${peer.locationId}|${peer.corridor.capacityW}|${peer.connected}`
      : undefined,
    game,
    "current",
  );
  const pending = !!needsForecast && outlook === undefined;
  if (!peer.trading || !max) return null;
  const { side, edgeId } = peer.trading;
  const windows = tradeSeasons(game);
  const selected =
    windows.find((w) => w.end === selectedEnd) ??
    windows.find((w) => w.start > month) ??
    windows[0];
  const expiredSelection =
    editing && selectedEnd !== undefined && selected?.end !== selectedEnd;
  if (!selected) return null;
  const { start, end } = selected;
  const mw = Number(power),
    usd = Number(price);
  const spot = game.multiplayer?.pricePerMWh ?? PEER_TRADE_MIN_PRICE_PER_MWH;
  const valid =
    !expiredSelection &&
    Number.isInteger(mw) &&
    mw > 0 &&
    mw <= max &&
    Number.isInteger(usd) &&
    usd > 0 &&
    usd <= 10000;
  const canSend = valid && !pending;
  const available = peer.connected && !game.multiplayer?.clock?.ready;
  const selling = season?.seller === side;
  const scheduled = season && month < season.start;
  const startsNow =
    season && !season.accepted && !expired && season.start <= month;
  const agreed =
    season &&
    tradeSeasonLabel(game, startsNow ? month : season.start, season.end);
  return (
    <>
      {season && (!expired || !editing) && (
        <div className="seasonPanel">
          <Typography variant="overline">
            {expired
              ? season.accepted
                ? "Season complete"
                : "Offer expired"
              : season.accepted
                ? scheduled
                  ? "Scheduled"
                  : "In delivery"
                : incoming
                  ? "Incoming offer"
                  : "Awaiting reply"}
          </Typography>
          <Typography variant="subtitle1">
            {selling ? "You sell" : "You buy"} up to {season.mw} MW at{" "}
            {formatMoneyFull(season.usd, undefined, 0)}/MWh
          </Typography>
          <Typography variant="body2">
            {startsNow ? "Starts now" : agreed?.name} · {agreed?.dates}
            {incoming &&
              !season.accepted &&
              !expired &&
              ` · Spot ${formatForecastMoney(spot)}`}
          </Typography>
          {season.accepted && !scheduled ? (
            <Delivery season={season} selling={selling} />
          ) : (
            !expired && (
              <>
                {reviewing && (
                  <TradeContext
                    forecast={outlook?.[season.end]}
                    pending={pending}
                    peer={peer}
                    mw={season.mw}
                  />
                )}
                <TradeTerms mw={season.mw} usd={season.usd} selling={selling} />
                {!season.accepted && (
                  <Stack direction="row" spacing={1}>
                    {incoming && (
                      <Button
                        variant="contained"
                        disabled={!available || pending}
                        onClick={() =>
                          send({ action: "accept", edgeId, id: season.id })
                        }
                      >
                        Accept
                      </Button>
                    )}
                    <Button
                      disabled={!!game.multiplayer?.clock?.ready}
                      onClick={() =>
                        send({
                          action: incoming ? "decline" : "withdraw",
                          edgeId,
                          id: season.id,
                        })
                      }
                    >
                      {incoming ? "Decline" : "Withdraw offer"}
                    </Button>
                  </Stack>
                )}
              </>
            )
          )}
        </div>
      )}
      {available &&
        (!season || expired) &&
        (editing ? (
          <DecisionDialog
            title={`Trade with ${peer.name}`}
            open
            fullWidth
            maxWidth="xs"
            className="seasonDialog"
            onClose={() => setEditing(false)}
            actions={
              <>
                <Button onClick={() => setEditing(false)}>Cancel</Button>
                <Button
                  variant="contained"
                  type="submit"
                  form={formId}
                  disabled={!canSend}
                >
                  Send offer
                </Button>
              </>
            }
          >
            <form
              id={formId}
              className="seasonForm"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSend) return;
                send({
                  edgeId,
                  action: "offer",
                  seller: buy ? (side === "a" ? "b" : "a") : side,
                  mw,
                  usd,
                  start,
                  end,
                });
                setEditing(false);
              }}
            >
              <ToggleButtonGroup
                fullWidth
                exclusive
                size="small"
                aria-label="Your side"
                value={buy ? "buy" : "sell"}
                onChange={(_, value) => {
                  if (value) setBuy(value === "buy");
                }}
              >
                <ToggleButton value="buy">Buy</ToggleButton>
                <ToggleButton value="sell">Sell</ToggleButton>
              </ToggleButtonGroup>
              <TextField
                select
                fullWidth
                size="small"
                label="Season"
                value={expiredSelection ? "" : end}
                onChange={(e) => setSelectedEnd(Number(e.target.value))}
                helperText={
                  expiredSelection
                    ? "That season ended. Choose another season."
                    : tradeSeasonLabel(game, start, end).dates
                }
                slotProps={{ select: { native: true } }}
              >
                {expiredSelection && (
                  <option value="" disabled>
                    Choose a season
                  </option>
                )}
                {windows.map((w) => (
                  <option key={w.end} value={w.end}>
                    {tradeSeasonLabel(game, w.start, w.end).name}
                    {w.start === month ? " · now" : ""}
                  </option>
                ))}
              </TextField>
              {!expiredSelection && (
                <TradeContext
                  forecast={outlook?.[end]}
                  pending={pending}
                  peer={peer}
                  mw={mw}
                />
              )}
              <div className="seasonFields">
                <TextField
                  label="Power (MW)"
                  size="small"
                  type="number"
                  required
                  helperText={`${max} MW rated limit`}
                  value={power}
                  onChange={(e) => setPower(e.target.value)}
                  slotProps={{ htmlInput: { min: 1, max } }}
                />
                <TextField
                  label="USD/MWh"
                  size="small"
                  type="number"
                  required
                  helperText={
                    valid && usd !== spot
                      ? `Spot ${formatForecastMoney(spot)} · ${usd < spot ? "−" : "+"}${formatForecastMoney(Math.abs(spot - usd))}`
                      : `Spot ${formatForecastMoney(spot)}`
                  }
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  slotProps={{ htmlInput: { min: 1, max: 10000 } }}
                />
              </div>
              {!expiredSelection &&
                (valid ? (
                  <TradeTerms mw={mw} usd={usd} selling={!buy} />
                ) : (
                  <Typography variant="body2">
                    Choose 1–{max} MW and $1–10,000/MWh.
                  </Typography>
                ))}
            </form>
          </DecisionDialog>
        ) : (
          <Button
            variant="outlined"
            onClick={() => {
              // Offers use whole dollars. Round up so the opening bid never undercuts spot.
              setPrice(String(Math.ceil(spot)));
              setSelectedEnd(end);
              setEditing(true);
            }}
          >
            Propose seasonal trade
          </Button>
        ))}
    </>
  );
}

function TradeTerms({
  mw,
  usd,
  selling,
}: {
  mw: number;
  usd: number;
  selling: boolean;
}) {
  const monthly = formatForecastMoney(mw * usd * (HOURS_PER_YEAR_REAL / 12));
  return (
    <div className="seasonTerms">
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {selling ? "Earn" : "Pay"} up to {monthly}/mo at full delivery
      </Typography>
      <Typography variant="body2">
        Penalty · {selling ? "You pay" : "You receive"}{" "}
        <strong>
          {formatMoneyFull(usd * SEASONAL_PENALTY_MULTIPLIER, undefined, 0)} per
          missing MWh
        </strong>{" "}
        ({SEASONAL_PENALTY_MULTIPLIER}×) for unmet demand up to {mw} MW.
      </Typography>
      <ManualLink
        entry={MANUAL_SECTION.TRADING_ORDER}
        text="More about trading"
      />
    </div>
  );
}

function Delivery({ season, selling }: { season: Season; selling: boolean }) {
  const { promisedMWh, deliveredMWh, usd } = season;
  const penalty =
    (promisedMWh - deliveredMWh) * usd * SEASONAL_PENALTY_MULTIPLIER;
  return (
    <div className="seasonTerms" role="status">
      <Typography variant="body2">
        {promisedMWh
          ? `Delivered ${formatForecastNumber(deliveredMWh)} of ${formatForecastNumber(promisedMWh)} MWh needed`
          : "No power needed"}
      </Typography>
      {promisedMWh > 0 && (
        <>
          <Typography variant="body2">
            {selling ? "Power sold" : "Power bought"} ·{" "}
            {formatForecastMoney(usd * deliveredMWh)}
          </Typography>
          <Typography variant="body2">
            {selling ? "Penalty paid" : "Penalty received"} ·{" "}
            {formatForecastMoney(penalty)}
          </Typography>
        </>
      )}
    </div>
  );
}

function TradeContext({
  forecast,
  pending,
  peer,
  mw,
}: {
  forecast?: NonNullable<OutlookResults["seasonalTrade"]>[number];
  pending: boolean;
  peer: Peer;
  mw: number;
}) {
  if (!pending && !forecast)
    return <Typography variant="body2">Line forecast unavailable</Typography>;
  const margin = forecast?.marginW;
  const low = forecast?.lineLowW[peer.id];
  // Keep MW comparable to the input even when a large line would abbreviate to GW.
  const lowMW =
    low === undefined
      ? undefined
      : formatNumber(low / 1e6, {
          notation: "standard",
          useGrouping: false,
          maximumSignificantDigits: 2,
        });
  const warn =
    low !== undefined && mw * 1e6 > low && mw * 1e6 <= peer.corridor.capacityW;
  // Clarify only when rounding would contradict the offer's warning state.
  const qualifier =
    warn && Number(lowMW) >= mw
      ? "<"
      : low !== undefined && mw * 1e6 <= low && Number(lowMW) < mw
        ? ">"
        : "";
  return (
    <section className="tradeContext" aria-label="Your forecast">
      <div className="tradeForecastLabel">Your forecast before trades</div>
      <dl>
        <div>
          <dt>
            {margin !== undefined && margin < 0
              ? "Peak shortage"
              : "Lowest reserve"}
          </dt>
          <dd
            className={
              margin !== undefined && margin < 0 ? "tradeShortage" : undefined
            }
          >
            {margin === undefined
              ? "Forecasting…"
              : formatForecastWatts(Math.abs(margin))}
          </dd>
        </div>
        <div>
          <dt>Avg. operating cost</dt>
          <dd>
            {!forecast
              ? "Estimating…"
              : forecast.mwh > 0
                ? `${formatForecastMoney(forecast.cost / forecast.mwh)}/MWh`
                : "No generation"}
          </dd>
        </div>
      </dl>
      {forecast && (
        <Typography
          variant="body2"
          color="textSecondary"
          className={warn ? "lineWarning" : undefined}
          role={warn ? "alert" : undefined}
          aria-label={warn ? "Offer exceeds forecast line capacity" : undefined}
        >
          {low === undefined
            ? "Line forecast unavailable"
            : `Lowest line capacity · ${qualifier}${lowMW} MW`}
        </Typography>
      )}
    </section>
  );
}
