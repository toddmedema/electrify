const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");

const bot = /^coderabbitai(?:\[bot\])?$/i;
const marker =
  "<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->";
const limit = 60 * 60 * 1000;
const query = `query($owner:String!,$repo:String!,$number:Int!,$threads:[ID!]!) {
  repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
    id state isDraft isCrossRepository headRefOid
    baseRef { target { oid } }
    comments(first:25,orderBy:{field:UPDATED_AT,direction:DESC}) {
      nodes { author { __typename login } updatedAt body }
    }
    reviews(last:12,author:"coderabbitai",states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED]) {
      nodes { author { __typename login } submittedAt commit { oid } }
    }
  } }
  nodes(ids:$threads) { ... on PullRequestReviewThread {
    id isResolved pullRequest { id }
  } }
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
    if (!fromBot(author) || typeof body !== "string" || !body.includes(marker))
      continue;
    const stamp = date(updatedAt);
    if (
      !Number.isFinite(stamp) ||
      stamp > now ||
      stamp <= reviewed ||
      stamp <= now - limit
    )
      continue;
    const duration =
      /Please wait \*\*((?:\d{1,4}\s+(?:hours?|minutes?|seconds?)(?:\s*(?:,|and)\s*)?){1,3})\*\* before requesting another review\./i.exec(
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
  { now = Date.now(), log = notice } = {},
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
    const until = cooldown(pull, head, now);
    if (until) {
      log(
        `#${pr}: CodeRabbit cooldown until ${new Date(until).toISOString()}; no repair session started.`,
      );
      return [];
    }
    return [
      { ...record, threadIds: remaining, ownerThreadIds: ownerRemaining },
    ];
  });
}

function main([filename, output], repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !filename || !output)
    throw new Error("Missing repository or repair snapshot paths");
  const [owner, repo] = repository.split("/");
  const records = JSON.parse(readFileSync(filename, "utf8"));
  const ready = readyRepairs(records, (pr, ids) => {
    try {
      const result = JSON.parse(
        execFileSync(
          "gh",
          [
            "api",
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
          ],
          {
            encoding: "utf8",
            timeout: 20_000,
            maxBuffer: 4 * 1024 * 1024,
            stdio: ["ignore", "pipe", "ignore"],
          },
        ),
      );
      const pull = result.data?.repository?.pullRequest;
      if (
        result.errors?.length ||
        !pull?.id ||
        !Array.isArray(result.data.nodes)
      )
        return null;
      return { ...pull, reviewThreads: result.data.nodes };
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

module.exports = { cooldown, readyRepairs };
