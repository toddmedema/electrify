const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const { validReviewThread } = require("./pr-repair-state");

const bot = /^coderabbitai(?:\[bot\])?$/i;
const marker =
  "<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->";
const limit = 60 * 60 * 1000;
const query = `query($owner:String!,$repo:String!,$number:Int!,$threads:[ID!]!) {
  repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
    id state isDraft isCrossRepository headRefOid
    baseRef { target { oid } }
    reviews(last:12,author:"coderabbitai",states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED]) {
      nodes { author { __typename login } submittedAt commit { oid } }
    }
  } }
  nodes(ids:$threads) { ... on PullRequestReviewThread {
    id isResolved path line originalLine pullRequest { id }
    comments(first:1) { nodes { author { __typename login } body updatedAt } }
  } }
}`;
const verifyThread = `query($thread:ID!) {
  node(id:$thread) { ... on PullRequestReviewThread {
    id isResolved
    pullRequest { number state isDraft isCrossRepository headRefOid repository { nameWithOwner } }
    comments(first:1) { nodes { author { __typename login } updatedAt } }
  } }
}`;
const resolveThread = `mutation($thread:ID!) {
  resolveReviewThread(input:{threadId:$thread}) { thread { id isResolved } }
}`;

const fromBot = (actor) => actor?.__typename === "Bot" && bot.test(actor.login);
const date = (value) => Date.parse(value);
const notice = (message) => process.stdout.write(message + "\n");

function cooldown(pull, head, now) {
  const reviewed = Math.max(
    0,
    ...(pull.reviews?.nodes ?? [])
      .filter(({ author, commit }) => fromBot(author) && commit?.oid === head)
      .map(({ submittedAt }) => date(submittedAt))
      .filter((stamp) => Number.isFinite(stamp) && stamp <= now),
  );
  let until = 0;
  for (const { author, body, updatedAt } of pull.comments?.nodes ?? []) {
    if (!fromBot(author) || typeof body !== "string") continue;
    const stamp = date(updatedAt);
    if (
      !Number.isFinite(stamp) ||
      stamp > now ||
      stamp <= reviewed ||
      stamp <= now - limit
    )
      continue;
    const duration = body.includes(marker)
      ? /Please wait \*\*((?:\d{1,4}\s+(?:hours?|minutes?|seconds?)(?:\s*(?:,|and)\s*)?){1,3})\*\* before requesting another review\./i.exec(
          body,
        )
      : body.includes("<!-- coderabbit-ai-generated:v1 -->") &&
        /Review rate limited\. More included reviews will be available in (\d{1,4} (?:hours?|minutes?|seconds?))\./i.exec(
          body,
        );
    if (!duration) continue;
    const seconds = [
      ...duration[1].matchAll(/(\d+)\s+(hours?|minutes?|seconds?)/gi),
    ].reduce(
      (sum, [, n, unit]) =>
        sum + Number(n) * { h: 3600, m: 60, s: 1 }[unit[0].toLowerCase()],
      0,
    );
    until = Math.max(until, stamp + Math.min(limit, seconds * 1000));
  }
  return until > now ? until : null;
}

function readyRepairs(
  records,
  readPull,
  { now = Date.now, log = notice } = {},
) {
  return records.flatMap((record) => {
    const { pr, head, base, threadIds = [], ownerThreadIds = [] } = record;
    const ids = [...threadIds, ...ownerThreadIds];
    if (!Number.isSafeInteger(pr) || pr < 1)
      throw new Error("Invalid repair PR number");
    if (ids.length > 30) {
      log(
        `#${pr}: more than 30 scoped review threads; manual triage required.`,
      );
      return [];
    }
    const pull = readPull(pr, ids);
    if (!pull) {
      log(
        `#${pr}: GitHub feedback state unavailable; reevaluate on the next wake.`,
      );
      return [];
    }
    if (
      pull.state !== "OPEN" ||
      pull.isDraft !== false ||
      pull.isCrossRepository !== false ||
      pull.headRefOid !== head ||
      pull.baseRef?.target?.oid !== base
    ) {
      log(`#${pr}: scope changed; reevaluate on the next wake.`);
      return [];
    }
    const unresolved = new Set(
      (pull.reviewThreads ?? [])
        .filter(
          (thread) =>
            thread?.isResolved === false && thread.pullRequest?.id === pull.id,
        )
        .map(({ id }) => id),
    );
    const remaining = threadIds.filter((id) => unresolved.has(id));
    const ownerRemaining = ownerThreadIds.filter((id) => unresolved.has(id));
    if (
      !record.conflict &&
      !record.failed?.length &&
      !remaining.length &&
      !ownerRemaining.length
    ) {
      log(`#${pr}: no scoped repair remains.`);
      return [];
    }
    const until = cooldown(pull, head, typeof now === "function" ? now() : now);
    if (until) {
      log(
        `#${pr}: CodeRabbit cooldown until ${new Date(until).toISOString()}; no repair session started.`,
      );
      return [];
    }
    const reviewThreads = (pull.reviewThreads ?? []).flatMap((thread) => {
      if (!remaining.includes(thread?.id) || thread.pullRequest?.id !== pull.id)
        return [];
      const comment = thread.comments?.nodes?.[0];
      if (!fromBot(comment?.author)) return [];
      const { updatedAt, body } = comment;
      return [
        {
          id: thread.id,
          path: thread.path,
          line: thread.line ?? thread.originalLine,
          updatedAt,
          body: typeof body === "string" ? body.slice(0, 3500) : "",
        },
      ];
    });
    return [
      {
        ...record,
        threadIds: remaining,
        ownerThreadIds: ownerRemaining,
        ...(reviewThreads.length ? { reviewThreads } : {}),
      },
    ];
  });
}

