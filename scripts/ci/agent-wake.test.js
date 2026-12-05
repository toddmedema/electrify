// Behavior of the wake workflow's digest: when a PR counts as running, settling, actionable or already
// sent. The jq programs and the pagination helper live in the workflow's "Build digest" step, so these
// tests pull them out of the real file and run them on sample PR data. They need jq (preinstalled on
// GitHub's Ubuntu runners) and bash.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("yaml");

const workflow = parse(
  fs.readFileSync(".github/workflows/agent-wake.yml", "utf8"),
);
const script = workflow.jobs.wake.steps.find((s) => s.id === "digest").run;

const hasJq = spawnSync("jq", ["--version"]).status === 0;
const hasBash = process.platform !== "win32";
const inCI = Boolean(process.env.CI);
const needs = (ok, what) => (ok || inCI ? false : `${what} is not installed`);
const skipJq = needs(hasJq, "jq");
const skipBash = needs(hasJq && hasBash, "jq and bash");

// The text of `read -r -d '' NAME <<'JQ'` in the digest step.
const program = (name) => {
  const found = script.match(
    new RegExp(
      `read -r -d '' ${name} <<'JQ' \\|\\| true\\n([\\s\\S]*?)\\nJQ\\n`,
    ),
  );
  assert.ok(found, `the digest step defines ${name}`);
  return found[1];
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-wake-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const jq = (filter, input, args = []) => {
  const run = spawnSync("jq", ["-c", ...args, filter], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
const jqJson = (filter, input, args = []) =>
  JSON.parse(jq(filter, input, args));

const env = workflow.env;
// The same thresholds the workflow passes to jq.
const records = (prs) =>
  jqJson(
    program("RECORDS"),
    prs,
    Object.entries({
      bot_login: env.BOT_LOGIN,
      bot_check: env.BOT_CHECK,
      bot_wait: env.BOT_CHECK_WAIT_S,
      ci_stuck: env.CI_STUCK_AFTER_S,
      self_check: env.SELF_CHECK,
    }).flatMap(([name, value]) => ["--arg", name, value]),
  );

const HOUR = 3600;
const ago = (seconds) =>
  new Date(Date.now() - seconds * 1000).toISOString().replace(/\.\d+Z$/, "Z");
const check = (name, status, conclusion, startedAt, suiteCreatedAt) => ({
  __typename: "CheckRun",
  name,
  status,
  conclusion,
  startedAt,
  checkSuite: suiteCreatedAt ? { createdAt: suiteCreatedAt } : null,
});
const queued = (suiteCreatedAt) =>
  check("build", "QUEUED", null, null, suiteCreatedAt);
const running = (startedAt) =>
  check("build", "IN_PROGRESS", null, startedAt, startedAt);
const failedCheck = (name) =>
  check(name, "COMPLETED", "FAILURE", ago(600), ago(600));
const passed = () => check("build", "COMPLETED", "SUCCESS", ago(600), ago(600));
const pr = (
  number,
  { contexts = [], mergeable = "MERGEABLE", threads = 0 },
) => ({
  number,
  headRefOid: String(number).padEnd(40, "a"),
  baseRefOid: "b".repeat(40),
  mergeable,
  reviewThreads: {
    nodes: Array.from({ length: threads }, (_, index) => ({
      id: `PRRT_${index}`,
      isResolved: false,
      comments: { nodes: [{ author: { login: "coderabbitai" } }] },
    })),
  },
  commits: {
    nodes: [
      { commit: { statusCheckRollup: { contexts: { nodes: contexts } } } },
    ],
  },
});
const only = (list) => {
  assert.equal(list.length, 1);
  return list[0];
};

test(
  "scoped repairs get full SHAs and feedback IDs after CI settles",
  { skip: skipJq },
  () => {
    const snapshot = { mergeable: "CONFLICTING", threads: 1 };
    const entries = records([
      pr(1, { ...snapshot, contexts: [queued(ago(30))] }),
      pr(2, { ...snapshot, contexts: [passed()] }),
      pr(3, {
        ...snapshot,
        contexts: [check("CodeRabbit", "IN_PROGRESS", null, ago(30))],
      }),
      pr(4, { ...snapshot, mergeable: "UNKNOWN" }),
    ]);
    const entry = only(jqJson(program("SCOPED_ACTIONABLE"), entries));
    assert.equal(entry.pr, 2);
    assert.equal(entry.head, "2".padEnd(40, "a"));
    assert.equal(entry.base, "b".repeat(40));
    assert.deepEqual(entry.threadIds, ["PRRT_0"]);
  },
);

test(
  "a queued check holds the wake while it is recent and stops once it is stuck",
  { skip: skipJq },
  () => {
    const [recent, old, untimed, started, stale] = records([
      pr(1, { contexts: [queued(ago(10 * 60))] }),
      pr(2, { contexts: [queued(ago(7 * HOUR))] }),
      pr(3, { contexts: [queued(null)] }),
      pr(4, { contexts: [running(ago(60))] }),
      pr(5, { contexts: [running(ago(7 * HOUR))] }),
    ]);
    assert.equal(recent.running, 1, "queued with a recent suite is running");
    assert.equal(old.running, 0, "queued past the six hour limit is stuck");
    assert.equal(untimed.running, 0, "queued with no usable time is stuck");
    assert.equal(started.running, 1, "a recently started check is running");
    assert.equal(stale.running, 0, "a check running past the limit is stuck");
  },
);

test(
  "CodeRabbit's check and the job's own check never count as CI",
  { skip: skipJq },
  () => {
    const entry = only(
      records([
        pr(1, {
          contexts: [
            check("CodeRabbit", "IN_PROGRESS", null, ago(60), ago(60)),
            check("wake-repair-agent", "IN_PROGRESS", null, ago(60), ago(60)),
            passed(),
          ],
        }),
      ]),
    );
    assert.equal(entry.running, 0);
    assert.equal(entry.reviewing, 1);
  },
);

test(
  "unknown mergeability is awaited even while CI runs; a review only once CI is done",
  { skip: skipJq },
  () => {
    const settling = (prs) => jqJson(program("SETTLING"), records(prs));
    const reviewing = check(
      "CodeRabbit",
      "IN_PROGRESS",
      null,
      ago(60),
      ago(60),
    );
    assert.equal(
      settling([pr(1, { mergeable: "UNKNOWN", contexts: [running(ago(60))] })]),
      true,
      "a conflict could be hiding behind UNKNOWN",
    );
    assert.equal(
      settling([pr(1, { contexts: [running(ago(60))] })]),
      false,
      "known mergeability with CI running exits at once",
    );
    assert.equal(
      settling([pr(1, { contexts: [passed(), reviewing] })]),
      true,
      "CI is done and CodeRabbit is still reviewing",
    );
    assert.equal(
      settling([pr(1, { contexts: [running(ago(60)), reviewing] })]),
      false,
      "CI is still running, so the review is not the thing to wait for",
    );
    assert.equal(settling([pr(1, { contexts: [passed()] })]), false);
  },
);

test(
  "a conflict is reported while CI runs; failures and threads wait for it",
  { skip: skipJq },
  () => {
    const actionable = (prs) => jqJson(program("ACTIONABLE"), records(prs));
    const midCI = actionable([
      pr(1, {
        mergeable: "CONFLICTING",
        threads: 2,
        contexts: [running(ago(60)), failedCheck("lint")],
      }),
      pr(2, { threads: 1, contexts: [running(ago(60))] }),
      pr(3, { contexts: [running(ago(60)), failedCheck("lint")] }),
    ]);
    const only1 = only(midCI);
    assert.equal(only1.pr, 1, "only the conflicted PR is reported mid-CI");
    assert.deepEqual(
      [only1.conflict, only1.failed, only1.threads],
      [true, [], 0],
    );

    const done = actionable([
      pr(1, {
        mergeable: "CONFLICTING",
        threads: 2,
        contexts: [passed(), failedCheck("lint")],
      }),
      pr(2, { threads: 1, contexts: [passed()] }),
      pr(3, { contexts: [passed()] }),
    ]);
    assert.deepEqual(
      done.map((e) => [e.pr, e.conflict, e.failed, e.threads]),
      [
        [1, true, ["lint"], 2],
        [2, false, [], 1],
      ],
    );
  },
);

test(
  "an entry is news when its reported state changes, including once CI finishes",
  { skip: skipJq },
  () => {
    const keyed = (items, seen, force = "") => {
      const file = path.join(tmp, "seen.json");
      fs.writeFileSync(file, JSON.stringify(seen));
      return jqJson(program("KEYED"), items, [
        "--slurpfile",
        "seen",
        file,
        "--arg",
        "force",
        force,
      ]);
    };
    const actionable = (prs) => jqJson(program("ACTIONABLE"), records(prs));
    const conflicted = (contexts) =>
      actionable([pr(1, { mergeable: "CONFLICTING", threads: 2, contexts })]);

    const midCI = keyed(conflicted([running(ago(60))]), []);
    assert.equal(only(midCI).new, true);
    const seen = midCI.map((e) => e.key);

    assert.equal(
      only(keyed(conflicted([running(ago(30))]), seen)).new,
      false,
      "the same state is not sent twice",
    );
    assert.equal(
      only(keyed(conflicted([passed()]), seen)).new,
      true,
      "threads held back mid-CI are news once CI finishes",
    );
    assert.equal(
      only(keyed(conflicted([running(ago(30))]), seen, "true")).new,
      true,
      "a forced send repeats an unchanged state",
    );
  },
);

test(
  "the sent record keeps the newest 500 keys without duplicates",
  { skip: skipJq },
  () => {
    const seen = Array.from({ length: 500 }, (_, i) => `k${i}`);
    const kept = jqJson(
      program("REMEMBER"),
      [{ key: "fresh" }, { key: "k499" }],
      [
        "--slurpfile",
        "seen",
        (() => {
          const file = path.join(tmp, "full.json");
          fs.writeFileSync(file, JSON.stringify(seen));
          return file;
        })(),
      ],
    );
    assert.equal(kept.length, 500);
    assert.equal(kept[0], "k1", "the oldest key is dropped");
    assert.deepEqual(kept.slice(-2), ["k499", "fresh"]);
  },
);

test(
  "the message marks new entries and names every reason, and holds nothing run-specific",
  { skip: skipJq },
  () => {
    const message = jq(
      program("MESSAGE"),
      [
        {
          pr: 7,
          sha: "abc1234",
          failed: ["lint", "tests"],
          conflict: true,
          threads: 3,
          new: true,
        },
        {
          pr: 9,
          sha: "def5678",
          failed: [],
          conflict: true,
          threads: 0,
          new: false,
        },
      ],
      ["-r", "--arg", "repo", "owner/name"],
    );
    assert.equal(
      message,
      [
        "WAKE: open PRs in owner/name that need work. Handle only these, per your standing instructions. Entries marked [new] changed since the last wake.",
        "- #7 head abc1234 [new]: failing checks: lint; tests | merge conflict with base | 3 unresolved CodeRabbit thread(s)",
        "- #9 head def5678: merge conflict with base",
        "",
      ].join("\n"),
    );
  },
);

// Run the digest step's all_nodes helper against a stand-in for `gh` that serves one fixture page per call.
const paginate = (pages) => {
  const dir = fs.mkdtempSync(path.join(tmp, "pages-"));
  pages.forEach((page, i) =>
    fs.writeFileSync(path.join(dir, `page${i + 1}.json`), JSON.stringify(page)),
  );
  fs.writeFileSync(
    path.join(dir, "gh"),
    [
      "#!/bin/bash",
      `n=$(($(cat "${dir}/count" 2>/dev/null || echo 0) + 1))`,
      `echo $n > "${dir}/count"`,
      `echo "$*" >> "${dir}/calls"`,
      `cat "${dir}/page$n.json"`,
    ].join("\n"),
    { mode: 0o755 },
  );
  const helper = script.match(/all_nodes\(\) \{\n[\s\S]*?\n\}\n/)?.[0];
  assert.ok(helper, "the digest step defines all_nodes");
  const run = spawnSync(
    "bash",
    [
      "-c",
      `set -euo pipefail\nowner=o repo=r\n${helper}\nall_nodes 'query' '.data.items'`,
    ],
    {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        RUNNER_TEMP: dir,
      },
      encoding: "utf8",
    },
  );
  const calls = fs.existsSync(path.join(dir, "calls"))
    ? fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n")
    : [];
  return { ...run, calls };
};
const page = (nodes, hasNextPage, endCursor) => ({
  data: { items: { pageInfo: { hasNextPage, endCursor }, nodes } },
});

test(
  "pagination follows each cursor until the last page",
  { skip: skipBash },
  () => {
    const run = paginate([
      page([1, 2], true, "c1"),
      page([3], true, "c2"),
      page([4, 5], false, "c3"),
    ]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [1, 2, 3, 4, 5]);
    assert.equal(run.calls.length, 3);
    assert.ok(!run.calls[0].includes("after="));
    assert.ok(run.calls[1].includes("after=c1"));
    assert.ok(run.calls[2].includes("after=c2"));
  },
);

test(
  "pagination rejects a cursor that does not advance",
  { skip: skipBash },
  () => {
    const run = paginate([page([1], true, "c1"), page([2], true, "c1")]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /did not advance/);
    assert.equal(run.calls.length, 2, "stops instead of repeating the page");
  },
);

test("pagination rejects a missing cursor", { skip: skipBash }, () => {
  const run = paginate([page([1], true, null)]);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /did not advance/);
  assert.equal(run.calls.length, 1);
});

// Run the rerun step against a stand-in for `gh` that reports `openHeads` as the branch's open PR heads
// and serves `states` ("attempt status") to successive looks at the run.
const openedAfter = "2026-12-05T11:00:00Z";
const newPr = "2026-12-05T11:00:01Z";
const oldPr = "2026-12-05T10:59:59Z";

const rerun = (openHeads, states = ["2 completed"], extra = {}) => {
  const dir = fs.mkdtempSync(path.join(tmp, "rerun-"));
  fs.writeFileSync(path.join(dir, "states"), `${states.join("\n")}\n`);
  fs.writeFileSync(
    path.join(dir, "pulls"),
    JSON.stringify(
      openHeads.map((entry) => {
        const [sha, created_at] = Array.isArray(entry) ? entry : [entry, newPr];
        return { head: { sha }, created_at };
      }),
    ),
  );
  fs.writeFileSync(
    path.join(dir, "gh"),
    [
      "#!/bin/bash",
      `echo "$*" >> "${dir}/calls"`,
      'case "$*" in',
      `  *"/pulls "*) cat "${dir}/pulls" ;;`,
      `  *"/actions/runs/"*)
    head -n 1 "${dir}/states"
    sed '1d' "${dir}/states" > "${dir}/remaining-states"
    mv "${dir}/remaining-states" "${dir}/states"
    ;;`,
      "esac",
    ].join("\n"),
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(dir, "sleep"), "#!/bin/bash\n", { mode: 0o755 });
  const run = spawnSync("bash", ["-c", workflow.jobs.rerun.steps[0].run], {
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: "owner/name",
      GITHUB_STEP_SUMMARY: path.join(dir, "summary"),
      RUN_ID: "42",
      HEAD_SHA: "aaa",
      HEAD_BRANCH: "topic",
      PR_REPAIR_SCOPED_READY: "true",
      PR_REPAIR_OPENED_AFTER: openedAfter,
      ...extra,
    },
    encoding: "utf8",
  });
  const calls = fs.existsSync(path.join(dir, "calls"))
    ? fs.readFileSync(path.join(dir, "calls"), "utf8")
    : "";
  return {
    status: run.status,
    calls,
    looks: calls.match(/actions\/runs\/42/g)?.length ?? 0,
  };
};

