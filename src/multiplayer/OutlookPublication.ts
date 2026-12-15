import cloneDeep from "lodash.clonedeep";
import { forecastWorkerSnapshot } from "../components/base/ForecastWorkerSnapshot";
import { projectionSignature } from "../helpers/Projection";
import { companyScore } from "./Scoring";
import {
  forecastCompany,
  type CompanyForecast,
  type CoopOutlook,
} from "./Outlook";
import type { RoomView, World } from "./Types";

type Forecasts = Record<string, CompanyForecast>;
type Inputs = { match: string; key: string };
const INLINE_FORECAST_MONTHS = 3;

// Keep webpack's worker constructor outside the simulation startup graph.
export async function loadOutlookWorker() {
  return (await import("./OutlookWorkerClient")).createCoopOutlookWorker;
}

export class OutlookPublication {
  private readers = new Set<string>();
  private worker?: Worker;
  private workerUnavailable = false;
  private pending?: Inputs;
  private latest?: Inputs & { forecasts: Forecasts };

  constructor(
    private loadWorker: typeof loadOutlookWorker,
    private refresh: () => void,
  ) {}

  watch(seat: string, open: boolean) {
    if (open) this.readers.add(seat);
    else this.readers.delete(seat);
    if (!this.readers.size) this.stop();
  }

  reset() {
    this.readers.clear();
    this.stop();
  }

  private stop() {
    this.worker?.terminate();
    this.worker = undefined;
    this.pending = undefined;
    this.latest = undefined;
  }

  private async dispatch(
    world: World,
    input: Inputs,
    active: { id: string; index: number }[],
  ) {
    this.pending = input;
    const snapshots = () =>
      active.map(({ id, index }) => ({
        id,
        game: forecastWorkerSnapshot(world.grids[index]),
      }));
    const finish = (forecasts: Forecasts) => {
      if (this.pending !== input) return;
      this.pending = undefined;
      this.latest = { ...input, forecasts };
      this.refresh();
    };
    // The world may advance while loading the worker or before falling back.
    let games: ReturnType<typeof snapshots>;
    try {
      games = cloneDeep(snapshots());
    } catch (_error) {
      queueMicrotask(() => finish({}));
      return;
    }
    const failed = () => {
      if (this.pending !== input) return;
      this.worker?.terminate();
      this.worker = undefined;
      this.workerUnavailable = true;
      // The simulation worker already has each city's data. Limit its own work to 72 hourly
      // buckets per company and yield to the shared clock between companies.
      const forecasts: Forecasts = {};
      const next = (index: number) => {
        if (this.pending !== input) return;
        const snapshot = games[index];
        if (!snapshot) return finish(forecasts);
        try {
          forecasts[snapshot.id] = forecastCompany(
            snapshot.game,
            INLINE_FORECAST_MONTHS,
          );
        } catch (_error) {
          forecasts[snapshot.id] = { status: "unknown", reasons: [] };
        }
        setTimeout(() => next(index + 1), 0);
      };
      setTimeout(() => next(0), 0);
    };
    if (this.workerUnavailable) return failed();
    try {
      if (!this.worker) {
        const createWorker = await this.loadWorker();
        if (this.pending !== input) return;
        this.worker = createWorker();
      }
      this.worker.onmessage = ({ data }: MessageEvent<Forecasts>) =>
        finish(data);
      this.worker.onerror = (event) => {
        // A presentation worker failure must not bubble to the shared match worker.
        event.preventDefault();
        failed();
      };
      this.worker.onmessageerror = failed;
      this.worker.postMessage(games);
    } catch (_error) {
      // Keep the recorded score visible even when a forecast worker is unavailable.
      queueMicrotask(failed);
    }
  }

  apply(world: World, views: Record<string, RoomView>) {
    const subscribed = Object.entries(views).filter(
      ([id, view]) => this.readers.has(id) && view.game?.multiplayer,
    );
    if (!subscribed.length) return;
    const active = world.seats.flatMap(({ id }, index) =>
      world.outcomes[id] ? [] : [{ id, index }],
    );
    const match = JSON.stringify([world.matchId, world.epoch]);
    const key = JSON.stringify(
      active.map(({ id, index }) => [
        id,
        projectionSignature(world.grids[index]),
      ]),
    );
    const latest = this.latest?.match === match ? this.latest : undefined;
    const updating = active.length > 0 && latest?.key !== key;
    if (updating && !this.pending)
      void this.dispatch(world, { match, key }, active);
    const outlook: CoopOutlook = {
      updating,
      canTrade: world.edges.some(
        ({ a, b, disabled, ratingW }) =>
          !disabled && ratingW > 0 && !world.outcomes[a] && !world.outcomes[b],
      ),
      // Every view carries the same branded roster in authoritative seat order.
      companies: subscribed[0][1].grids.map(({ seat }, index) => {
        const ending = world.outcomes[seat.id];
        return {
          ...seat,
          score: companyScore(world.grids[index]),
          ...(ending ? { ending } : { forecast: latest?.forecasts[seat.id] }),
        };
      }),
    };
    for (const [, view] of subscribed)
      view.game!.multiplayer!.outlook = outlook;
  }
}
