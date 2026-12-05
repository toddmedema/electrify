const { createHash, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const {
  dispatchState,
  githubRequest,
  maxAttemptsPerPr,
  sessionIdPattern,
} = require("./pr-repair-state");

const sessionsPath = "/agents/sessions";
const version = "electrify-pr-repair-v1";
const shaPattern = /^[a-f0-9]{40}$/;
const triagePath = "/workspace/pr-repair-triage/failures.cjs";
const bundlePath = "/workspace/outputs/pr-repair.bundle";
const maxBundleBytes = 1024 * 1024;
const maxAttemptsPerHead = 2;
const githubTools = ["pull_request_read", "add_issue_comment"];

function hash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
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
    if (!response.ok)
      throw new Error(`OpenAI ${response.status} for ${route.split("?")[0]}`);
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

function pinnedTriage({ revision, ref, branch, root }) {
  if (
    !shaPattern.test(revision ?? "") ||
    !branch ||
    ref !== `refs/heads/${branch}`
  )
    throw new Error(
      "PR repair triage must come from the pinned default branch",
    );
  const git = (args) =>
    execFileSync("git", args, {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
    });
  if (git(["rev-parse", "--verify", "HEAD"]).toString().trim() !== revision)
    throw new Error("PR repair dispatcher is not at the pinned revision");
  // failures.js only imports Node built-ins. Add any future repository imports
  // here as fixed paths loaded from this same tree, never from the feature checkout.
  return {
    type: "inline",
    path: triagePath,
    data: git(["show", `${revision}:scripts/ci/failures.js`]).toString(
      "base64",
    ),
  };
}

function listParams(metadata) {
  return new URLSearchParams({
    limit: String(maxAttemptsPerPr + 1),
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
      /^[A-Za-z0-9_=-]{1,128}$/.test(id),
    )
  )
    throw new Error(`Invalid repair record for PR ${Number(pr) || "unknown"}`);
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
  };
}