test(
  "failed jobs are rerun only while a PR is still on that commit",
  { skip: skipBash },
  () => {
    assert.match(rerun(["aaa"]).calls, /^run rerun 42 --failed/m);
    assert.doesNotMatch(rerun(["bbb"]).calls, /run rerun/);
    assert.doesNotMatch(rerun([]).calls, /run rerun/);
  },
);

test(
  "the rerun job waits for the second attempt to finish",
  { skip: skipBash },
  () => {
    const states = ["1 completed", "2 queued", "2 in_progress", "2 completed"];
    const run = rerun(["aaa"], states);
    assert.equal(run.status, 0);
    assert.equal(run.looks, 4);
  },
);

test("new heads on old PRs do not rerun", { skip: skipBash }, () => {
  for (const timestamp of [oldPr, openedAfter, "invalid", null]) {
    const run = rerun([["aaa", timestamp]]);
    assert.equal(run.status, 0);
    assert.doesNotMatch(run.calls, /run rerun/);
  }
});

test(
  "paused or invalid rollout makes no rerun requests",
  { skip: skipBash },
  () => {
    assert.equal(rerun(["aaa"], [], { PR_REPAIR_SCOPED_READY: "" }).calls, "");
    for (const cutoff of ["", "yesterday", "2026-02-31T11:00:00Z"]) {
      const run = rerun(["aaa"], [], { PR_REPAIR_OPENED_AFTER: cutoff });
      assert.equal(run.status, 1);
      assert.equal(run.calls, "");
    }
  },
);

