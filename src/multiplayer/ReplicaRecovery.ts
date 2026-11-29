import {
  canonicalWorldBytes,
  ReplicatedWorld,
  worldDigest,
} from "./Replication";
import type { DigestFunction, ReplicaBaseline } from "./Replication";
import type { ReplicaProgress } from "./ReplicaProtocol";
import { worldBlockers } from "./World";

type Progress = ReplicaProgress & { sender: string };
interface Peer {
  connected: boolean;
  live: boolean;
  applied: number;
  progressedAt: number;
  baseline?: { index: number; startedAt: number; retryAt: number };
  verifyingBaselineSince?: number;
  failedAttempts: number[];
  startedAttempts: number[];
  minimumVerify: number;
  compared: number;
  report?: { index: number; hash: string };
  heldAt?: number;
  stopped?: string;
}
interface Options {
  flush: () => void;
  send: (to: string, baseline: ReplicaBaseline) => void;
  changed: () => void;
  error: (error: unknown) => void;
  now?: () => number;
  digest?: DigestFunction;
  waitForDispatch?: boolean;
}

/** Host-only recovery policy. Every clock change still enters the ordinary record stream. */
export class ReplicaRecovery {
  private peers = new Map<string, Peer>();
  private captures = new Map<number, { hash?: string }>();
  private pending = 0;
  private terminal = false;
  private lastVerify = -Infinity;
  private verifiedIndex = 0;
  private verifyPending = false;
  private shell: string[];
  private now: () => number;
  constructor(
    private host: ReplicatedWorld,
    hostSeat: string,
    private options: Options,
  ) {
    this.now = options.now || (() => performance.now());
    this.shell = worldBlockers(host.world);
    for (const seat of host.world.seats)
      if (seat.id !== hostSeat)
        this.peers.set(seat.id, {
          connected: true,
          live: false,
          applied: 0,
          progressedAt: this.now(),
          failedAttempts: [],
          startedAttempts: [],
          minimumVerify: 1,
          compared: 0,
        });
  }
  /** The renderer authenticates membership; disconnected replicas cannot hold the clock. */
  connected(ids: string[]) {
    if (this.terminal) return;
    for (const [id, peer] of this.peers) {
      peer.connected = ids.includes(id);
      if (!peer.connected) {
        peer.live = false;
        peer.baseline = undefined;
        peer.verifyingBaselineSince = undefined;
        peer.report = undefined;
        peer.heldAt = undefined;
      }
    }
    this.blockers();
  }
  setShellBlockers(reasons: string[]) {
    if (this.terminal) return;
    this.shell = [...reasons];
    this.blockers();
  }
  private blockers() {
    const reasons = Array.from(this.peers, ([id, peer]) =>
      peer.connected && !this.host.world.outcomes[id]
        ? peer.stopped ||
          (peer.heldAt !== undefined
            ? `Waiting for ${this.name(id)} to catch up`
            : "")
        : "",
    ).filter(Boolean);
    const merged = [...this.shell, ...reasons];
    if (
      JSON.stringify(merged) === JSON.stringify(worldBlockers(this.host.world))
    )
      return;
    this.host.setBlockers(this.shell, reasons);
    this.options.changed();
  }
  private name(id: string) {
    return this.host.world.seats.find((seat) => seat.id === id)!.name;
  }
  /** A transfer is retried only after its acknowledgement window, or a new connection. */
  baseline(to: string): boolean {
    const peer = this.peers.get(to);
    if (this.terminal || !peer?.connected || peer.stopped) return false;
    const now = this.now();
    if (peer.baseline && now < peer.baseline.retryAt) return false;
    // An unapplied transfer counts only after its retry window elapses.
    if (peer.baseline) peer.failedAttempts.push(peer.baseline.startedAt);
    peer.verifyingBaselineSince = undefined;
    // Two slow online transfers can each take the dispatch wait plus the
    // minute allowed to install. The window has to cover both starts.
    const attemptWindow = this.options.waitForDispatch ? 360_000 : 60_000;
    const justFailed = peer.baseline?.startedAt;
    peer.failedAttempts = peer.failedAttempts.filter(
      (time) => time === justFailed || now - time < attemptWindow,
    );
    peer.startedAttempts = peer.startedAttempts.filter(
      (time) => now - time < attemptWindow,
    );
    if (peer.startedAttempts.length >= 8) {
      peer.baseline = undefined;
      peer.stopped = `${this.name(to)} could not stay in sync. Save and resume the match.`;
      if (!this.host.world.outcomes[to]) this.host.pause(peer.stopped);
      this.blockers();
      this.options.changed();
      return false;
    }
    peer.live = false;
    peer.report = undefined;
    peer.heldAt = undefined;
    if (peer.failedAttempts.length >= 2) {
      peer.baseline = undefined;
      peer.stopped = `${this.name(to)} could not stay in sync. Save and resume the match.`;
      if (!this.host.world.outcomes[to]) this.host.pause(peer.stopped);
      this.blockers();
      this.options.changed();
      return false;
    }
    if (!this.host.world.outcomes[to])
      this.host.pause(`Synchronizing ${this.name(to)}`);
    this.blockers();
    // The preceding stream, baseline and its verify must enter the transport in this order.
    this.options.flush();
    const baseline = this.host.baseline();
    peer.startedAttempts.push(now);
    peer.baseline = {
      index: baseline.index,
      startedAt: now,
      retryAt: now + (this.options.waitForDispatch ? 80_000 : 10_000),
    };
    peer.minimumVerify = baseline.index + 1;
    this.capture();
    this.options.send(to, baseline);
    this.options.changed();
    return true;
  }
  dispatched(to: string, index: number, delivered: boolean) {
    const baseline = this.peers.get(to)?.baseline;
    if (!this.options.waitForDispatch || !baseline || baseline.index !== index)
      return;
    baseline.retryAt = this.now() + (delivered ? 60_000 : 2_000);
  }
  progress(report: Progress) {
    if (this.terminal) return;
    const peer = this.peers.get(report.sender);
    if (
      !peer?.connected ||
      peer.stopped ||
      report.matchId !== this.host.world.matchId ||
      report.epoch !== this.host.world.epoch ||
      !Number.isSafeInteger(report.applied) ||
      report.applied < peer.applied ||
      report.applied > this.host.index
    )
      return;
    if (peer.baseline && report.applied < peer.baseline.index) return;
    if (report.applied > peer.applied || peer.baseline)
      peer.progressedAt = this.now();
    peer.applied = report.applied;
    if (peer.baseline) {
      // ReplicaRuntime reports the install before applying and hashing its verify record.
      peer.verifyingBaselineSince = peer.baseline.startedAt;
      peer.baseline = undefined;
    }
    peer.live = true;
    const verified = report.verified;
    if (
      verified &&
      Number.isSafeInteger(verified.index) &&
      verified.index <= report.applied &&
      verified.index >= peer.minimumVerify &&
      verified.index > peer.compared &&
      (!peer.report || verified.index >= peer.report.index) &&
      /^[a-f0-9]{64}$/.test(verified.hash) &&
      this.captures.has(verified.index)
    ) {
      peer.report = verified;
      this.compare(report.sender, peer);
    }
    this.lag();
  }
  private compare(id: string, peer: Peer) {
    const report = peer.report;
    if (!report || !peer.connected || !peer.live || this.terminal) return;
    const hash = this.captures.get(report.index)?.hash;
    if (!hash) return;
    peer.compared = report.index;
    peer.report = undefined;
    const startedAt = peer.verifyingBaselineSince;
    peer.verifyingBaselineSince = undefined;
    if (hash === report.hash) return;
    if (startedAt !== undefined) peer.failedAttempts.push(startedAt);
    this.baseline(id);
  }
  /** Called synchronously at the verify boundary, before any further world mutation. */
  private capture() {
    this.lastVerify = this.now();
    if (this.terminal) return;
    if (this.pending >= 2) {
      this.verifyPending = true;
      return;
    }
    this.verifyPending = false;
    this.verifiedIndex = this.host.index;
    const index = this.host.index;
    const bytes = canonicalWorldBytes(this.host.world);
    this.captures.set(index, {});
    // Insertion order is record order, even when digest promises complete out of order.
    if (this.captures.size > 16)
      this.captures.delete(this.captures.keys().next().value!);
    this.pending++;
    void this.finishCapture(index, bytes);
  }
  private async finishCapture(index: number, bytes: Uint8Array<ArrayBuffer>) {
    let hash: string | undefined;
    try {
      hash = await worldDigest(bytes, this.options.digest);
    } catch (error) {
      if (!this.terminal) this.options.error(error);
    } finally {
      this.pending--;
    }
    if (this.terminal) return;
    try {
      const capture = this.captures.get(index);
      if (capture && hash !== undefined) {
        capture.hash = hash;
        for (const [id, peer] of this.peers) this.compare(id, peer);
      }
      this.retryVerification();
    } catch (error) {
      // A mismatch or deferred verify can synchronously publish records from this digest task.
      this.options.error(error);
    }
  }
  private retryVerification() {
    if (this.terminal || !this.verifyPending || this.pending >= 2) return;
    this.host.verify();
    this.capture();
    this.options.changed();
  }
  private lag() {
    const now = this.now();
    for (const [id, peer] of this.peers) {
      if (
        !peer.connected ||
        !peer.live ||
        peer.stopped ||
        this.host.world.outcomes[id]
      ) {
        peer.heldAt = undefined;
        continue;
      }
      const lag =
        peer.applied >= this.host.index
          ? 0
          : now - (this.host.appendedAt(peer.applied + 1) ?? -Infinity);
      if (peer.heldAt === undefined && lag > 2000) peer.heldAt = now;
      else if (peer.heldAt !== undefined && lag < 500) peer.heldAt = undefined;
      if (
        peer.heldAt !== undefined &&
        now - Math.max(peer.heldAt, peer.progressedAt) >= 10000
      )
        this.baseline(id);
    }
    this.blockers();
  }
  /** A paused, fully applied world produces neither periodic verifies nor recovery traffic. */
  pulse() {
    if (this.terminal) return;
    const now = this.now();
    for (const [id, peer] of this.peers)
      if (peer.baseline && now >= peer.baseline.retryAt) this.baseline(id);
    this.lag();
    if (this.host.index > this.verifiedIndex && now - this.lastVerify >= 1000) {
      this.host.verify();
      this.capture();
      this.options.changed();
    }
  }
  stop() {
    this.terminal = true;
    this.captures.clear();
    for (const peer of this.peers.values()) peer.report = undefined;
  }
}
