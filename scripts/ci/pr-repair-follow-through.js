const { execFileSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const { openaiRequest, readCheckpoint } = require("./dispatch-pr-repair");
const {
  dispatchState,
  githubRequest,
  sessionIdPattern,
} = require("./pr-repair-state");

const limit = 20;
const recentMs = 14 * 24 * 60 * 60 * 1000;
const shaPattern = /^[a-f0-9]{40}$/;
const scopeVersion = "electrify-pr-repair-v1";

const deliveryQuery = `query($owner: String!, $name: String!, $pr: Int!, $sha: String!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      number isCrossRepository state mergedAt headRefOid mergeCommit { oid }
      commits(last: 100) { nodes { commit { oid } } }
    }
    object(expression: $sha) {
      ... on Commit {
        oid
        statusCheckRollup {
          contexts(first: 100) {
            pageInfo { hasNextPage }
            nodes {
              __typename
              ... on CheckRun {
                name isRequired(pullRequestNumber: $pr) status conclusion
                checkSuite {
                  app { slug }
                  workflowRun { event file { path } }
                }
              }
              ... on StatusContext { context isRequired(pullRequestNumber: $pr) state }
            }
          }
        }
      }
    }
  }
}`;

function testCodeCheck(node) {
  const suite = node.checkSuite;
  return (
    node.__typename === "CheckRun" &&
    suite?.app?.slug === "github-actions" &&
    suite.workflowRun?.event === "pull_request" &&
    suite.workflowRun?.file?.path === ".github/workflows/workflow.yml"
  );
}

const pendingCheck = (node) =>
  ["QUEUED", "IN_PROGRESS", "PENDING", "REQUESTED", "WAITING"].includes(
    node.status,
  );

function requiredStatus(commit, delivered) {
  if (commit?.oid !== delivered) return "unknown";
  const connection = commit.statusCheckRollup?.contexts;
  if (
    connection?.pageInfo?.hasNextPage !== false ||
    !Array.isArray(connection.nodes)
  )
    return "unknown";
  if (connection.nodes.some((node) => typeof node?.isRequired !== "boolean"))
    return "unknown";
  const required = connection.nodes.filter((node) => node.isRequired);
  // The repository's Test Code aggregate waits for every required worker.
  // A subset of other successful checks does not prove that gate ran.
  const aggregate = required.filter(
    (node) => node.name === "check" && testCodeCheck(node),
  );
  // GitHub may not create the aggregate job until its workers finish.
  if (!aggregate.length)
    return connection.nodes.some(
      (node) => testCodeCheck(node) && pendingCheck(node),
    )
      ? "pending"
      : "unknown";
  if (aggregate.length !== 1) return "unknown";
  const outcomes = required.map((node) => {
    if (node.__typename === "StatusContext") {
      if (["PENDING", "EXPECTED"].includes(node.state)) return "pending";
      if (["FAILURE", "ERROR"].includes(node.state)) return "red";
      return node.state === "SUCCESS" ? "green" : "unknown";
    }
    if (node.__typename !== "CheckRun") return "unknown";
    if (pendingCheck(node)) return "pending";
    if (node.status !== "COMPLETED") return "unknown";
    if (
      node.conclusion === "SUCCESS" ||
      (node !== aggregate[0] &&
        ["SKIPPED", "NEUTRAL"].includes(node.conclusion))
    )
      return "green";
    if (
      [
        "FAILURE",
        "TIMED_OUT",
        "CANCELLED",
        "STARTUP_FAILURE",
        "ACTION_REQUIRED",
        "STALE",
        "SKIPPED",
        "NEUTRAL",
      ].includes(node.conclusion)
    )
      return "red";
    return "unknown";
  });
  return (
    ["red", "unknown", "pending"].find((status) => outcomes.includes(status)) ??
    "green"
  );
}

function mergeStatus(pr, commit, belongs) {
  const head = pr?.headRefOid;
  if (
    pr?.state === "MERGED" &&
    pr.mergedAt &&
    shaPattern.test(pr.mergeCommit?.oid)
  ) {
    const through =
      head === commit
        ? "delivered head"
        : shaPattern.test(head)
          ? "different head"
          : "head unknown";
    return `merged as \`${pr.mergeCommit.oid}\` (${through})`;
  }
  if (pr?.state === "CLOSED" && !pr.mergedAt) return "closed without merging";
  if (pr?.state === "OPEN" && !pr.mergedAt)
    return shaPattern.test(head) && head !== commit
      ? belongs
        ? "open (repair superseded by newer head)"
        : "open (head differs)"
      : "open";
  return "unknown";
}

async function latestDelivery(request, repository, pr, sessions) {
  for (const id of sessions) {
    if (!sessionIdPattern.test(id)) throw new Error("Invalid repair receipt");
    const route = `/agents/sessions/${id}`;
    const entry = await request(route);
    if (
      entry.id !== id ||
      entry.metadata?.workflow !== scopeVersion ||
      entry.metadata?.repository !== repository ||
      entry.metadata?.pr !== String(pr) ||
      !shaPattern.test(entry.metadata?.head)
    )
      throw new Error("Out-of-scope repair receipt");
    if (entry.status !== "idle") continue;
    const {
      data: [turn],
    } = await request(`${route}/turns?order=asc&limit=1`);
    if (
      turn?.status !== "completed" ||
      turn.subagent_id ||
      typeof turn.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,150}$/.test(turn.id)
    )
      continue;
    const checkpoint = await readCheckpoint(request, id, turn.id);
    if (
      checkpoint?.status === "repaired" &&
      checkpoint.commit &&
      checkpoint.commit !== entry.metadata.head
    )
      return checkpoint.commit;
  }
  return null;
}