test(
  "a forced scoped digest excludes pre-handoff PRs even on new heads",
  { skip: skipBash },
  () => {
    const dir = fs.mkdtempSync(path.join(tmp, "rollout-"));
    const creates = [oldPr, openedAfter, newPr, "bad", null];
    const nodes = creates.map((createdAt, index) => ({
      ...pr(index + 1, { contexts: [failedCheck("build")] }),
      createdAt,
      isCrossRepository: false,
      isDraft: false,
    }));
    fs.writeFileSync(
      path.join(dir, "response.json"),
      JSON.stringify({
        data: {
          repository: {
            pullRequests: { pageInfo: { hasNextPage: false }, nodes },
          },
        },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "gh"),
      '#!/bin/bash\ntouch "$RUNNER_TEMP/queried"\ncat "$RUNNER_TEMP/response.json"\n',
      { mode: 0o755 },
    );
    const runDigest = (cutoff) => {
      fs.rmSync(path.join(dir, "queried"), { force: true });
      fs.rmSync(path.join(dir, "actionable.json"), { force: true });
      return spawnSync("bash", ["-c", script], {
        env: {
          ...process.env,
          ...Object.fromEntries(
            Object.entries(env).filter(([, v]) => !v.includes("${{")),
          ),
          GITHUB_REPOSITORY: "owner/name",
          RUNNER_TEMP: dir,
          PATH: `${dir}:${process.env.PATH}`,
          SCOPED: "true",
          PING: "false",
          FORCE: "true",
          PR_REPAIR_OPENED_AFTER: cutoff,
        },
        encoding: "utf8",
      });
    };
    const valid = runDigest(openedAfter);
    assert.equal(valid.status, 0, valid.stderr);
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(path.join(dir, "actionable.json"), "utf8"),
      ).map(({ pr: number }) => number),
      [3],
    );
    for (const cutoff of ["", "bad"]) {
      assert.equal(runDigest(cutoff).status, 1);
      assert.equal(fs.existsSync(path.join(dir, "queried")), false);
      assert.equal(fs.existsSync(path.join(dir, "actionable.json")), false);
    }
  },
);