function github(args) {
  return JSON.parse(
    execFileSync("gh", ["api", ...args], {
      encoding: "utf8",
      timeout: 20_000,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
}

function codeRabbitResolver(repository, read = github) {
  return ({ pr, commit, threads }) => {
    let count = 0;
    for (const scoped of threads) {
      if (!validReviewThread(scoped)) continue;
      const fields = ["-f", `thread=${scoped.id}`];
      const response = read([
        "graphql",
        "-f",
        `query=${verifyThread}`,
        ...fields,
      ]);
      if (response.errors?.length || !response.data)
        throw new Error("Unable to verify a CodeRabbit thread.");
      const node = response.data.node;
      const pull = node?.pullRequest;
      const comment = node?.comments?.nodes?.[0];
      if (
        node?.id !== scoped.id ||
        node.isResolved !== false ||
        pull?.number !== pr ||
        pull.state !== "OPEN" ||
        pull.isDraft !== false ||
        pull.isCrossRepository !== false ||
        pull.headRefOid !== commit ||
        pull.repository?.nameWithOwner !== repository ||
        !fromBot(comment?.author) ||
        comment.updatedAt !== scoped.updatedAt
      )
        continue;
      const result = read([
        "graphql",
        "-f",
        `query=${resolveThread}`,
        ...fields,
      ]);
      const thread = result.data?.resolveReviewThread?.thread;
      if (
        result.errors?.length ||
        thread?.id !== scoped.id ||
        thread.isResolved !== true
      )
        throw new Error("Unable to resolve a CodeRabbit thread.");
      count++;
    }
    return count;
  };
}

function readSnapshot(repository, pr, ids, read = github, clock = Date.now) {
  const [owner, repo] = repository.split("/");
  const since = new Date(clock() - limit).toISOString();
  const comments = [];
  // The per-issue endpoint filters on last update, including edits to older comments.
  for (let page = 1; page <= 8; page++) {
    const entries = read([
      "--method",
      "GET",
      `repos/${repository}/issues/${pr}/comments`,
      "-f",
      `since=${since}`,
      "-F",
      "per_page=25",
      "-F",
      `page=${page}`,
    ]);
    if (!Array.isArray(entries) || entries.length > 25) return null;
    for (const e of entries) {
      if (!e || !Number.isFinite(date(e.updated_at))) return null;
      comments.push({
        author: { __typename: e.user?.type, login: e.user?.login },
        updatedAt: e.updated_at,
        body: e.body,
      });
    }
    if (entries.length < 25) break;
    if (page === 8) return null; // Incomplete window: defer, never dispatch.
  }
  const result = read([
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `owner=${owner}`,
    "-f",
    `repo=${repo}`,
    "-F",
    `number=${pr}`,
    ...(ids.length
      ? ids.flatMap((id) => ["-F", `threads[]=${id}`])
      : ["-F", "threads[]"]),
  ]);
  const pull = result.data?.repository?.pullRequest;
  if (result.errors?.length || !pull?.id || !Array.isArray(result.data.nodes))
    return null;
  return {
    ...pull,
    comments: { nodes: comments },
    reviewThreads: result.data.nodes,
  };
}

function main([filename, output], repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !filename || !output)
    throw new Error("Missing repository or repair snapshot paths");
  const records = JSON.parse(readFileSync(filename, "utf8"));
  const ready = readyRepairs(records, (pr, ids) => {
    try {
      return readSnapshot(repository, pr, ids);
    } catch {
      // One unavailable snapshot shouldn't dispatch stale work or block other PRs.
      return null;
    }
  });
  writeFileSync(output, JSON.stringify(ready) + "\n");
}

if (require.main === module) {
  try {
    main(process.argv.slice(2), process.env.GITHUB_REPOSITORY);
  } catch {
    console.error("Unable to verify repair feedback snapshots.");
    process.exitCode = 1;
  }
}

module.exports = { codeRabbitResolver, cooldown, readyRepairs, readSnapshot };
