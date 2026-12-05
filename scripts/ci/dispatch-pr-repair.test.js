const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  dispatchRepair,
  openaiRequest,
  pinnedTriage,
} = require("./dispatch-pr-repair");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { dispatchState } = require("./pr-repair-state");

const safetyHelper = {
  type: "inline",
  path: "/workspace/pr-repair-safety.cjs",
  data: "dGVzdA==",
};

const triageHelper = {
  type: "inline",
  path: "/workspace/pr-repair-triage/failures.cjs",
  data: "dGVzdA==",
};
const trustedRevision = "7".repeat(40);

function mockGitState() {
  const commits = new Map();
  const refs = new Map();
  const tree = "f".repeat(40);
  const anchor = "e".repeat(40);
  commits.set(anchor, { tree: { sha: tree } });
  const state = dispatchState(async (method, path, body) => {
    if (method === "GET" && path.startsWith("ref/"))
      return refs.get(`refs/${path.slice(4)}`) ?? null;
    if (method === "GET" && path.startsWith("commits/"))
      return commits.get(path.slice(8));
    if (method === "POST" && path === "commits") {
      const sha = (commits.size + 256).toString(16).padStart(40, "0");
      commits.set(sha, {
        ...body,
        tree: { sha: body.tree },
      });
      return { sha };
    }
    if (method === "POST" && path === "refs") {
      if (refs.has(body.ref)) throw new Error("Ref already exists");
      const ref = { ref: body.ref, object: { sha: body.sha } };
      refs.set(ref.ref, ref);
      return ref;
    }
    if (method === "PATCH" && path.startsWith("refs/")) {
      const previous = refs.get(path);
      assert.equal(body.force, false);
      if (commits.get(body.sha).parents[0] !== previous.object.sha)
        throw new Error("Not a fast-forward");
      const ref = { ref: path, object: { sha: body.sha } };
      refs.set(path, ref);
      return ref;
    }
    assert.fail(`Unexpected state request: ${method} ${path}`);
  }, anchor);
  return state;
}

const record = {
  pr: 27,
  head: "a".repeat(40),
  base: "b".repeat(40),
  conflict: false,
  failed: ["check", "CPU tests and static checks"],
  threadIds: [],
};
const savedTools = [
  { type: "web_search" },
  {
    type: "mcp",
    server_label: "github",
    allowed_tools: ["pull_request_read", "merge_pull_request"],
  },
];

function fixture({
  checkpoint,
  status = "completed",
  bundle,
  sessions = [],
  loseFirstResponse = false,
} = {}) {
  const posts = [];
  const logs = [];
  const state = mockGitState();
  const created = new Map();
  const request = async (route, options) => {
    const url = new URL(route, "https://api.openai.com");
    switch (url.pathname) {
      case "/agents/agent_test":
        return { tools: savedTools };
      case "/agents/sessions":
        if (options?.body) {
          posts.push(options);
          const id = `sess_test${posts.length}`;
          created.set(id, {
            id,
            status: "in_progress",
            metadata: options.body.metadata,
          });
          if (loseFirstResponse && posts.length === 1)
            throw new Error("Response lost after success");
          return { id };
        }
        return {
          data: sessions.filter(
            ({ metadata }) =>
              metadata.pr === url.searchParams.get("metadata[pr]"),
          ),
        };
      case "/agents/sessions/sess_test1/turns":
        return { data: [{ id: "turn_test", status }] };
      case "/agents/sessions/sess_test1/turns/turn_test/items":
        return {
          data: checkpoint
            ? [
                {
                  type: "message",
                  role: "assistant",
                  phase: "final_answer",
                  status: "completed",
                  content: [
                    { type: "output_text", text: JSON.stringify(checkpoint) },
                  ],
                },
              ]
            : [],
        };
      case "/agents/sessions/sess_test1/artifacts":
        return {
          data: bundle
            ? [
                {
                  id: "artifact_test",
                  path: "/workspace/outputs/pr-repair.bundle",
                  size_bytes: bundle.length,
                  turn_id: "turn_test",
                },
              ]
            : [],
        };
      case "/agents/sessions/sess_test1/artifacts/artifact_test/content":
        assert.equal(options.binary, true);
        return bundle;
      default: {
        const id = /^\/agents\/sessions\/(sess_test\d+)$/.exec(
          url.pathname,
        )?.[1];
        if (id) {
          const session =
            sessions.find((entry) => entry.id === id) ?? created.get(id);
          if (!session) throw new Error(`Session ${id} was not found`);
          return session;
        }
        assert.fail(`Unexpected API request: ${route}`);
      }
    }
  };
  const dispatch = (options) =>
    dispatchRepair({
      request,
      state,
      safetyHelper,
      triageHelper,
      trustedRevision,
      repository: "toddmedema/electrify",
      agentId: "agent_test",
      templateId: "template_test",
      vaultIds: ["vault_test"],
      instructions: "Repair one pull request.",
      records: [record],
      log: (line) => logs.push(line),
      ...options,
    });
  return { dispatch, posts, logs, sessions, state, created };
}