test("only a first failure on a pull request is rerun", () => {
  const condition = workflow.jobs.rerun.if;
  assert.match(condition, /workflow_run\.event == 'pull_request'/);
  assert.match(condition, /workflow_run\.conclusion == 'failure'/);
  assert.match(condition, /workflow_run\.run_attempt == 1/);
  assert.match(condition, /head_repository\.full_name == github\.repository/);
  assert.equal(workflow.jobs.wake.needs, "rerun");
  assert.match(workflow.jobs.wake.if, /^!cancelled\(\)/);
});

test(
  "a paused scoped wake succeeds without selecting an agent",
  { skip: needs(hasBash, "bash") },
  () => {
    const step = workflow.jobs.wake.steps.find(({ id }) => id === "mode");
    const output = path.join(tmp, "mode-output");
    const run = (extra = {}) => {
      fs.writeFileSync(output, "");
      const result = spawnSync("bash", ["-c", step.run], {
        env: {
          ...process.env,
          DEFAULT_BRANCH: "master",
          GITHUB_EVENT_NAME: "workflow_dispatch",
          GITHUB_REF: "refs/heads/master",
          GITHUB_OUTPUT: output,
          SESSION_ID: "sess_fixture",
          PR_REPAIR_AGENT_ID: "agent_fixture",
          PR_REPAIR_ENVIRONMENT_TEMPLATE_ID: "template_fixture",
          PR_REPAIR_VAULT_IDS: "vault_fixture",
          PR_REPAIR_SCOPED_READY: "",
          PING: "false",
          ...extra,
        },
        encoding: "utf8",
      });
      return { ...result, mode: fs.readFileSync(output, "utf8").trim() };
    };
    for (const event of ["workflow_run", "workflow_dispatch"]) {
      const paused = run({ GITHUB_EVENT_NAME: event });
      assert.equal(paused.status, 0, event);
      assert.equal(paused.mode, "paused=true", event);
      assert.match(paused.stdout, /PR-scoped repair is paused/);
    }
    const misconfigured = run({ PR_REPAIR_VAULT_IDS: "" });
    assert.equal(misconfigured.status, 1);
    assert.equal(misconfigured.mode, "");
    assert.equal(run({ PING: "true" }).mode, "scoped=true");
    assert.equal(run({ PR_REPAIR_SCOPED_READY: "true" }).mode, "scoped=true");
    for (const ref of ["refs/tags/master", "refs/heads/Master"]) {
      const rejected = run({ GITHUB_REF: ref, PING: "true" });
      assert.equal(rejected.status, 1, ref);
      assert.equal(rejected.mode, "", ref);
    }
    assert.equal(
      run({
        PR_REPAIR_AGENT_ID: "",
        PR_REPAIR_ENVIRONMENT_TEMPLATE_ID: "",
        PR_REPAIR_VAULT_IDS: "",
        PR_REPAIR_SCOPED_READY: "true",
      }).mode,
      "scoped=false",
    );
    assert.equal(workflow.jobs.wake.permissions.contents, "write");
    assert.equal(workflow.jobs.rerun.permissions.contents, undefined);
    assert.equal(workflow.permissions.contents, "read");
  },
);
