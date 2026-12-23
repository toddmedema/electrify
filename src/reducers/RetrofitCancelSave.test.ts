import cloneDeep from "lodash.clonedeep";
import { TICK_MINUTES } from "../Constants";
import { parseSave, serializeSave } from "../SaveGame";
import { coalRepowerQuote } from "../helpers/CoalRepower";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { gasConversionQuote } from "../helpers/GasConversion";
import { currentTick } from "../helpers/GameSelectors";
import { retrofitCost } from "../helpers/Hazards";
import { createGame } from "../testing/Simulator";
import {
  ActiveWorldEventType,
  FacilityOperatingType,
  FacilityUpgradeType,
  GameType,
} from "../Types";
import reducer, {
  cancelRetrofit,
  resume,
  retrofitFacility,
  tickState,
} from "./Game";

// Trackers are only chosen at build, so every other upgrade can be started and canceled.
type Retrofit = Exclude<FacilityUpgradeType, "solarTrackers">;

function eligible(
  scenarioId: number,
  qualifies: (facility: FacilityOperatingType, game: GameType) => unknown,
): [GameType, number] {
  const game = createGame({ scenarioId, seed: 4242, difficulty: "Intern" });
  const facility = game.facilities.find((f) => qualifies(f, game));
  return [game, facility!.id];
}

const winterizable = () =>
  eligible(107, (f, game) => retrofitCost(f, game, "coldWeatherPackage"));

const CANCELLABLE: Record<Retrofit, () => [GameType, number]> = {
  coldWeatherPackage: winterizable,
  combinedCycle: () => eligible(104, gasConversionQuote),
  coalToGasCC: () =>
    eligible(100, (f, game) => coalRepowerQuote(f, game, "coalToGasCC")),
  coalToGasPeaker: () =>
    eligible(100, (f, game) => coalRepowerQuote(f, game, "coalToGasPeaker")),
};

const work = (game: GameType, id: number) =>
  game.facilities.find((f) => f.id === id)!.upgradeInProgress;
const exported = (game: GameType) =>
  JSON.parse(JSON.stringify(serializeSave(game)));

function later(game: GameType, ticks = 1): GameType {
  const next = cloneDeep(game);
  for (let i = 0; i < ticks; i++) tickState(next);
  return next;
}

it.each(Object.keys(CANCELLABLE) as Retrofit[])(
  "reopens a save after %s is canceled",
  (upgrade) => {
    const [game, facilityId] = CANCELLABLE[upgrade]();
    const start = retrofitFacility({ facilityId, upgrade });

    // Twice within one tick, so the receipts for both rounds share their keys.
    let played = game;
    for (let round = 0; round < 2; round++) {
      played = reducer(played, start);
      expect(work(played, facilityId)).toBeDefined();
      played = reducer(played, cancelRetrofit(facilityId));
      expect(work(played, facilityId)).toBeUndefined();
    }
    expect(parseSave(exported(played))).not.toBeNull();
    // Started again in the tick it was canceled in: the refunds belong to the earlier rounds.
    expect(parseSave(exported(reducer(played, start)))).not.toBeNull();

    // And again with the cancel on a later tick than the purchase.
    const canceled = reducer(
      later(reducer(played, start)),
      cancelRetrofit(facilityId),
    );
    const saved = parseSave(exported(canceled));
    expect(saved).not.toBeNull();
    const resumed = later(reducer(undefined, resume(saved!.game)));
    const uninterrupted = later(canceled);
    expect(currentTick(resumed)!.cash).toBeCloseTo(
      currentTick(uninterrupted)!.cash,
    );
    // Compared as saved, since JSON turns an idle unit's infinite cost into null.
    expect(exported(resumed).game.facilities).toEqual(
      exported(uninterrupted).game.facilities,
    );
  },
);

describe("edited retrofit receipts", () => {
  const [game, facilityId] = winterizable();
  const started = later(
    reducer(
      game,
      retrofitFacility({ facilityId, upgrade: "coldWeatherPackage" }),
    ),
  );
  const canceled = reducer(started, cancelRetrofit(facilityId));

  type Save = ReturnType<typeof exported>;
  const receipts = (save: Save): ActiveWorldEventType[] =>
    save.game.worldEvents.occurrences.filter(
      (e: ActiveWorldEventType) => e.attributes.retrofit === true,
    );
  const refundOf = () => cloneDeep(receipts(exported(canceled))[1]);
  const without = (save: Save, receipt: ActiveWorldEventType) => {
    const { occurrences } = save.game.worldEvents;
    occurrences.splice(occurrences.indexOf(receipt), 1);
  };
  /** Rewrite a receipt as the refund the reducer would record at this minute. */
  const refundAt = (
    receipt: ActiveWorldEventType,
    minute: number,
    id = facilityId,
  ) => {
    const key = `retrofit-refund:${id}:coldWeatherPackage:${minute}`;
    Object.assign(receipt, {
      key,
      definitionId: key,
      startsMinute: minute,
      endsMinute: minute,
    });
    receipt.attributes.facilityId = id;
    receipt.attributes.cost = -Math.abs(Number(receipt.attributes.cost));
    return receipt;
  };

  it.each<[string, () => GameType, (save: Save) => void]>([
    [
      "a charge flipped into income",
      () => started,
      (save) => {
        const [charge] = receipts(save);
        charge.attributes.cost = -Number(charge.attributes.cost);
      },
    ],
    [
      "a charge rewritten as a refund",
      () => started,
      (save) => {
        refundAt(receipts(save)[0], save.game.date.minute);
      },
    ],
    [
      "a refund with no charge",
      () => canceled,
      (save) => without(save, receipts(save)[0]),
    ],
    [
      "a refund paid twice",
      () => canceled,
      (save) => {
        save.game.worldEvents.occurrences.push(refundOf());
      },
    ],
    [
      "a refund larger than its charge",
      () => canceled,
      (save) => {
        const refund = receipts(save)[1];
        refund.attributes.cost = Number(refund.attributes.cost) - 1;
      },
    ],
    [
      "a refund while the work carries on",
      () => started,
      (save) => {
        save.game.worldEvents.occurrences.push(refundOf());
      },
    ],
    [
      "a refund after the work finished",
      () => later(started, MINUTES_PER_MONTH / TICK_MINUTES),
      (save) => {
        save.game.worldEvents.occurrences.push(
          refundAt(refundOf(), save.game.date.minute),
        );
      },
    ],
    [
      "a refund booked in a later tick",
      () => canceled,
      (save) => {
        refundAt(receipts(save)[1], save.game.date.minute + TICK_MINUTES);
      },
    ],
    [
      "a refund for another plant",
      () => canceled,
      (save) => {
        refundAt(receipts(save)[1], save.game.date.minute, facilityId + 1);
      },
    ],
    [
      "a refund carrying a grant",
      () => canceled,
      (save) => {
        Object.assign(receipts(save)[1].attributes, {
          scenarioChoice: true,
          upfrontGrant: 1e9,
        });
      },
    ],
    [
      "a refund listed as an active event",
      () => canceled,
      (save) => {
        save.game.worldEvents.active.push(refundOf());
      },
    ],
  ])("rejects %s", (_, state, edit) => {
    const save = exported(state());
    edit(save);
    expect(parseSave(save)).toBeNull();
  });

  it("keeps a past refund whose charge has left the bounded event log", () => {
    const save = exported(later(canceled));
    expect(parseSave(save)).not.toBeNull();
    without(save, receipts(save)[0]);
    expect(parseSave(save)).not.toBeNull();
  });
});
