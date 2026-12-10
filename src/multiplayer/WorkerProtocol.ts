import { getCities } from "../data/Cities";
import { getScenarioLocation } from "../helpers/Locations";
import type { LocationType } from "../Types";
import {
  REGIONAL_MULTIPLAYER_VERSION,
  regionalMultiplayerLocations,
  validRegionalMultiplayerLocations,
} from "../data/MultiplayerRegions";
import { CURRENT_REGIONAL_MAP_VERSION } from "../data/RegionalGeography";
import { CUSTOM_SCENARIO_ID } from "../data/Scenarios";
import type { ReplicaBaseline, ReplicaRecord } from "./Replication";
import type { AuthorityWindow } from "./SessionTransport";
import type { HostReplicationRequest } from "./ReplicaProtocol";
import type {
  CommandEnvelope,
  MatchSpec,
  RoomView,
  Seat,
  World,
} from "./Types";

/**
 * New custom launches use territorial rules. Authored scenarios and mods keep their own maps,
 * which also lets a resumed authored campaign restart. Checkpoint restores supply their saved spec.
 */
export function newMatchSpec(
  spec: MatchSpec,
  seatCount: number,
  cities: readonly LocationType[] = getCities(),
): MatchSpec {
  if (
    spec.scenarioId !== CUSTOM_SCENARIO_ID ||
    !spec.customScenario ||
    spec.customScenario.mod
  )
    return spec;
  if (
    spec.regionalLocations === undefined &&
    (spec.territorialVersion === 1 ||
      spec.territorialVersion === 2 ||
      spec.territorialVersion === CURRENT_REGIONAL_MAP_VERSION)
  )
    return spec;
  const location = getScenarioLocation(spec.customScenario);
  if (
    spec.territorialVersion === REGIONAL_MULTIPLAYER_VERSION &&
    location &&
    spec.regionalLocations?.length === seatCount &&
    validRegionalMultiplayerLocations(spec.regionalLocations, location)
  )
    return spec;
  const regionalLocations = regionalMultiplayerLocations(
    location,
    seatCount,
    cities,
  );
  if (!regionalLocations)
    throw new Error(
      `Choose a location near enough cities for ${seatCount} players.`,
    );
  return {
    ...spec,
    territorialVersion: REGIONAL_MULTIPLAYER_VERSION,
    regionalLocations,
  };
}

/** Couch play projects every seat locally; online play projects only the host's company. */
type WorkerMode =
  | { local: true; hostSeat?: never }
  | { local?: false; hostSeat: string; online?: boolean };
export type WorkerRequest =
  | HostReplicationRequest
  | { kind: "replica-peers"; connected: string[] }
  | { kind: "heartbeat"; authority?: AuthorityWindow }
  | { kind: "replication-open"; connected: string[] }
  /** The shell consumed the previous view bundle; allow the newest projection to follow. */
  | { kind: "views-applied" }
  | { kind: "local-clock-ready" }
  | (WorkerMode & {
      kind: "create";
      spec: MatchSpec;
      seats: Seat[];
      matchId: string;
      epoch: string;
    })
  /** seats hands each saved company, in saved order, to the player resuming it. */
  | (WorkerMode & {
      kind: "restore";
      world: unknown;
      epoch: string;
      seats?: Seat[];
    })
  | {
      kind: "command";
      sender: string;
      envelope: CommandEnvelope;
      allowReady?: boolean;
    }
  | { kind: "disconnect"; sender: string }
  | { kind: "baseline"; to: string }
  | {
      kind: "baseline-dispatched";
      to: string;
      index: number;
      delivered: boolean;
    }
  /** Shell-only lifecycle state; never exposed through a seat port. */
  | {
      kind: "blockers";
      reasons: string[];
      requireReady?: boolean;
      readyReason?: string;
    }
  | {
      kind: "checkpoint";
      requestId?: string;
      pause?: boolean;
      suspended?: boolean;
    };
export type WorkerResponse =
  | {
      kind: "records";
      matchId: string;
      epoch: string;
      from: number;
      records: ReplicaRecord[];
    }
  | { kind: "baseline"; to: string; baseline: ReplicaBaseline }
  | {
      kind: "rejected";
      to: string;
      matchId: string;
      epoch: string;
      sequence: number;
      error: string;
    }
  | { kind: "local-clock-interrupted" }
  | { kind: "summary"; summary: import("../couch/Protocol").CouchSummary }
  | { kind: "views"; views: Record<string, RoomView>; stopped?: string }
  | { kind: "keepalive"; matchId: string; epoch: string; revision: number }
  | { kind: "checkpoint"; world: World; requestId?: string }
  | { kind: "error"; message: string; stopped?: Pick<RoomView, "receipt"> };