async function readCheckpoint(request, sessionId, turnId) {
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
    if (
      !["repaired", "validated", "blocked", "skipped"].includes(result?.status)
    )
      return null;
    return {
      turn: turnId,
      status: result.status,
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
  return {
    type: "inline",
    path: "/workspace/pr-repair.bundle",
    data: content.toString("base64"),
  };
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

async function dispatchRepair({
  request,
  state,
  safetyHelper,
  triageHelper,
  trustedRevision,
  repository,
  agentId,
  templateId,
  vaultIds,
  instructions,
  records,
  ping = false,
  force = false,
  runId,
  log = (line) => process.stdout.write(`${line}\n`),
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

  if (!records.length) {
    log("No open PR needs work. No sessions started.");
    return;
  }
  let tools;
  async function dispatchOne(repair) {
    const { pr, head, base, conflict, failed, threadIds, ownerThreadIds } =
      repair;
    const scope = { workflow: version, repository, pr: String(pr) };
    const key = hash([
      head,
      conflict ? base : null,
      failed,
      threadIds,
      ...(ownerThreadIds.length ? [ownerThreadIds] : []),
    ]);
    let history = await state.read(pr);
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
    if (hasMore || previous.length >= maxAttemptsPerPr) {
      log(`#${pr}: repair attempt limit reached.`);
      return;
    }
    const headAttempts = previous.filter(
      (session) => session.metadata.head === head,
    );
    if (headAttempts.length >= maxAttemptsPerHead) {
      log(`#${pr}: repair attempt limit reached for this head.`);
      return;
    }
    if (
      previous.some(
        (session) =>
          !["idle", "failed", "budget_reached"].includes(session.status),
      )
    ) {
      log(`#${pr}: a repair session is still active.`);
      return;
    }
    const latest = previous[0];
    let checkpoint = null;
    if (latest?.status === "idle") {
      // Each scoped session starts exactly one root turn. An idle session may still be provisioning.
      const {
        data: [turn],
      } = await request(`${sessionsPath}/${latest.id}/turns?order=asc&limit=1`);
      if (
        !turn ||
        !["completed", "failed", "cancelled"].includes(turn.status)
      ) {
        log(`#${pr}: a repair turn is still pending.`);
        return;
      }
      if (turn.status === "completed")
        checkpoint = await readCheckpoint(request, latest.id, turn.id);
    }
    const resume =
      checkpoint?.status === "validated" &&
      checkpoint.commit &&
      latest.metadata.key === key &&
      latest.metadata.base === base;
    const bundle = resume
      ? await readBundle(request, latest, checkpoint)
      : null;
    if (resume && !bundle) {
      log(
        `#${pr}: validated commit ${checkpoint.commit} has no usable bundle in ${latest.id}; inspect it before retrying.`,
      );
      return;
    }
    const retrySkippedBase =
      checkpoint?.status === "skipped" && latest.metadata.key === key;
    if (
      !bundle &&
      !force &&
      previous.some(
        ({ metadata }) =>
          metadata.key === key && (!retrySkippedBase || metadata.base === base),
      )
    ) {
      log(`#${pr}: this repair snapshot was already dispatched.`);
      return;
    }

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
        }
      : null;
    const dispatch = randomUUID();
    history = await state.write(pr, history, {
      pending: dispatch,
      sessions: previous.map(({ id }) => id),
    });
    const session = await request(sessionsPath, {
      key: hash([scope, dispatch]),
      body: {
        agent_id: agentId,
        agent: {
          instructions,
          tools,
          multi_agent:
            complex && !bundle
              ? { enabled: true, max_concurrent_subagents: 1 }
              : { enabled: false },
          text: { format: { type: "text" }, verbosity: "low" },
        },
        environment: {
          type: "openai_hosted",
          environment_template_id: templateId,
          files: [
            safetyHelper,
            ...(failed.length && !bundle ? [triageHelper] : []),
            ...(bundle ? [bundle] : []),
          ],
        },
        metadata: { ...scope, head, base, key, dispatch },
        vault_ids: vaultIds,
        input: JSON.stringify({
          repository,
          ...repair,
          trustedRevision,
          headAttempt: headAttempts.length + 1,
          prAttempt: previous.length + 1,
          prior,
          resumeCommit: bundle ? checkpoint.commit : null,
        }),
      },
    });
    if (!sessionIdPattern.test(session.id))
      throw new Error(`Invalid session receipt for #${pr}; reservation kept`);
    await state.write(pr, history, {
      pending: null,
      sessions: [session.id, ...history.sessions],
    });
    log(
      `#${pr}: started ${session.id}${bundle ? " to deliver the validated commit" : ""}.`,
    );
  }

  const errors = [];
  for (const record of records) {
    try {
      await dispatchOne(repairRequest(record));
    } catch (error) {
      const pr = Number.isSafeInteger(record?.pr)
        ? `#${record.pr}`
        : "Unknown PR";
      errors.push(`${pr}: ${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

async function main(filename, env) {
  const {
    GITHUB_REPOSITORY: repository,
    PR_REPAIR_AGENT_ID: agentId,
    PR_REPAIR_ENVIRONMENT_TEMPLATE_ID: templateId,
    PR_REPAIR_VAULT_IDS: vaultList,
    OPENAI_API_KEY: apiKey,
  } = env;
  const vaultIds = vaultList?.split(",").map((id) => id.trim()) ?? [];
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
    !/^agent_[A-Za-z0-9]+$/.test(agentId ?? "") ||
    !templateId ||
    !vaultIds.length ||
    vaultIds.some((id) => !/^[A-Za-z0-9_-]+$/.test(id))
  )
    throw new Error(
      "Missing or invalid repository, agent, template, or vault IDs",
    );
  const ping = env.PING === "true";
  const records = ping ? [] : JSON.parse(readFileSync(filename, "utf8"));
  if ((ping || records.length) && !apiKey)
    throw new Error("Set OPENAI_API_KEY");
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
    triageHelper: records.length
      ? pinnedTriage({
          revision: env.GITHUB_SHA,
          ref: env.GITHUB_REF,
          branch: env.PR_REPAIR_DEFAULT_BRANCH,
          root: path.resolve(__dirname, "../.."),
        })
      : undefined,
    trustedRevision: env.GITHUB_SHA,
    repository,
    agentId,
    templateId,
    vaultIds,
    instructions: readFileSync(
      path.join(__dirname, "pr-repair-instructions.md"),
      "utf8",
    ),
    records,
    ping,
    force: env.FORCE === "true",
    runId: env.GITHUB_RUN_ID,
  });
}

if (require.main === module) {
  main(process.argv[2], process.env).catch((error) => {
    console.error(`PR repair dispatch failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  dispatchRepair,
  openaiRequest,
  pinnedTriage,
  readCheckpoint,
};