test("separate sessions for separate PRs with a single agent for routine repairs", async () => {
  const { dispatch, posts } = fixture();
  await dispatch({ records: [record, { ...record, pr: 28, conflict: true }] });
  assert.equal(posts.length, 2);
  const [routine, complex] = posts.map(({ body }) => body);
  assert.deepEqual(routine.agent.multi_agent, { enabled: false });
  assert.deepEqual(complex.agent.multi_agent, {
    enabled: true,
    max_concurrent_subagents: 1,
  });
  assert.deepEqual(routine.agent.tools, [
    {
      type: "mcp",
      server_label: "github",
      allowed_tools: ["pull_request_read"],
    },
  ]);
  assert.deepEqual(routine.environment, {
    type: "openai_hosted",
    environment_template_id: "template_test",
    files: [safetyHelper, triageHelper],
  });
  assert.deepEqual(routine.vault_ids, ["vault_test"]);
  assert.deepEqual(JSON.parse(routine.input).failed, [
    "CPU tests and static checks",
  ]);
  assert.equal(JSON.parse(routine.input).pr, 27);
  assert.equal(JSON.parse(complex.input).pr, 28);
  assert.notEqual(posts[0].key, posts[1].key);
});

test("dispatch skips unchanged snapshots and reads the compact checkpoint when the head changes", async () => {
  const checkpoint = {
    status: "blocked",
    commit: null,
    summary: "Runner timed out.",
  };
  const { dispatch, posts, sessions } = fixture({ checkpoint });
  await dispatch({ runId: "10" });
  await dispatch({ runId: "11" });
  assert.equal(
    posts.length,
    1,
    "no POST while the first session is not indexed",
  );
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({ records: [{ ...record, base: "c".repeat(40) }] });
  assert.equal(
    posts.length,
    1,
    "moving the base alone need not requeue a failed CI check",
  );
  await dispatch({ records: [{ ...record, head: "d".repeat(40) }] });
  assert.equal(posts.length, 2);
  const input = JSON.parse(posts[1].body.input);
  assert.equal(input.headAttempt, 1);
  assert.equal(input.prAttempt, 2);
  assert.deepEqual(input.prior, {
    head: record.head,
    base: record.base,
    ...checkpoint,
  });
});

test("reconsiders a skipped snapshot when the target base has changed", async () => {
  const { dispatch, posts, sessions } = fixture({
    checkpoint: { status: "skipped", commit: null, summary: "Base moved" },
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch();
  assert.equal(posts.length, 1);
  const base = "c".repeat(40);
  await dispatch({ records: [{ ...record, base }] });
  assert.equal(posts.length, 2);
  assert.equal(JSON.parse(posts[1].body.input).base, base);
});

test("keeps a PR locked during provisioning, even when the head changes", async () => {
  const { dispatch, posts, sessions } = fixture({ status: "queued" });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({
    records: [{ ...record, head: "d".repeat(40) }],
    force: true,
  });
  assert.equal(posts.length, 1);
});

test("a changed snapshot and force cannot outrun an empty filtered list", async () => {
  const { dispatch, posts, created } = fixture();
  await dispatch();
  await dispatch({
    force: true,
    records: [
      {
        ...record,
        head: "d".repeat(40),
        failed: ["Build"],
        threadIds: ["PRRT_new"],
      },
    ],
  });
  assert.equal(posts.length, 1);
  created.get("sess_test1").status = "idle";
  await dispatch({
    records: [
      {
        ...record,
        head: "d".repeat(40),
        failed: ["Build"],
        threadIds: ["PRRT_new"],
      },
    ],
  });
  assert.equal(
    posts.length,
    2,
    "directly verified completion permits the next attempt",
  );
  assert.equal(JSON.parse(posts[1].body.input).prAttempt, 2);
});

test("a lost session creation response keeps the reservation until a matching receipt appears", async () => {
  const { dispatch, posts, logs, sessions, created } = fixture({
    loseFirstResponse: true,
  });
  await assert.rejects(dispatch(), /Response lost/);
  const changed = [{ ...record, failed: ["Build"], threadIds: ["PRRT_new"] }];
  await dispatch({ force: true, records: changed });
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /unconfirmed/);

  // Reconcile a matching ID once it is visible; visibility alone doesn't mean it finished.
  const entry = created.get("sess_test1");
  sessions.push(entry);
  await dispatch({ records: changed });
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /still active/);

  sessions.length = 0;
  entry.status = "idle";
  await dispatch({ records: changed });
  assert.equal(posts.length, 2);
});

