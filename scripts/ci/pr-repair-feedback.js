const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");

const bot = /^coderabbitai(?:\[bot\])?$/i;
const marker =
  "<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->";
const limit = 60 * 60 * 1000;
const query = `query($owner:String!,$repo:String!,$number:Int!) {
  repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
    state isDraft isCrossRepository headRefOid baseRefOid
    comments(last:12) { nodes { author { __typename login } updatedAt body } }
    reviews(last:12) { nodes { author { __typename login } submittedAt commit { oid } } }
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
      .filter(Number.isFinite),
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
  return records.filter(({ pr, head, base }) => {
    if (!Number.isSafeInteger(pr) || pr < 1)
      throw new Error("Invalid repair PR number");
    const pull = readPull(pr);
    if (
      !pull ||
      pull.state !== "OPEN" ||
      pull.isDraft ||
      pull.isCrossRepository ||
      pull.headRefOid !== head ||
      pull.baseRefOid !== base
    ) {
      log(`#${pr}: scope changed; reevaluate on the next wake.`);
      return false;
    }
    const until = cooldown(pull, head, now);
    if (!until) return true;
    log(
      `#${pr}: CodeRabbit cooldown until ${new Date(until).toISOString()}; no repair session started.`,
    );
    return false;
  });
}

function main([filename, output], repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !filename || !output)
    throw new Error("Missing repository or repair snapshot paths");
  const [owner, repo] = repository.split("/");
  const records = JSON.parse(readFileSync(filename, "utf8"));
  const ready = readyRepairs(records, (pr) => {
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
          ],
          {
            encoding: "utf8",
            timeout: 20_000,
            stdio: ["ignore", "pipe", "ignore"],
          },
        ),
      );
      if (result.errors?.length || !result.data?.repository) throw new Error();
      return result.data.repository.pullRequest;
    } catch {
      // One unavailable snapshot shouldn't dispatch stale work or block other PRs.
      notice(`#${pr}: GitHub feedback state unavailable.`);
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