async function followThrough({
  github,
  state,
  openai,
  repository,
  now = Date.now(),
  signal,
}) {
  const [owner, name] = repository.split("/");
  const list = github([
    "api",
    "--method",
    "GET",
    `repos/${repository}/pulls`,
    "-f",
    "state=all",
    "-f",
    "sort=updated",
    "-f",
    "direction=desc",
    "-F",
    `per_page=${limit}`,
  ]);
  if (!Array.isArray(list))
    throw new Error("Invalid recent pull request response");
  const lines = [];
  for (const pr of list.slice(0, limit)) {
    if (signal?.aborted) {
      lines.push("The report reached its time limit before checking every PR.");
      break;
    }
    const number = pr.number;
    if (
      !Number.isSafeInteger(number) ||
      number < 1 ||
      pr.head?.repo?.full_name?.toLowerCase() !== repository.toLowerCase() ||
      !Number.isFinite(Date.parse(pr.updated_at)) ||
      now - Date.parse(pr.updated_at) > recentMs
    )
      continue;
    let delivered;
    try {
      const { sessions } = await state.read(number);
      delivered = await latestDelivery(openai, repository, number, sessions);
      if (!delivered) continue;
      const result = github([
        "api",
        "graphql",
        "-f",
        `query=${deliveryQuery}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        "-F",
        `pr=${number}`,
        "-f",
        `sha=${delivered}`,
      ]);
      const actual = result.data?.repository?.pullRequest;
      if (
        result.errors?.length ||
        actual?.number !== number ||
        actual?.isCrossRepository !== false
      )
        throw new Error("Unverified pull request response");
      const belongs =
        actual.headRefOid === delivered ||
        (actual.commits?.nodes ?? []).some(
          (entry) => entry?.commit?.oid === delivered,
        );
      const checks = belongs
        ? requiredStatus(result.data.repository.object, delivered)
        : "unknown";
      const notation = belongs ? "delivered" : "unconfirmed repair checkpoint";
      const outcome = checks === "red" ? "failed" : checks;
      lines.push(
        `- #${number} ${notation} \`${delivered}\`: observed required CI **${outcome}**; PR **${mergeStatus(actual, delivered, belongs)}**.`,
      );
    } catch {
      lines.push(
        `- #${number}${delivered ? ` delivered \`${delivered}\`` : ""}: could not verify repair follow-through.`,
      );
    }
  }
  return (
    [
      "### Repair follow-through",
      ...(lines.length
        ? lines
        : [
            "No verified deliveries among the recent same-repository PRs checked.",
          ]),
    ].join("\n") + "\n"
  );
}

async function main(env = process.env) {
  const repository = env.GITHUB_REPOSITORY;
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
    !env.GH_TOKEN ||
    !env.OPENAI_API_KEY
  )
    throw new Error("Missing repository or read credentials");
  // Leave time to write a partial summary before the Actions job can time out.
  const budgetMs = 240_000;
  const deadline = Date.now() + budgetMs;
  const signal = AbortSignal.timeout(budgetMs);
  const boundedFetch = (url, options) =>
    fetch(url, {
      ...options,
      signal: AbortSignal.any([signal, options.signal]),
    });
  const summary = await followThrough({
    signal,
    repository,
    state: dispatchState(githubRequest(env.GH_TOKEN, repository, boundedFetch)),
    openai: openaiRequest(env.OPENAI_API_KEY, boundedFetch),
    github: (args) =>
      JSON.parse(
        execFileSync("gh", args, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: Math.max(1, Math.min(20_000, deadline - Date.now())),
          maxBuffer: 4 * 1024 * 1024,
          env: { GH_TOKEN: env.GH_TOKEN, PATH: env.PATH },
        }),
      ),
  });
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  else process.stdout.write(summary);
}

if (require.main === module)
  main().catch(() => {
    console.error("Could not read repair follow-through.");
    process.exitCode = 1;
  });
module.exports = { followThrough, requiredStatus };