test("a missing recorded session blocks its own PR and lets the next PR dispatch", async () => {
  const { created, dispatch, posts, state } = fixture();
  await dispatch();
  created.delete("sess_test1");

  await assert.rejects(
    dispatch({ records: [record, { ...record, pr: 28 }], force: true }),
    /#27/,
  );
  assert.deepEqual((await state.read(27)).sessions, ["sess_test1"]);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.metadata.pr, "28");
});

test("an abandoned pre-POST claim never expires or starts a new session automatically", async () => {
  const { dispatch, posts, state, logs } = fixture();
  await state.write(27, await state.read(27), {
    pending: "705acd17-3ec0-4c61-80d3-4a7dc01dbccc",
    sessions: [],
  });
  await dispatch({ force: true, records: [{ ...record, conflict: true }] });
  assert.equal(posts.length, 0);
  assert.match(logs.at(-1), /unconfirmed/);
});

test("only one racing wake can reserve a PR, both initially and after completion", async () => {
  const { dispatch, posts, created } = fixture();
  const race = async (a, b) => {
    const outcomes = await Promise.allSettled([
      dispatch({ records: [a] }),
      dispatch({ records: [b] }),
    ]);
    assert.equal(
      outcomes.filter(({ status }) => status === "fulfilled").length,
      1,
    );
  };
  await race(record, { ...record, failed: ["Build"] });
  assert.equal(posts.length, 1);
  created.get("sess_test1").status = "idle";
  await race(
    { ...record, head: "c".repeat(40) },
    { ...record, head: "d".repeat(40) },
  );
  assert.equal(posts.length, 2);
});

