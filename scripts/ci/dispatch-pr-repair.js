const { acceptanceReader, reviewDelivery } = require("./pr-repair-acceptance");
const { execFile } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { appendFileSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { ciEvidenceReader, ciBaselineReader } = require("./pr-repair-evidence");
const { repairAuthorization } = require("./pr-repair-authorization");
const { codeRabbitResolver } = require("./pr-repair-feedback");
const {
  dispatchState,
  githubRequest,
  maxAttemptsPerPr,
  sessionIdPattern,
  threadIdPattern,
  validReviewThread,
} = require("./pr-repair-state");

const {
  delivery,
  githubGitTransport,
  githubPullRequest,
  GitHubPullUnavailableError,
  maxBundleBytes,
  PrePushDeliveryError,
  RepairBaseGoneError,
} = require("./pr-repair-delivery");

const sessionsPath = "/agents/sessions";
const version = "electrify-pr-repair-v1";
const shaPattern = /^[a-f0-9]{40}$/;
const bundlePath = "/workspace/outputs/pr-repair.bundle";
const maxAttemptsPerHead = 2;
const agedAfterSeconds = 2 * 60 * 60;
const blockers = new Set([
  "toolchain",
  "validation-timeout",
  "cleanup",
  "product",
]);
const githubTools = ["pull_request_read", "get_job_logs"];

function hash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

class OpenAIHttpError extends Error {
  constructor(status, route) {
    super(`OpenAI ${status} for ${route.split("?")[0]}`);
    this.status = status;
  }
}

// These responses reject the request before a session can be created. Any other
// outcome is unknown and must be reconciled against a receipt.
const notCreated = (error) =>
  error instanceof OpenAIHttpError &&
  [400, 401, 403, 404].includes(error.status);

// Model text for a log line that also lands in the step summary: one line, no
// markup or links, and short.
function describe(text) {
  const clean =
    typeof text === "string"
      ? text
          .replace(/https?:\/\/\S+/g, " ")
          .replace(/[^\w .,;:'"()#/=+-]+/g, " ")
          .replace(/ {2,}/g, " ")
          .trim()
          .slice(0, 300)
      : "";
  return clean ? ` Reason: ${clean}` : "";
}

function openaiRequest(apiKey, fetchImpl = fetch) {
  return async (route, { body, key, binary = false } = {}) => {
    const response = await fetchImpl(`https://api.openai.com/v1${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "OpenAI-Beta": "agents=v1",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new OpenAIHttpError(response.status, route);
    if (!binary) return response.json();

    // Bound the payload even if the server omits or misreports Content-Length.
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBundleBytes) throw new Error("Repair bundle exceeds 1 MiB");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  };
}

function listParams(metadata) {
  return new URLSearchParams({
    limit: String(maxAttemptsPerPr + 2),
    order: "desc",
    ...Object.fromEntries(
      Object.entries(metadata).map(([key, value]) => [
        `metadata[${key}]`,
        value,
      ]),
    ),
  });
}

function repairRequest(record) {
  const {
    pr,
    head,
    base,
    conflict,
    failed,
    threadIds,
    ownerThreadIds = [],
    reviewThreads = [],
  } = record;
  if (
    !Number.isSafeInteger(pr) ||
    pr < 1 ||
    !shaPattern.test(head) ||
    !shaPattern.test(base) ||
    typeof conflict !== "boolean" ||
    !Array.isArray(failed) ||
    !failed.every((name) => /^[A-Za-z0-9 ._/()#-]{1,60}$/.test(name)) ||
    !Array.isArray(threadIds) ||
    !Array.isArray(ownerThreadIds) ||
    threadIds.length + ownerThreadIds.length > 30 ||
    ![...threadIds, ...ownerThreadIds].every((id) =>
      threadIdPattern.test(id),
    ) ||
    !Array.isArray(reviewThreads) ||
    reviewThreads.length > 30
  )
    throw new Error(`Invalid repair record for PR ${Number(pr) || "unknown"}`);
  const evidence = [
    ...new Map(
      reviewThreads
        .filter(
          (thread) =>
            validReviewThread(thread) && threadIds.includes(thread.id),
        )
        .map(({ id, updatedAt, path, line, body }) => [
          id,
          {
            id,
            updatedAt,
            path: typeof path === "string" ? path.slice(0, 300) : "",
            line: Number.isSafeInteger(line) ? line : null,
            body: typeof body === "string" ? body.slice(0, 3500) : "",
          },
        ]),
    ).values(),
  ];
  return {
    pr,
    head,
    base,
    conflict,
    // The aggregate check just inherits the failures of its worker jobs.
    failed: [...new Set(failed)]
      .sort()
      .filter((name) => name !== "check" || failed.length === 1),
    threadIds: [...new Set(threadIds)].sort(),
    ownerThreadIds: [...new Set(ownerThreadIds)].sort(),
    ...(evidence.length ? { reviewThreads: evidence } : {}),
  };
}

async function readCheckpoint(request, sessionId, turnId, review) {
  const { data } = await request(
    `${sessionsPath}/${sessionId}/turns/${turnId}/items?order=desc&limit=20`,
  );
  const final = data.find(
    (item) =>
      item.type === "message" &&
      item.role === "assistant" &&
      item.phase === "final_answer" &&
      item.status === "completed",
  );
  if (!final) return null;
  try {
    const result = JSON.parse(
      final.content
        .filter((part) => part.type === "output_text")
        .map((part) => part.text)
        .join(""),
    );
    if (review) return result;
    if (
      !["repaired", "validated", "blocked", "skipped"].includes(result?.status)
    )
      return null;
    return {
      turn: turnId,
      status: result.status,
      blocker:
        result.status === "blocked" && blockers.has(result.blocker)
          ? result.blocker
          : null,
      candidateRetained:
        result.status === "blocked" && result.candidateRetained === true,
      retryPlan:
        result.status === "blocked" && typeof result.retryPlan === "string"
          ? result.retryPlan.trim().slice(0, 300)
          : "",
      addressedThreadIds:
        result.status === "validated" &&
        Array.isArray(result.addressedThreadIds) &&
        result.addressedThreadIds.length <= 30
          ? result.addressedThreadIds.filter(
              (id) => typeof id === "string" && threadIdPattern.test(id),
            )
          : [],
      commit: shaPattern.test(result.commit) ? result.commit : null,
      summary:
        typeof result.summary === "string" ? result.summary.slice(0, 300) : "",
    };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

async function readBundle(request, session, checkpoint) {
  const root = `${sessionsPath}/${session.id}/artifacts`;
  const { data } = await request(`${root}?order=desc&limit=20`);
  const artifact = data.find(
    (item) =>
      item.turn_id === checkpoint.turn &&
      [bundlePath, "pr-repair.bundle", "outputs/pr-repair.bundle"].includes(
        item.path,
      ) &&
      item.size_bytes > 0 &&
      item.size_bytes <= maxBundleBytes,
  );
  if (!artifact) return null;
  const content = await request(
    `${root}/${encodeURIComponent(artifact.id)}/content`,
    { binary: true },
  );
  if (content.length !== artifact.size_bytes)
    throw new Error("Repair bundle size changed");
  return content;
}

function restrictedTools(savedTools) {
  return savedTools
    .filter((tool) => tool.type === "mcp" && tool.server_label === "github")
    .map((tool) => {
      const existing = Array.isArray(tool.allowed_tools)
        ? tool.allowed_tools
        : (tool.allowed_tools?.tool_names ?? githubTools);
      return {
        ...tool,
        allowed_tools: githubTools.filter((name) => existing.includes(name)),
      };
    })
    .filter((tool) => tool.allowed_tools.length);
}

async function knownSessions(request, scope, history, listed) {
  const sessions = new Map(listed.map((session) => [session.id, session]));
  // The index is useful for older attempts, but it is not authoritative. Refresh
  // the last receipt directly; fill in every older recorded attempt it omitted.
  for (const [i, id] of history.sessions.entries()) {
    if (i === 0 || !sessions.has(id)) {
      const session = await request(`${sessionsPath}/${id}`);
      if (
        session.id !== id ||
        Object.entries(scope).some(([k, v]) => session.metadata?.[k] !== v)
      )
        throw new Error(`Repair session receipt does not match #${scope.pr}`);
      sessions.set(id, session);
    }
  }
  // API order is newest first. Entries from the state ref are ordered by
  // successful reservations and can be newer than the indexed result.
  return [...new Set([...history.sessions, ...sessions.keys()])].map((id) =>
    sessions.get(id),
  );
}

// An idle session can still be provisioning. Only its single root turn can
// distinguish a pending session from one that ended without a checkpoint.
async function readTerminalTurn(request, id, review = false) {
  const {
    data: [turn],
  } = await request(`${sessionsPath}/${id}/turns?order=asc&limit=1`);
  if (!["completed", "failed", "cancelled"].includes(turn?.status)) return null;
  return {
    turnStatus: turn.status,
    checkpoint:
      turn.status === "completed"
        ? await readCheckpoint(request, id, turn.id, review)
        : null,
  };
}

function describeOutcome(
  session,
  base,
  checkpoint,
  turnStatus,
  runner,
  lastDelivered,
) {
  if (!session) return;
  // A delivery moves the head, so its own session no longer matches it.
  if (checkpoint?.commit && checkpoint.commit === lastDelivered) return;
  if (runner && checkpoint?.status === "validated" && checkpoint.commit)
    return (
      `Validated commit ${checkpoint.commit} remains in ${session.id}` +
      (session.metadata.base !== base ? "; the base advanced." : ".")
    );
  if (runner && checkpoint?.status === "blocked")
    return (
      `Repair blocked${checkpoint.blocker ? ` (${checkpoint.blocker})` : ""} in ${session.id}.` +
      (checkpoint.candidateRetained && checkpoint.commit
        ? ` Unvalidated candidate ${checkpoint.commit} was retained; not delivered.`
        : "") +
      describe(checkpoint.summary)
    );
  if (!checkpoint || checkpoint.status === "repaired")
    return `Session ${session.id} ended without a usable validation checkpoint (${turnStatus || session.status}).`;
  return (
    `Session ${session.id} ended with ${checkpoint.status}; no new commit delivered.` +
    (checkpoint.status === "validated" ? "" : describe(checkpoint.summary))
  );
}

function activeInvestigation({ status, environment, created_at }) {
  const age = Math.floor(Date.now() / 1000) - created_at;
  if (!Number.isFinite(age) || age < -60) return false;
  if (status === "in_progress") return age <= 2 * 60 * 60;
  return (
    age <= 10 * 60 &&
    (status === "queued" ||
      (status === "idle" && environment?.status === "provisioning"))
  );
}

async function dispatchRepair({
  request,
  state,
  safetyHelper,
  validationHelper,
  repository,
  agentId,
  templateId,
  deliver,
  resolveReviews,
  authorize,
  readAcceptance,
  readCiEvidence,
  readCiBaseline,
  instructions,
  records,
  snapshots = [],
  ping = false,
  force = false,
  retry,
  runId,
  log = (line) => process.stdout.write(`${line}\n`),
  warn = log,
}) {
  if (ping) {
    const session = await request(sessionsPath, {
      key: hash([version, repository, "ping", runId]),
      body: {
        agent_id: agentId,
        agent: {
          instructions: "Reply with the single word pong.",
          tools: [],
          multi_agent: { enabled: false },
          text: { format: { type: "text" }, verbosity: "low" },
        },
        environment: { type: "none" },
        input: "Connection test. Reply with the single word pong.",
      },
    });
    log(`Started disposable connection test ${session.id}.`);
    return;
  }

  // Recovery reads never enter the dispatch or delivery path. Use only recorded
  // receipts for this authorized head, even when the digest has no ready work.
  async function reportRecorded({ pr, head, base }, history, sessions) {
    for (const id of history.sessions) {
      try {
        const session = sessions.find((item) => item.id === id);
        if (
          session?.metadata.head !== head ||
          session.metadata.delivery !== "runner"
        )
          continue;
        let terminal;
        if (session.status === "idle") {
          terminal = await readTerminalTurn(request, id);
          if (!terminal) continue;
        } else if (!["failed", "budget_reached"].includes(session.status))
          continue;
        const { checkpoint, turnStatus } = terminal ?? {};
        if (checkpoint?.commit && checkpoint.commit === history.lastDelivered)
          continue;
        log(
          `#${pr}: ${describeOutcome(session, base, checkpoint, turnStatus, true)}`,
        );
      } catch {
        warn(`#${pr}: could not read prior outcome for ${id}.`);
      }
    }
  }

  // The digest includes settled PRs with no ordinary repair trigger. Only a
  // verified previous delivery can opt one into independent review.
  const followUps = new Set();
  const failedCandidates = new Set();
  if (readAcceptance) {
    records = [...records];
    for (const snapshot of snapshots) {
      if (
        snapshot.running !== 0 ||
        snapshot.reviewing !== 0 ||
        snapshot.unknown !== false ||
        snapshot.conflict !== false ||
        !Array.isArray(snapshot.failed) ||
        snapshot.threadIds?.length !== 0 ||
        snapshot.ownerThreadIds?.length !== 0
      )
        continue;
      try {
        if (!(await state.read(snapshot.pr)).lastDelivered) continue;
      } catch {
        // The outcome sweep below reports unreadable state without failing.
        continue;
      }
      const ordinary = records.find((r) => r.pr === snapshot.pr);
      if (
        ordinary &&
        (ordinary.head !== snapshot.head ||
          ordinary.base !== snapshot.base ||
          ordinary.conflict ||
          ordinary.threadIds?.length ||
          ordinary.ownerThreadIds?.length)
      )
        continue;
      if (!ordinary) {
        followUps.add(snapshot.pr);
        records.push(snapshot);
      } else if (snapshot.failed.length) {
        // An optional failure may have put a green delivery in the repair list.
        failedCandidates.add(snapshot.pr);
      }
    }
  }
  if (retry) {
    if (
      !Number.isSafeInteger(retry.pr) ||
      retry.pr < 1 ||
      !shaPattern.test(retry.head)
    )
      throw new Error("A retry requires a PR number and full current head SHA");
    records = records.filter(
      ({ pr, head }) => pr === retry.pr && head === retry.head,
    );
    if (!records.length) {
      log(`#${retry.pr}: the selected head is no longer eligible for repair.`);
      return;
    }
    force = true;
  }
  if (!records.length) log("No open PR needs work. No sessions started.");
  let tools;
  const sharedSessions = new Map();
  const baselines = new Map();
  function sharedOnBase(base) {
    if (!sharedSessions.has(base)) {
      const params = listParams({
        workflow: version,
        repository,
        sharedBase: base,
      });
      params.set("limit", "100");
      sharedSessions.set(
        base,
        request(`${sessionsPath}?${params}`).then(({ data }) =>
          data.filter(
            ({ metadata }) =>
              metadata?.workflow === version &&
              metadata.repository === repository &&
              metadata.sharedBase === base,
          ),
        ),
      );
    }
    return sharedSessions.get(base);
  }
  async function dispatchOne(repair) {
    const {
      pr,
      head,
      base,
      conflict,
      failed,
      threadIds,
      ownerThreadIds,
      reviewThreads = [],
    } = repair;
    let followUp = followUps.has(pr);
    async function authorizedScope() {
      const scope = await authorize(repair);
      if (!scope)
        log(
          `#${pr}: maintainer approval required on this PR: /approve-repair ${head}`,
        );
      return scope;
    }
    // Keep unapproved PRs out of OpenAI lookups and the repair state ledger.
    // Recheck at the point of dispatch or delivery after any slow CI lookups.
    const sourceScope = await authorizedScope();
    if (!sourceScope || (followUp && sourceScope !== "same-repository")) return;
    const scope = { workflow: version, repository, pr: String(pr) };
    let history = await state.read(pr);
    async function finishReviews(current) {
      try {
        const count = await resolveReviews({ pr, ...current.pendingReview });
        await state.write(pr, current, { ...current, pendingReview: null });
        if (count)
          log(`#${pr}: resolved ${count} delivered CodeRabbit thread(s).`);
      } catch {
        log(
          `#${pr}: CodeRabbit resolution is pending after delivery; a later wake will retry.`,
        );
      }
    }
    if (history.pendingReview && resolveReviews) {
      await finishReviews(history);
      return;
    }
    if (
      failedCandidates.has(pr) &&
      sourceScope === "same-repository" &&
      history.lastDelivered
    ) {
      const live = await readAcceptance(repair, history.lastDelivered);
      if (live?.checks === "green") followUp = true;
    }
    // The digest failure list is not an acceptance finding.
    if (followUp) failed.length = 0;
    const { data: listed, has_more: hasMore } = await request(
      `${sessionsPath}?${listParams(scope)}`,
    );
    if (history.pending) {
      // A runner might have lost the POST response or died before recording it.
      // An absent result is never evidence that no session was created.
      const matches = listed.filter(
        (session) =>
          session.metadata?.dispatch === history.pending &&
          Object.entries(scope).every(([k, v]) => session.metadata?.[k] === v),
      );
      if (matches.length !== 1 || !sessionIdPattern.test(matches[0].id)) {
        log(
          `#${pr}: an earlier dispatch is unconfirmed; no new session started.`,
        );
        return;
      }
      history = await state.write(pr, history, {
        pending: null,
        sessions: [matches[0].id, ...history.sessions],
      });
    }

    const previous = await knownSessions(request, scope, history, listed);
    if (hasMore)
      throw new Error("Too many sessions to verify the latest receipt");
    await reportRecorded(
      repair,
      { ...history, sessions: history.sessions.slice(1) },
      previous,
    );
    const headAttempts = previous.filter(
      (session) => session.metadata.head === head,
    );
    const active = previous.find(
      (session) =>
        !["idle", "failed", "budget_reached"].includes(session.status),
    );
    if (active) {
      const aged = Date.now() / 1000 - active.created_at >= agedAfterSeconds;
      log(
        aged
          ? `#${pr}: active repair session ${active.id} has not stopped after two hours; inspect before retrying.`
          : `#${pr}: a repair session is still active.`,
      );
      return;
    }
    const latest = previous[0];
    let turnStatus;
    let checkpoint = null;
    if (latest?.status === "idle") {
      const terminal = await readTerminalTurn(request, latest.id);
      if (!terminal) {
        const aged = Date.now() / 1000 - latest.created_at >= agedAfterSeconds;
        log(
          aged
            ? `#${pr}: repair session ${latest.id} has no terminal turn after two hours; inspect before retrying.`
            : `#${pr}: a repair turn is still pending.`,
        );
        return;
      }
      ({ turnStatus, checkpoint } = terminal);
    }
    const runnerCheckpoint =
      latest?.metadata.delivery === "runner" &&
      history.sessions[0] === latest.id &&
      latest.metadata.head === head
        ? checkpoint
        : null;
    async function freshFollowUp() {
      const live = await readAcceptance(repair, history.lastDelivered);
      if (
        live?.checks !== "green" ||
        (repair.updateBase && !(live.autoMerge && live.behind)) ||
        (await authorizedScope()) !== "same-repository"
      ) {
        log(
          `#${pr}: acceptance deferred. Required CI or scope changed (${live?.checks ?? "unknown"}).`,
        );
        return null;
      }
      return live;
    }
    if (followUp) {
      const live = await freshFollowUp();
      if (!live) return;
      if (live.autoMerge && live.behind) repair.updateBase = true;
      if (live.testedBase !== base)
        log(
          `#${pr}: integration ${live.testedBase ? "stale" : "unconfirmed"} for ${base}.`,
        );
      const verdict = await reviewDelivery({
        repair,
        history,
        state,
        repository,
        request,
        readTerminalTurn,
        retry,
        notCreated,
        describe,
        log,
        prepare: async () => {
          tools ??= restrictedTools(
            (await request(`/agents/${agentId}`)).tools ?? [],
          );
          return freshFollowUp();
        },
        start: async (metadata, instructions, format) => {
          return request(sessionsPath, {
            key: hash([scope, metadata.dispatch]),
            body: {
              agent_id: agentId,
              agent: {
                instructions,
                tools,
                multi_agent: { enabled: false },
                text: { format, verbosity: "low" },
              },
              environment: {
                type: "openai_hosted",
                environment_template_id: templateId,
                container_size: "large",
              },
              metadata,
              input: JSON.stringify({
                repository,
                pr,
                head,
                base,
                requiredCI: live.checks,
                testedBase: live.testedBase ?? null,
                priorValidation:
                  checkpoint?.commit === history.lastDelivered
                    ? checkpoint.summary
                    : undefined,
              }),
            },
          });
        },
      });
      if (!["accepted", "rejected"].includes(verdict?.status)) return;
      if (verdict.status === "accepted" && !repair.updateBase) {
        log(
          `#${pr}: ${!live.autoMerge ? "held for owner. Auto-merge is off." : live.blocked ? "needs owner. Branch protection is blocking the merge." : "awaiting GitHub protected auto-merge."}`,
        );
        return;
      }
      if (verdict.status === "rejected") repair.acceptance = verdict;
      history = await state.read(pr);
    }
    // A review's findings belong to the head. Only conflict and base-integration
    // work is new again when the base moves.
    const key = hash([
      head,
      conflict || repair.updateBase ? base : null,
      ...(followUp ? [repair.acceptance?.status, repair.updateBase] : []),
      failed,
      threadIds,
      ...(ownerThreadIds.length ? [ownerThreadIds] : []),
    ]);
    const runnerCandidate =
      runnerCheckpoint?.status === "validated" &&
      Boolean(runnerCheckpoint.commit);
    const sameJob =
      (!followUp && !latest?.metadata.followUp) ||
      (followUp && latest?.metadata.followUp && latest.metadata.key === key);
    // The base may have advanced since dispatch; the writer verifies that the
    // session's base is still on the branch.
    if (runnerCandidate && sameJob) {
      if (followUp && !(await freshFollowUp())) {
        log(`#${pr}: follow-through scope changed. Withholding candidate.`);
        return;
      }
      const alreadyAttempted =
        history.deliveryAttempt === latest.id ||
        history.pendingDeliveryRestore === latest.id;
      if (!force && alreadyAttempted) {
        log(
          `#${pr}: delivery was already attempted; inspect the previous run before retrying with force.`,
        );
        return;
      }
      const source = await authorizedScope();
      if (!source) return;
      const bundle = await readBundle(request, latest, checkpoint);
      if (!bundle) {
        log(
          `#${pr}: validated commit ${checkpoint.commit} has no usable bundle in ${latest.id}; inspect the session.`,
        );
        return;
      }
      if (source === "fork") {
        log(
          `#${pr}: fork repair ${checkpoint.commit} is available in ${latest.id} for manual delivery.`,
        );
        return;
      }
      const attempted = await state.write(pr, history, {
        ...history,
        deliveryAttempt: latest.id,
        pendingDeliveryRestore: undefined,
      });
      let pushed;
      try {
        pushed = await deliver({
          pr,
          head,
          base: latest.metadata.base,
          commit: checkpoint.commit,
          bundle,
          ...(repair.updateBase ? { updateBase: true } : {}),
        });
      } catch (error) {
        // These typed errors prove no push was attempted. A base rewrite
        // can precede the next digest, so release the claim even when
        // this wake cannot yet dispatch against the replacement base.
        const beforePush =
          error instanceof RepairBaseGoneError ||
          error instanceof GitHubPullUnavailableError ||
          error instanceof PrePushDeliveryError;
        if (!alreadyAttempted && beforePush) {
          // A ref update can succeed even if its response is lost. Keep a
          // replay guard in the restored state until that write is confirmed.
          let restored;
          try {
            restored = await state.write(pr, attempted, {
              ...history,
              pendingDeliveryRestore: latest.id,
            });
          } catch (restoreError) {
            throw new Error(
              `${error.message}; delivery attempt could not be restored: ${restoreError.message}`,
              { cause: restoreError },
            );
          }
          try {
            history = await state.write(pr, restored, history);
          } catch (releaseError) {
            throw new Error(
              `${error.message}; delivery attempt restored but guard release was not confirmed: ${releaseError.message}`,
              { cause: releaseError },
            );
          }
        }
        if (!beforePush) {
          warn(
            `#${pr}: inspect the branch and runner before retrying. Push of ${checkpoint.commit} was not confirmed.`,
          );
        }
        if (!(error instanceof RepairBaseGoneError)) throw error;
        if (alreadyAttempted) history = attempted;
        log(
          `#${pr}: ${error.message}; candidate ${checkpoint.commit} is unused.`,
        );
      }
      if (pushed) {
        const coveredReviews =
          history.reviewScope &&
          history.reviewScope.dispatch === latest.metadata.dispatch
            ? history.reviewScope.threads.filter(
                ({ id }) =>
                  threadIds.includes(id) &&
                  checkpoint.addressedThreadIds.includes(id),
              )
            : [];
        const delivered = await state
          .write(pr, attempted, {
            ...attempted,
            lastDelivered: pushed,
            ...(coveredReviews.length && pushed === checkpoint.commit
              ? { pendingReview: { commit: pushed, threads: coveredReviews } }
              : {}),
          })
          .catch((error) => {
            warn(
              `#${pr}: runner confirmed push of ${pushed} but the delivery receipt is uncertain. Inspect the state ref before retrying.`,
            );
            throw error;
          });
        log(`#${pr}: delivered and verified ${pushed}.`);
        if (delivered.pendingReview && resolveReviews)
          await finishReviews(delivered);
        return;
      }
    }
    const disposition = describeOutcome(
      latest,
      base,
      checkpoint,
      turnStatus,
      Boolean(runnerCheckpoint),
      history.lastDelivered,
    );
    const attemptLimit =
      previous.length >= maxAttemptsPerPr
        ? "repair attempt limit reached."
        : headAttempts.length >= maxAttemptsPerHead
          ? "repair attempt limit reached for this head."
          : undefined;
    const extraAttempt = Boolean(
      attemptLimit &&
      retry &&
      !history.manualRetry &&
      previous.length <= maxAttemptsPerPr,
    );
    if (attemptLimit && !extraAttempt) {
      log(
        `#${pr}: ${followUp ? "needs owner. " : ""}${attemptLimit}${disposition ? ` ${disposition}` : ""}`,
      );
      return;
    }
    // A moved base invalidates a validated bundle and can explain a skipped turn.
    const refreshBase =
      (runnerCandidate || runnerCheckpoint?.status === "skipped") &&
      latest.metadata.base !== base;
    // Retry a clean supervisor timeout only once on this head and only from
    // the latest exact snapshot. Never restart a session with unresolved
    // process cleanup or invent a retry for a missing toolchain.
    let retryPlan = "";
    if (runnerCheckpoint?.status === "blocked" && latest.metadata.key === key) {
      if (runnerCheckpoint.blocker === "validation-timeout") {
        if (latest.metadata.base === base && headAttempts.length === 1)
          retryPlan =
            runnerCheckpoint.retryPlan ||
            "Recover from the clean validation timeout. Inspect retained candidate evidence, prove the failed case first, and run the required supervised checks without repeating unrelated gates.";
      } else if (!["toolchain", "cleanup"].includes(runnerCheckpoint.blocker)) {
        retryPlan = runnerCheckpoint.retryPlan;
      }
    }
    if (
      !force &&
      !retryPlan &&
      previous.some(
        ({ metadata }) =>
          metadata.key === key && (!refreshBase || metadata.base === base),
      )
    ) {
      log(
        `#${pr}: ${followUp ? "needs owner. Inspect before exact-head retry. " : ""}this repair snapshot was already dispatched.${disposition ? ` ${disposition}` : ""}`,
      );
      return;
    }

    if (disposition) log(`#${pr}: ${disposition}`);
    tools ??= restrictedTools(
      (await request(`/agents/${agentId}`)).tools ?? [],
    );
    const complex =
      [
        conflict,
        failed.length > 0,
        threadIds.length + ownerThreadIds.length > 0,
      ].filter(Boolean).length > 1 || failed.length > 1;
    const prior = latest
      ? {
          head: latest.metadata.head,
          base: latest.metadata.base,
          status: checkpoint?.status ?? latest.status,
          commit: checkpoint?.commit ?? null,
          summary: checkpoint?.summary ?? "",
          ...(checkpoint?.blocker ? { blocker: checkpoint.blocker } : {}),
          ...(checkpoint?.candidateRetained ? { candidateRetained: true } : {}),
          ...(retryPlan ? { retryPlan } : {}),
        }
      : null;
    let ciEvidence;
    if (failed.length && readCiEvidence) {
      try {
        ciEvidence = await readCiEvidence(repair);
      } catch (error) {
        // A temporary GitHub outage is not missing evidence. Nothing is
        // reserved yet, so defer rather than spend a limited repair attempt on
        // a session that never sees the failing logs.
        if (error instanceof GitHubPullUnavailableError) throw error;
        log(`#${pr}: failed CI diagnostics were unavailable.`);
      }
    }
    const { fingerprints, baseBranch, ...ciDiagnostics } = ciEvidence || {};
    const shareable =
      !force &&
      !conflict &&
      !threadIds.length &&
      !ownerThreadIds.length &&
      fingerprints?.length;
    let activeShared;
    let ciBaseline;
    if (shareable) {
      // A missing lookup must not turn an otherwise scoped repair into a blocker.
      try {
        activeShared = await sharedOnBase(base);
        const leader = activeShared.find((candidate) => {
          const { metadata } = candidate;
          return (
            activeInvestigation(candidate) &&
            /^\d+$/.test(metadata.pr) &&
            metadata.pr !== String(pr) &&
            typeof metadata.sharedFailures === "string" &&
            fingerprints.every((item) =>
              metadata.sharedFailures.split(",").includes(item),
            )
          );
        });
        if (leader) {
          log(
            `#${pr}: exact browser failures are being investigated on #${leader.metadata.pr} for this base.`,
          );
          return;
        }
      } catch {
        log(`#${pr}: shared CI investigation status was unavailable.`);
      }
      if (readCiBaseline && baseBranch) {
        const key = `${baseBranch}:${base}`;
        if (!baselines.has(key))
          baselines.set(
            key,
            Promise.resolve().then(() => readCiBaseline(base, baseBranch)),
          );
        try {
          const baseline = await baselines.get(key);
          if (baseline) {
            const { fingerprints: onBase, ...run } = baseline;
            ciBaseline = {
              ...run,
              matchingFailures: fingerprints.filter((item) =>
                onBase.includes(item),
              ).length,
            };
          }
        } catch {
          log(`#${pr}: exact-base CI diagnostics were unavailable.`);
        }
      }
    }
    const source = await authorizedScope();
    if (!source) return;
    if (followUp && !(await freshFollowUp())) return;
    const dispatch = randomUUID();
    history = await state.write(pr, history, {
      pending: dispatch,
      sessions: previous.map(({ id }) => id),
      ...(extraAttempt ? { manualRetry: true } : {}),
      ...(reviewThreads.length
        ? {
            reviewScope: {
              dispatch,
              threads: reviewThreads.map(({ id, updatedAt }) => ({
                id,
                updatedAt,
              })),
            },
          }
        : history.reviewScope
          ? { reviewScope: null }
          : {}),
    });
    const metadata = {
      ...scope,
      head,
      base,
      key,
      dispatch,
      delivery: "runner",
      ...(followUp ? { followUp: "true" } : {}),
      ...(shareable
        ? { sharedBase: base, sharedFailures: fingerprints.join(",") }
        : {}),
    };
    const session = await request(sessionsPath, {
      key: hash([scope, dispatch]),
      body: {
        agent_id: agentId,
        agent: {
          instructions,
          tools: source === "fork" ? [] : tools,
          multi_agent: complex
            ? { enabled: true, max_concurrent_subagents: 1 }
            : { enabled: false },
          text: { format: { type: "text" }, verbosity: "low" },
        },
        environment: {
          type: "openai_hosted",
          environment_template_id: templateId,
          container_size: "large",
          files: [
            safetyHelper,
            ...(validationHelper ? [validationHelper] : []),
          ],
        },
        metadata,
        input: JSON.stringify({
          repository,
          ...repair,
          ...(source === "fork" ? { fork: true } : {}),
          ciEvidence: ciEvidence ? ciDiagnostics : undefined,
          ciBaseline,
          headAttempt: headAttempts.length + 1,
          prAttempt: previous.length + 1,
          prior,
        }),
      },
    }).catch(async (error) => {
      if (notCreated(error)) {
        try {
          await state.write(pr, history, {
            pending: null,
            sessions: history.sessions,
            ...(extraAttempt ? { manualRetry: false } : {}),
          });
        } catch (releaseError) {
          throw new Error(
            `${error.message}; reservation could not be cleared: ${releaseError.message}`,
            { cause: releaseError },
          );
        }
      }
      throw error;
    });
    if (!sessionIdPattern.test(session.id))
      throw new Error(`Invalid session receipt for #${pr}; reservation kept`);
    await state.write(pr, history, {
      pending: null,
      sessions: [session.id, ...history.sessions],
    });
    activeShared?.push({ ...session, metadata });
    log(`#${pr}: started ${session.id}.`);
  }

  const errors = [];
  for (const record of records) {
    try {
      await dispatchOne(repairRequest(record));
    } catch (error) {
      const pr = Number.isSafeInteger(record?.pr)
        ? `#${record.pr}`
        : "Unknown PR";
      if (error instanceof GitHubPullUnavailableError && !force) {
        warn(`${pr}: ${error.message}; deferred until the next wake.`);
        continue;
      }
      errors.push(`${pr}: ${error.message}`);
    }
  }
  if (!retry) {
    const ready = new Set(records.map((record) => record?.pr));
    for (const snapshot of snapshots) {
      const { pr, head, base } = snapshot;
      if (
        ready.has(pr) ||
        !Number.isSafeInteger(pr) ||
        pr < 1 ||
        !shaPattern.test(head) ||
        !shaPattern.test(base)
      )
        continue;
      try {
        if (!(await authorize({ pr, head }))) continue;
        const history = await state.read(pr);
        const scope = { workflow: version, repository, pr: String(pr) };
        const sessions = await knownSessions(request, scope, history, []);
        await reportRecorded(snapshot, history, sessions);
      } catch {
        warn(`#${pr}: could not collect prior repair outcomes.`);
      }
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

async function main(filename, env, digest) {
  const {
    GITHUB_REPOSITORY: repository,
    PR_REPAIR_AGENT_ID: agentId,
    PR_REPAIR_READ_ONLY_TEMPLATE_ID: templateId,
    OPENAI_API_KEY: apiKey,
  } = env;
  const ping = env.PING === "true";
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
    !/^agent_[A-Za-z0-9]+$/.test(agentId ?? "") ||
    (!ping && !templateId)
  )
    throw new Error(
      "Missing or invalid repository, agent, or read-only template ID",
    );
  const records = ping ? [] : JSON.parse(readFileSync(filename, "utf8"));
  const snapshots =
    ping || !digest ? [] : JSON.parse(readFileSync(digest, "utf8"));
  if ((ping || records.length || snapshots.length) && !apiKey)
    throw new Error("Set OPENAI_API_KEY");
  if ((records.length || snapshots.length) && !env.PR_REPAIR_DELIVERY_TOKEN)
    throw new Error(
      "Configure the repository-only GitHub App for repair delivery",
    );
  const readPullRequest = githubPullRequest(repository, env.GH_TOKEN);
  const runGh = async (args) => {
    const { stdout } = await promisify(execFile)("gh", args, {
      env: {
        PATH: env.PATH,
        GH_TOKEN: env.GH_TOKEN,
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
      },
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  };
  await dispatchRepair({
    request: openaiRequest(apiKey),
    state: dispatchState(
      githubRequest(env.GH_TOKEN, repository),
      env.GITHUB_SHA,
    ),
    safetyHelper: {
      type: "inline",
      path: "/workspace/pr-repair-safety.cjs",
      data: readFileSync(path.join(__dirname, "pr-repair-safety.cjs")).toString(
        "base64",
      ),
    },
    validationHelper: {
      type: "inline",
      path: "/workspace/pr-repair-runner.cjs",
      data: readFileSync(path.join(__dirname, "pr-repair-runner.cjs")).toString(
        "base64",
      ),
    },
    repository,
    agentId,
    templateId,
    readAcceptance: acceptanceReader(repository, runGh),
    deliver:
      records.length || snapshots.length
        ? delivery(
            repository,
            readPullRequest,
            githubGitTransport(repository, env.PR_REPAIR_DELIVERY_TOKEN),
          )
        : undefined,
    authorize: repairAuthorization({
      repository,
      readPull: readPullRequest,
      runGh,
      appSlug: env.PR_REPAIR_DELIVERY_APP_SLUG,
    }),
    resolveReviews: codeRabbitResolver(repository),
    readCiEvidence: ciEvidenceReader(repository, readPullRequest, runGh),
    readCiBaseline: ciBaselineReader(repository, runGh),
    instructions: readFileSync(
      path.join(__dirname, "pr-repair-instructions.md"),
      "utf8",
    ),
    records,
    snapshots,
    ping,
    force: env.FORCE === "true",
    retry:
      env.RETRY_PR || env.RETRY_HEAD
        ? { pr: Number(env.RETRY_PR), head: env.RETRY_HEAD }
        : undefined,
    runId: env.GITHUB_RUN_ID,
    log(line) {
      process.stdout.write(`${line}\n`);
      if (env.GITHUB_STEP_SUMMARY && /^#\d+:/.test(line))
        appendFileSync(env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
    },
    warn: (line) => process.stdout.write(`::warning::${line}\n`),
  });
}

if (require.main === module) {
  main(process.argv[2], process.env, process.argv[3]).catch((error) => {
    console.error(`PR repair dispatch failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { ciEvidenceReader, dispatchRepair, openaiRequest };