test("retry delivers a verified candidate from an artifact without adding it to model input", async () => {
  const commit = "c".repeat(40);
  const bundle = Buffer.from("bundle bytes");
  const { dispatch, posts, sessions } = fixture({
    checkpoint: { status: "validated", commit, summary: "Push denied." },
    bundle,
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch();
  const retry = posts[1].body;
  assert.equal(JSON.parse(retry.input).resumeCommit, commit);
  assert.equal(JSON.parse(retry.input).headAttempt, 2);
  assert.deepEqual(retry.environment.files, [
    safetyHelper,
    {
      type: "inline",
      path: "/workspace/pr-repair.bundle",
      data: bundle.toString("base64"),
    },
  ]);
  assert.ok(!retry.input.includes(bundle.toString("base64")));
  assert.notEqual(posts[0].key, posts[1].key);
  sessions.unshift({
    id: "sess_test2",
    status: "failed",
    metadata: retry.metadata,
  });
  await dispatch({ force: true });
  assert.equal(posts.length, 2, "manual runs respect the per-head limit");
});

test("missing validated bundle does not cause the model to redo the repair", async () => {
  const { dispatch, posts, logs, sessions } = fixture({
    checkpoint: { status: "validated", commit: "c".repeat(40) },
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({ force: true });
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /no usable bundle/);
});

test("owner threads stay scoped IDs and distinguish a new repair snapshot", async () => {
  const { dispatch, posts, created } = fixture();
  await dispatch();
  assert.equal(
    JSON.parse(posts[0].body.input).trustedRevision,
    trustedRevision,
  );
  created.get("sess_test1").status = "idle";
  await dispatch({
    records: [
      { ...record, ownerThreadIds: ["PRRT_Owner"], threadIds: ["PRRT_Bot"] },
    ],
  });
  const message = JSON.parse(posts[1].body.input);
  assert.deepEqual(message.ownerThreadIds, ["PRRT_Owner"]);
  assert.deepEqual(message.threadIds, ["PRRT_Bot"]);
  assert.notEqual(posts[0].body.metadata.key, posts[1].body.metadata.key);
  await assert.rejects(
    dispatch({
      records: [
        {
          ...record,
          ownerThreadIds: Array.from({ length: 31 }, (_, i) => `PRRT_${i}`),
        },
      ],
    }),
    /Invalid repair record/,
  );
  assert.equal(posts.length, 2);
});

test(
  "pinned triage runs the Git blob, not the feature file or npm script",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "trusted-triage-"));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: tmp,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    const program = path.join(tmp, "scripts/ci/failures.js");
    fs.mkdirSync(path.dirname(program), { recursive: true });
    fs.copyFileSync(path.join(__dirname, "failures.js"), program);
    git("init", "-b", "master");
    git("add", "scripts/ci/failures.js");
    git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "trusted",
    );
    const revision = git("rev-parse", "HEAD");
    const source = {
      root: tmp,
      revision,
      ref: "refs/heads/master",
      branch: "master",
    };
    fs.writeFileSync(
      program,
      'throw new Error("feature branch override executed");',
    );
    fs.writeFileSync(
      path.join(tmp, "package.json"),
      JSON.stringify({ scripts: { "ci:failures": "exit 77" } }),
    );
    const file = pinnedTriage(source);
    assert.equal(file.path, triageHelper.path);
    assert.throws(
      () => pinnedTriage({ ...source, ref: "refs/heads/Master" }),
      /pinned default branch/,
    );
    assert.throws(
      () => pinnedTriage({ ...source, revision: "1".repeat(40) }),
      /not at the pinned revision/,
    );
    const entry = path.join(tmp, "outside-feature", "failures.cjs");
    fs.mkdirSync(path.dirname(entry));
    fs.writeFileSync(entry, Buffer.from(file.data, "base64"));
    const head = "a".repeat(40);
    const other = "b".repeat(40);
    const gh = path.join(tmp, "gh");
    fs.writeFileSync(
      gh,
      [
        "#!/bin/sh",
        'case "$1 $2" in',
        `"pr view") echo '{"state":"OPEN","isDraft":false,"isCrossRepository":false,"headRefName":"fix/pr","headRefOid":"${head}"}' ;;`,
        `"api --method") case "$*" in *"head_sha=${head} -f branch=fix/pr"*) echo '{"workflow_runs":[{"id":55,"event":"pull_request","head_sha":"${head}","pull_requests":[{"number":17,"head":{"sha":"${head}"}}]}]}' ;; *) exit 43 ;; esac ;;`,
        '"run view") echo "$MOCK_RUN_JSON" ;;',
        "*) exit 44 ;;",
        "esac",
      ].join("\n"),
      { mode: 0o700 },
    );
    const run = (sha) =>
      spawnSync(process.execPath, [entry, "--snapshot", "17", head], {
        cwd: tmp,
        env: {
          PATH: `${tmp}:${process.env.PATH}`,
          GH_REPO: "toddmedema/electrify",
          MOCK_RUN_JSON: JSON.stringify({
            headSha: sha,
            headBranch: "fix/pr",
            attempt: 1,
            status: "completed",
            conclusion: "success",
            url: "https://example.invalid/run/55",
          }),
        },
        encoding: "utf8",
      });
    const ok = run(head);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Test Code run 55/);
    const wrong = run(other);
    assert.equal(wrong.status, 3);
    assert.equal(wrong.stdout, "");
    assert.match(wrong.stderr, /does not match the supplied PR head/);
  },
);

test("connection tests use a tool-free disposable session with no repair metadata", async () => {
  const { dispatch, posts, sessions } = fixture();
  await dispatch({ ping: true, runId: "8" });
  assert.equal(sessions.length, 0);
  assert.deepEqual(posts[0].body.environment, { type: "none" });
  assert.deepEqual(posts[0].body.agent.tools, []);
  assert.equal(posts[0].body.metadata, undefined);
  assert.equal(posts[0].body.vault_ids, undefined);
});

test("failed API responses omit response text and oversized artifacts are rejected", async () => {
  const failure = openaiRequest(
    "private-key",
    async () => new Response("request echoed", { status: 401 }),
  );
  await assert.rejects(() => failure("/agents/sessions?metadata=test"), {
    message: "OpenAI 401 for /agents/sessions",
  });
  const oversized = openaiRequest(
    "private-key",
    async () => new Response(new Uint8Array(1024 * 1024 + 1)),
  );
  await assert.rejects(
    () => oversized("/bundle", { binary: true }),
    /exceeds 1 MiB/,
  );
});
