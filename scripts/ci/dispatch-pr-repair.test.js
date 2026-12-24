const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ciEvidenceReader,
  dispatchRepair,
  openaiRequest,
} = require("./dispatch-pr-repair");
const { dispatchState } = require("./pr-repair-state");
const { repairAuthorization } = require("./pr-repair-authorization");
const {
  delivery,
  githubPullRequest,
  RepairBaseGoneError,
} = require("./pr-repair-delivery");
const { ciBaselineReader } = require("./pr-repair-evidence");

const safetyHelper = {
  type: "inline",
  path: "/workspace/pr-repair-safety.cjs",
  data: "dGVzdA==",
};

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
const validationHelper = {
  ...safetyHelper,
  path: "/workspace/pr-repair-runner.cjs",
};
const savedTools = [
  { type: "web_search" },
  {
    type: "mcp",
    server_label: "github",
    allowed_tools: [
      "pull_request_read",
      "merge_pull_request",
      "add_issue_comment",
    ],
  },
];

function fixture({
  checkpoint,
  status = "completed",
  bundle,
  sessions = [],
  loseFirstResponse = false,
  rejectFirstResponse,
  createdStatus = "in_progress",
} = {}) {
  const posts = [];
  const logs = [];
  const requests = [];
  const deliveries = [];
  const state = mockGitState();
  const created = new Map();
  const request = async (route, options) => {
    const url = new URL(route, "https://api.openai.com");
    requests.push(url.pathname);
    switch (url.pathname) {
      case "/agents/agent_test":
        return { tools: savedTools };
      case "/agents/sessions":
        if (options?.body) {
          posts.push(options);
          if (rejectFirstResponse && posts.length === 1) {
            const rejected = openaiRequest(
              "test-key",
              async () => new Response(null, { status: rejectFirstResponse }),
            );
            return rejected(route, options);
          }
          const id = `sess_test${posts.length}`;
          const session = {
            id,
            status: createdStatus,
            created_at: Math.floor(Date.now() / 1000),
            metadata: options.body.metadata,
          };
          created.set(id, session);
          if (loseFirstResponse && posts.length === 1)
            throw new Error("Response lost after success");
          return { ...session };
        }
        return {
          data: url.searchParams.has("metadata[sharedBase]")
            ? [
                ...new Map([
                  ...created,
                  ...sessions.map((session) => [session.id, session]),
                ]).values(),
              ].filter(
                ({ metadata }) =>
                  metadata.sharedBase ===
                  url.searchParams.get("metadata[sharedBase]"),
              )
            : sessions.filter(
                ({ metadata }) =>
                  metadata.pr === url.searchParams.get("metadata[pr]"),
              ),
        };
      case "/agents/sessions/sess_test1/turns":
      case "/agents/sessions/sess_test2/turns":
        return { data: [{ id: "turn_test", status }] };
      case "/agents/sessions/sess_test1/turns/turn_test/items":
      case "/agents/sessions/sess_test2/turns/turn_test/items":
        return {
          data: checkpoint
            ? [
                {
                  type: "message",
                  role: "assistant",
                  phase: "final_answer",
                  status: "completed",
                  content: [
                    {
                      type: "output_text",
                      text: JSON.stringify(
                        typeof checkpoint === "function"
                          ? checkpoint(url.pathname)
                          : checkpoint,
                      ),
                    },
                  ],
                },
              ]
            : [],
        };
      case "/agents/sessions/sess_test2/artifacts":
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
      case "/agents/sessions/sess_test2/artifacts/artifact_test/content":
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
      validationHelper,
      repository: "toddmedema/electrify",
      agentId: "agent_test",
      templateId: "template_test",
      deliver: async (candidate) => {
        deliveries.push(candidate);
        return candidate.commit;
      },
      authorize: async () => "same-repository",
      instructions: "Repair one pull request.",
      records: [record],
      log: (line) => logs.push(line),
      ...options,
    });
  return {
    dispatch,
    posts,
    logs,
    requests,
    deliveries,
    sessions,
    state,
    created,
  };
}

function pullReads(t, statusesByPR) {
  const repository = "toddmedema/electrify";
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    const pr = Number(
      new RegExp(
        `^https://api.github.com/repos/${repository}/pulls/(\\d+)$`,
      ).exec(url)?.[1],
    );
    assert.ok(pr, `Unexpected mocked request: ${url}`);
    assert.equal(options.method ?? "GET", "GET");
    calls.push(pr);
    const next = statusesByPR[pr]?.shift() ?? 200;
    const [status, retryAfter] = Array.isArray(next) ? next : [next];
    if (status !== 200)
      return new Response("upstream body must not be reported", {
        status,
        headers: retryAfter ? { "Retry-After": retryAfter } : {},
      });
    return Response.json({
      number: pr,
      state: "open",
      draft: false,
      user: { type: "User", id: 775657 },
      head: {
        ref: `pr-${pr}`,
        sha: record.head,
        repo: { full_name: repository },
      },
      base: { repo: { full_name: repository } },
    });
  });
  const readPull = githubPullRequest(repository, "fake-token");
  const authorize = repairAuthorization({
    repository,
    readPull,
    runGh: async (args) => {
      assert.equal(args[0], "api");
      const ref = new URL(args[1], "https://api.github.com").searchParams.get(
        "ref",
      );
      assert.match(ref, /^refs\/heads\/pr-\d+$/);
      return JSON.stringify([
        {
          ref,
          after: record.head,
          activity_type: "push",
          actor: { type: "User", id: 775657 },
        },
      ]);
    },
  });
  return { authorize, calls, readPull };
}

test("an exhausted GitHub PR read defers only that PR and permits the next wake", async (t) => {
  const { authorize, calls } = pullReads(t, { 27: [503, 502, 504] });
  const { dispatch, logs, posts, state } = fixture();

  await dispatch({ authorize, records: [record, { ...record, pr: 28 }] });
  assert.deepEqual(calls, [27, 27, 27, 28, 28]);
  assert.deepEqual(
    posts.map(({ body }) => body.metadata.pr),
    ["28"],
  );
  assert.equal((await state.read(27)).tip, null);
  assert.match(logs.join("\n"), /#27:.*HTTP 504.*next wake/);
  assert.doesNotMatch(logs.join("\n"), /upstream body/);

  await dispatch({ authorize });
  assert.deepEqual(
    posts.map(({ body }) => body.metadata.pr),
    ["28", "27"],
  );
});

test("a recovered transient GitHub PR read starts the repair normally", async (t) => {
  const { authorize, calls } = pullReads(t, { 27: [503] });
  const { dispatch, logs, posts } = fixture();

  await dispatch({ authorize });
  assert.deepEqual(calls, [27, 27, 27]);
  assert.equal(posts.length, 1);
  assert.doesNotMatch(logs.join("\n"), /next wake/);
});

test("an exhausted PR read for CI diagnostics defers instead of spending an attempt without them", async (t) => {
  const { calls, readPull } = pullReads(t, {
    27: [503, 502, 504, 503, 503, 503],
  });
  let listed = 0;
  const readCiEvidence = ciEvidenceReader(
    "toddmedema/electrify",
    readPull,
    async () => {
      listed++;
      return JSON.stringify({ workflow_runs: [] });
    },
  );
  const { dispatch, logs, posts, state } = fixture();

  await dispatch({ readCiEvidence });
  assert.deepEqual(calls, [27, 27, 27]);
  assert.equal(listed, 0);
  assert.equal(posts.length, 0, "no session starts without diagnostics");
  assert.equal((await state.read(27)).tip, null);
  assert.match(logs.join("\n"), /#27:.*HTTP 504.*next wake/);
  assert.doesNotMatch(logs.join("\n"), /diagnostics were unavailable/);

  await assert.rejects(
    dispatch({ readCiEvidence, force: true }),
    /#27:.*HTTP 503/,
  );
  assert.equal(posts.length, 0);

  await dispatch({ readCiEvidence });
  assert.equal(posts.length, 1);
});

test("permanent and rate-limited GitHub PR reads are not retried or hidden", async (t) => {
  const { authorize, calls } = pullReads(t, { 27: [401], 28: [429] });
  const { dispatch, logs, posts } = fixture();

  await assert.rejects(
    dispatch({
      authorize,
      records: [record, { ...record, pr: 28 }, { ...record, pr: 29 }],
    }),
    /#27: GitHub PR read failed \(HTTP 401\)\n#28: GitHub PR read failed \(HTTP 429\)/,
  );
  assert.deepEqual(calls, [27, 28, 29, 29]);
  assert.equal(posts[0].body.metadata.pr, "29");
  assert.doesNotMatch(logs.join("\n"), /next wake/);
});

test("a long Retry-After defers an automatic wake but keeps manual failure visible", async (t) => {
  const { authorize, calls } = pullReads(t, {
    27: [
      [503, "120"],
      [503, "120"],
    ],
  });
  const { dispatch, logs, posts } = fixture();

  await dispatch({ authorize });
  assert.match(logs.join("\n"), /#27:.*HTTP 503.*next wake/);
  await assert.rejects(
    dispatch({ authorize, retry: { pr: 27, head: record.head } }),
    /#27:.*HTTP 503/,
  );
  assert.deepEqual(calls, [27, 27]);
  assert.equal(posts.length, 0);
});

test("temporary PR read failure releases only the new pre-push delivery claim", async (t) => {
  const { readPull, calls } = pullReads(t, {
    27: [[503, "120"], 200, [503, "120"]],
  });
  const commit = "c".repeat(40);
  const { dispatch, posts, sessions, state, logs } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle"),
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  const deliver = async ({ pr }) => {
    await readPull(pr);
    return commit;
  };
  await dispatch({ deliver });
  assert.match(logs.join("\n"), /#27:.*HTTP 503.*next wake/);
  assert.equal((await state.read(27)).deliveryAttempt, undefined);

  await dispatch({ deliver });
  assert.equal((await state.read(27)).lastDelivered, commit);
  assert.equal((await state.read(27)).deliveryAttempt, "sess_test1");

  await assert.rejects(dispatch({ deliver, force: true }), /#27:.*HTTP 503/);
  assert.equal((await state.read(27)).deliveryAttempt, "sess_test1");
  assert.equal((await state.read(27)).lastDelivered, commit);
  await dispatch({ deliver });
  assert.equal(
    calls.length,
    3,
    "the old attempt is not automatically replayed",
  );
  assert.equal(posts.length, 1);
});

test("a PR eligibility rejection before push releases the delivery claim", async () => {
  const commit = "c".repeat(40);
  const { dispatch, posts, sessions, state } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle"),
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  const repository = "toddmedema/electrify";
  const deliver = delivery(repository, async () => ({
    number: record.pr,
    state: "open",
    draft: true,
  }));
  await assert.rejects(dispatch({ deliver }), /PR is ineligible/);
  assert.equal((await state.read(record.pr)).deliveryAttempt, undefined);

  await dispatch();
  assert.equal((await state.read(record.pr)).lastDelivered, commit);
  assert.equal(posts.length, 1);
});

test("a failed pre-push delivery rollback stays visible and keeps the lock", async (t) => {
  await failedRollback(t, "before");
});

test("a lost restoration response after the ref moves still blocks automatic delivery", async (t) => {
  await failedRollback(t, "after");
});

test("a failed guard release keeps the confirmed restoration blocked", async (t) => {
  await failedRollback(t, "release");
});

async function failedRollback(t, failure) {
  const { readPull, calls } = pullReads(t, { 27: [[503, "120"], 200] });
  const commit = "c".repeat(40);
  const { dispatch, posts, sessions, state, logs, deliveries } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle"),
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  const deliver = async ({ pr }) => {
    await readPull(pr);
    return commit;
  };

  await assert.rejects(
    dispatch({
      deliver,
      records: [record, { ...record, pr: 28 }],
      state: {
        ...state,
        async write(pr, before, next) {
          if (failure === "release") {
            if (before.pendingDeliveryRestore)
              throw new Error("release unavailable");
          } else if (before.deliveryAttempt && !next.deliveryAttempt) {
            if (failure === "after") await state.write(pr, before, next);
            throw new Error("repair state ref update was not confirmed");
          }
          return state.write(pr, before, next);
        },
      },
    }),
    failure === "release"
      ? /#27: .*HTTP 503.*guard release was not confirmed: release unavailable/
      : /#27: .*HTTP 503.*delivery attempt could not be restored: repair state ref update was not confirmed/,
  );
  const locked = await state.read(27);
  if (failure === "before") assert.equal(locked.deliveryAttempt, "sess_test1");
  assert.equal(locked.lastDelivered, undefined);
  assert.doesNotMatch(logs.join("\n"), /deferred until the next wake/);
  assert.equal(posts.at(-1).body.metadata.pr, "28");

  await dispatch({ deliver });
  assert.deepEqual(
    calls,
    [27],
    "an unconfirmed rollback does not replay delivery",
  );
  assert.equal(posts.length, 2);
  await dispatch({ force: true });
  assert.equal(deliveries.length, 1);
  assert.equal((await state.read(27)).lastDelivered, commit);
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
    container_size: "large",
    files: [safetyHelper, validationHelper],
  });
  assert.deepEqual(complex.environment, routine.environment);
  assert.equal(routine.vault_ids, undefined);
  assert.deepEqual(JSON.parse(routine.input).failed, [
    "CPU tests and static checks",
  ]);
  assert.equal(JSON.parse(routine.input).pr, 27);
  assert.equal(JSON.parse(complex.input).pr, 28);
  assert.notEqual(posts[0].key, posts[1].key);
});

test("dispatch passes exact-head CI evidence only to sessions with failures", async () => {
  const { dispatch, posts } = fixture();
  const seen = [];
  const ciEvidence = { run: 103, attempt: 2, summary: "Failed assertion" };
  await dispatch({
    records: [record, { ...record, pr: 28, failed: [], conflict: true }],
    readCiEvidence: async (repair) => {
      seen.push(repair);
      return ciEvidence;
    },
  });
  assert.deepEqual(
    seen.map(({ pr, head }) => ({ pr, head })),
    [{ pr: record.pr, head: record.head }],
  );
  assert.deepEqual(JSON.parse(posts[0].body.input).ciEvidence, ciEvidence);
  assert.equal(posts[0].body.vault_ids, undefined);
  assert.equal(JSON.parse(posts[1].body.input).ciEvidence, undefined);
});

test("CI evidence is tied to the failed head and attempt and omits raw logs", async () => {
  const repository = "toddmedema/electrify";
  const branch = "codex/change";
  const repo = { full_name: repository, default_branch: "master" };
  const run = {
    id: 103,
    run_attempt: 2,
    head_sha: record.head,
    head_branch: branch,
    event: "pull_request",
    pull_requests: [{ number: record.pr, head: { sha: record.head } }],
    status: "completed",
    conclusion: "failure",
  };
  const calls = [];
  const evidence = ciEvidenceReader(
    repository,
    async () => ({
      number: record.pr,
      state: "open",
      draft: false,
      head: { ref: branch, repo, sha: record.head },
      base: { ref: "master", repo, sha: record.base },
    }),
    async (args) => {
      calls.push(args);
      if (args[0] === "api")
        return JSON.stringify({
          workflow_runs: [
            {
              ...run,
              id: 104,
              pull_requests: [{ number: 99, head: { sha: record.head } }],
            },
            run,
          ],
        });
      return [
        "CPU tests and static checks\tTest\tordinary log output",
        "CPU tests and static checks\tTest\tFAIL src/Example.test.tsx",
        "CPU tests and static checks\tTest\tError: https://example.test/?signature=private",
        "Unrelated job\tTest\tFAIL src/Unrelated.test.tsx",
      ].join("\n");
    },
  );
  assert.deepEqual(await evidence(record), {
    run: 103,
    attempt: 2,
    summary: "CPU tests and static checks\nError: [URL omitted]",
    baseBranch: "master",
    jobs: [
      {
        job: "CPU tests and static checks",
        gates: [],
        tests: ["src/Example.test.tsx"],
        assertions: [],
        reproduce: ["npm run check -- --steps tests"],
      },
    ],
  });
  assert.ok(
    calls[0].includes(
      `repos/${repository}/actions/workflows/workflow.yml/runs`,
    ),
  );
  assert.ok(calls[0].includes(`head_sha=${record.head}`));
  assert.ok(calls[0].includes(`branch=${branch}`));
  assert.deepEqual(calls[1], [
    "run",
    "view",
    "103",
    "--repo",
    repository,
    "--attempt",
    "2",
    "--log-failed",
  ]);
  run.head_sha = "d".repeat(40);
  assert.equal(await evidence(record), undefined);
  assert.equal(calls.length, 3, "a stale head must not download its job logs");
});

const chart = "c".repeat(64);
const clock = "d".repeat(64);
const browserRecord = { ...record, failed: ["Desktop integration tests"] };

test("one active repair covers matching browser failures on the same base across wakes", async () => {
  const { dispatch, posts, created, logs } = fixture();
  const follower = { ...browserRecord, pr: 28, head: "e".repeat(40) };
  const readCiEvidence = async ({ pr }) => ({
    run: pr,
    attempt: 2,
    baseBranch: "master",
    fingerprints: pr === 27 ? [chart, clock] : [chart],
  });
  let baselineReads = 0;
  const readCiBaseline = async (base, branch) => {
    assert.equal(base, record.base);
    assert.equal(branch, "master");
    baselineReads++;
    return {
      run: 44,
      attempt: 1,
      conclusion: "failure",
      fingerprints: [chart],
    };
  };
  await dispatch({
    records: [browserRecord, follower],
    readCiEvidence,
    readCiBaseline,
  });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.metadata.sharedFailures, `${chart},${clock}`);
  assert.deepEqual(JSON.parse(posts[0].body.input).ciBaseline, {
    run: 44,
    attempt: 1,
    conclusion: "failure",
    matchingFailures: 1,
  });
  assert.equal(baselineReads, 1);

  await dispatch({ records: [follower], readCiEvidence, readCiBaseline });
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /#28: exact browser failures .* #27/);
  created.get("sess_test1").status = "failed";
  await dispatch({ records: [follower], readCiEvidence, readCiBaseline });
  assert.equal(posts.length, 2);
});

test("distinct bases, independent failures and review work each keep their own repair", async () => {
  const { dispatch, posts } = fixture();
  await dispatch({
    records: [
      browserRecord,
      { ...browserRecord, pr: 28, base: "3".repeat(40) },
      { ...browserRecord, pr: 29, ownerThreadIds: ["PRRT_owner"] },
      { ...browserRecord, pr: 30 },
    ],
    readCiEvidence: async ({ pr }) => ({
      fingerprints: pr === 30 ? [chart, clock] : [chart],
    }),
  });
  assert.deepEqual(
    posts.map(({ body }) => body.metadata.pr),
    ["27", "28", "29", "30"],
  );
  assert.equal(posts[2].body.metadata.sharedFailures, undefined);
});

test("a failed session receipt does not defer a matching PR in the same wake", async () => {
  const { dispatch, posts } = fixture({ createdStatus: "failed" });
  await dispatch({
    records: [browserRecord, { ...browserRecord, pr: 28 }],
    readCiEvidence: async () => ({ fingerprints: [chart] }),
  });
  assert.equal(posts.length, 2);
});

test("a matching session awaiting client action does not defer another PR", async () => {
  const { dispatch, posts, created } = fixture();
  const follower = { ...browserRecord, pr: 28 };
  const readCiEvidence = async () => ({ fingerprints: [chart] });
  await dispatch({ records: [browserRecord], readCiEvidence });
  created.get("sess_test1").status = "requires_action";
  await dispatch({ records: [follower], readCiEvidence });
  assert.equal(posts.length, 2);
});

test("the reader takes the tested base from the checkout, even when run links show a newer base", async () => {
  const repo = { full_name: "toddmedema/electrify", default_branch: "master" };
  const sha = "9".repeat(40);
  let testedBase = "8".repeat(40);
  const read = ciEvidenceReader(
    repo.full_name,
    async () => ({
      number: record.pr,
      state: "open",
      draft: false,
      head: { repo, ref: "feature", sha: record.head },
      base: { repo, ref: "master", sha: record.base },
    }),
    async (args) => {
      if (args[0] === "run")
        return [
          `Electrify CI checkout: ${sha}`,
          "Starting Controller journeys",
          "1) [tv-1080-dark] › e2e/couch.spec.ts:20:5 › shows the chart",
          "Error: expect(locator).toBeVisible() failed",
          "Locator: locator('.chart')",
          "1 flaky",
          "[tv-1080-dark] › e2e/couch.spec.ts:20:5 › shows the chart",
          "Controller journeys: FAILED",
        ]
          .map((line) => `Desktop integration tests\tUNKNOWN STEP\t${line}`)
          .join("\n");
      if (args[1].endsWith(`/git/commits/${sha}`))
        return JSON.stringify({
          sha,
          parents: [{ sha: testedBase }, { sha: record.head }],
        });
      return JSON.stringify({
        workflow_runs: [
          {
            id: 7,
            run_attempt: 2,
            head_sha: record.head,
            head_branch: "feature",
            event: "pull_request",
            status: "completed",
            conclusion: "failure",
            pull_requests: [
              {
                number: record.pr,
                head: { sha: record.head },
                base: { sha: record.base },
              },
            ],
          },
        ],
      });
    },
  );
  const stale = await read(browserRecord);
  assert.equal(stale.testedBase, testedBase);
  assert.equal(stale.fingerprints, undefined);
  assert.equal(stale.jobs[0].tests.length, 1);
  testedBase = record.base;
  const exact = await read(browserRecord);
  assert.equal(exact.testedBase, record.base);
  assert.equal(exact.fingerprints.length, 1);
});

test("baseline evidence reads only the settled push run for the exact base branch and SHA", async () => {
  const calls = [];
  const correct = {
    id: 46,
    run_attempt: 3,
    head_sha: record.base,
    head_branch: "master",
    event: "push",
    status: "completed",
    conclusion: "failure",
  };
  const read = ciBaselineReader("toddmedema/electrify", async (args) => {
    calls.push(args);
    if (args[0] === "api")
      return JSON.stringify({
        workflow_runs: [
          { ...correct, id: 77, head_sha: record.head },
          { ...correct, id: 88, event: "pull_request" },
          { ...correct, id: 99, head_branch: "different" },
          correct,
        ],
      });
    return "Desktop integration tests\tController journeys\t1) [tv-1080-dark] › e2e/couch.spec.ts:40:5 › shows the chart\nDesktop integration tests\tController journeys\tError: expect(locator).toBeVisible() failed\nDesktop integration tests\tController journeys\tLocator: locator('.chart')";
  });
  const got = await read(record.base, "master");
  assert.equal(got.run, 46);
  assert.equal(got.fingerprints.length, 1);
  assert.ok(calls[0].includes("event=push"));
  assert.equal(calls[1][2], "46");
  assert.ok(calls[1].includes("3"));
});

test("one blocked repair can try a concrete new plan on the same snapshot", async () => {
  const retryPlan =
    "Compare guest reconnect ordering in the full suite and isolated replay.";
  const { dispatch, posts, created, logs } = fixture({
    checkpoint: {
      status: "blocked",
      commit: null,
      summary: "Full suite failed.",
      retryPlan,
    },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  assert.equal(posts.length, 2);
  const input = JSON.parse(posts[1].body.input);
  assert.equal(input.headAttempt, 2);
  assert.equal(input.prior.retryPlan, retryPlan);
  created.get("sess_test2").status = "failed";
  await dispatch();
  assert.equal(posts.length, 2);
  assert.match(logs.at(-1), /attempt limit reached for this head/);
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

test("a failed create clears its reservation only for known non-creation", async () => {
  for (const status of [400, 422, 503]) {
    const { dispatch, posts, state } = fixture({ rejectFirstResponse: status });
    await assert.rejects(dispatch(), new RegExp(`OpenAI ${status}`));
    const canRetry = status === 400;
    assert.equal(
      Boolean((await state.read(27)).pending),
      !canRetry,
      `${status}`,
    );
    await dispatch({ force: true });
    assert.equal(posts.length, canRetry ? 2 : 1, `${status}`);
  }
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

test("an already validated bundle goes to the trusted writer without a second sandbox", async () => {
  const commit = "c".repeat(40);
  const bundle = Buffer.from("bundle bytes");
  const { dispatch, posts, sessions, deliveries, state } = fixture({
    checkpoint: { status: "validated", commit, summary: "Checks passed." },
    bundle,
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  assert.equal((await state.read(record.pr)).lastDelivered, undefined);
  await dispatch({ records: [{ ...record, failed: ["Lint"] }] });
  assert.equal((await state.read(record.pr)).lastDelivered, commit);
  assert.deepEqual(deliveries, [
    { pr: record.pr, head: record.head, base: record.base, commit, bundle },
  ]);
  await dispatch();
  assert.equal(
    deliveries.length,
    1,
    "a wake does not repeat a claimed delivery",
  );
  assert.equal(posts.length, 1);
  await dispatch({ force: true });
  assert.equal(deliveries.length, 2);
  assert.equal(posts.length, 1);
});

test("a validated push resolves only the CodeRabbit findings scoped at dispatch", async () => {
  const commit = "c".repeat(40);
  const rabbit = { id: "PRRT_rabbit", updatedAt: "2026-12-06T10:05:00Z" };
  const later = { id: "PRRT_later", updatedAt: rabbit.updatedAt };
  const { dispatch, posts, deliveries, state, created } = fixture({
    checkpoint: {
      status: "validated",
      commit,
      addressedThreadIds: [rabbit.id, later.id, "PRRT_owner", "PRRT_foreign"],
    },
    bundle: Buffer.from("bundle bytes"),
  });
  const scope = {
    ...record,
    threadIds: [rabbit.id],
    ownerThreadIds: ["PRRT_owner"],
    reviewThreads: [{ ...rabbit, body: "Check the validation result." }],
  };
  const closed = [];
  const resolveReviews = async (target) => {
    assert.equal(deliveries.length, 1);
    assert.equal((await state.read(record.pr)).lastDelivered, commit);
    closed.push(target);
    return target.threads.length;
  };
  await dispatch({ records: [scope], resolveReviews });
  assert.equal(
    JSON.parse(posts[0].body.input).reviewThreads[0].body,
    "Check the validation result.",
  );
  assert.deepEqual(closed, []);
  created.get("sess_test1").status = "idle";
  await dispatch({
    records: [
      {
        ...scope,
        threadIds: [rabbit.id, later.id],
        reviewThreads: [
          ...scope.reviewThreads,
          { ...later, body: "New finding." },
        ],
      },
    ],
    resolveReviews,
  });
  assert.deepEqual(closed, [{ pr: record.pr, commit, threads: [rabbit] }]);
});

test("a review write outage does not repeat an already verified push", async () => {
  const commit = "c".repeat(40);
  const review = { id: "PRRT_find", updatedAt: "2026-12-06T10:05:00Z" };
  const { dispatch, deliveries, state, created } = fixture({
    checkpoint: {
      status: "validated",
      commit,
      addressedThreadIds: [review.id],
    },
    bundle: Buffer.from("bundle bytes"),
  });
  const scope = {
    ...record,
    threadIds: [review.id],
    reviewThreads: [{ ...review, body: "Handle the error." }],
  };
  await dispatch({ records: [scope] });
  created.get("sess_test1").status = "idle";
  await dispatch({
    records: [scope],
    resolveReviews: async () => {
      throw new Error("unavailable");
    },
  });
  assert.deepEqual((await state.read(record.pr)).pendingReview, {
    commit,
    threads: [review],
  });
  const resolved = [];
  await dispatch({
    records: [{ ...scope, head: commit, failed: [] }],
    resolveReviews: async ({ threads }) => {
      resolved.push(...threads);
      return 1;
    },
  });
  assert.deepEqual(resolved, [review]);
  assert.equal(deliveries.length, 1);
  assert.equal((await state.read(record.pr)).pendingReview, null);
});

test("a validated bundle is still delivered after the base branch advances", async () => {
  const commit = "c".repeat(40);
  const bundle = Buffer.from("bundle bytes");
  const { dispatch, posts, sessions, deliveries, state } = fixture({
    checkpoint: { status: "validated", commit },
    bundle,
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({ records: [{ ...record, base: "d".repeat(40) }] });
  // The writer gets the base the repair was built on and checks the branch still has it.
  assert.deepEqual(deliveries, [
    { pr: record.pr, head: record.head, base: record.base, commit, bundle },
  ]);
  assert.equal(posts.length, 1, "base movement alone buys no second session");
  assert.equal((await state.read(record.pr)).lastDelivered, commit);
});

test("a validated candidate matching master is delivered even at the head attempt cap", async () => {
  const commit = "c".repeat(40);
  const { dispatch, posts, deliveries, created, sessions } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle bytes"),
  });
  await dispatch();
  const latest = created.get("sess_test1");
  latest.status = "idle";
  sessions.push({ ...latest, id: "sess_test0", status: "failed" });
  await dispatch();
  assert.equal(posts.length, 1);
  assert.deepEqual(
    deliveries.map((candidate) => candidate.commit),
    [commit],
  );
});

test("a candidate whose base was rewritten is repaired again, not stranded", async () => {
  const { dispatch, posts, sessions, logs } = fixture({
    checkpoint: { status: "validated", commit: "c".repeat(40) },
    bundle: Buffer.from("bundle bytes"),
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  const base = "d".repeat(40);
  const rewritten = async () => {
    throw new RepairBaseGoneError();
  };
  // The first wake still has the old digest when the writer sees the rewrite.
  await dispatch({ deliver: rewritten });
  assert.equal(posts.length, 1);
  await dispatch({
    records: [{ ...record, base }],
    deliver: rewritten,
  });
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.metadata.base, base);
  assert.match(logs.join("\n"), /no longer contains the repair base/);
});

test("a capped snapshot still delivers its validated commit after the base advances", async () => {
  const commit = "c".repeat(40);
  const { dispatch, posts, deliveries, created, sessions } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle bytes"),
  });
  await dispatch();
  const latest = created.get("sess_test1");
  latest.status = "idle";
  sessions.push({ ...latest, id: "sess_test0", status: "failed" });
  await dispatch({ records: [{ ...record, base: "d".repeat(40) }] });
  assert.equal(posts.length, 1);
  assert.deepEqual(
    deliveries.map((candidate) => candidate.commit),
    [commit],
  );
});

test("a manual exact-head retry adds one attempt at the PR cap and keeps all receipts", async () => {
  const sessions = Array.from({ length: 5 }, (_, index) => ({
    id: `sess_test${index + 10}`,
    status: "failed",
    metadata: {
      workflow: "electrify-pr-repair-v1",
      repository: "toddmedema/electrify",
      pr: String(record.pr),
      head: record.head,
      base: record.base,
    },
  }));
  const { dispatch, posts, state } = fixture({
    sessions,
    createdStatus: "failed",
  });
  await state.write(record.pr, await state.read(record.pr), {
    pending: null,
    sessions: sessions.map(({ id }) => id),
  });
  await dispatch({ force: true });
  await dispatch({ retry: { pr: record.pr, head: "d".repeat(40) } });
  assert.equal(posts.length, 0);

  const retry = { pr: record.pr, head: record.head };
  const records = [record, { ...record, pr: 28 }];
  await dispatch({ retry, records });
  await dispatch({ retry, records });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.metadata.pr, String(record.pr));
  assert.equal(JSON.parse(posts[0].body.input).prAttempt, 6);
  const history = await state.read(record.pr);
  assert.equal(history.manualRetry, true);
  assert.deepEqual(history.sessions, [
    "sess_test1",
    ...sessions.map(({ id }) => id),
  ]);
});

test("a stale snapshot skipped by the agent can be dispatched against the new base", async () => {
  const { dispatch, posts, created } = fixture({
    checkpoint: { status: "skipped", commit: null },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  assert.equal(posts.length, 1, "the same base stays deduplicated");
  const base = "d".repeat(40);
  await dispatch({ records: [{ ...record, base }] });
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.metadata.base, base);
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

test("a failed writer leaves no verified receipt; a later reservation preserves an existing receipt", async () => {
  const commit = "c".repeat(40);
  const { dispatch, posts, sessions, state } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle"),
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await assert.rejects(
    dispatch({
      deliver: async () => {
        throw new Error("writer failed");
      },
    }),
    /writer failed/,
  );
  const attempted = await state.read(record.pr);
  assert.equal(attempted.lastDelivered, undefined);
  assert.equal(attempted.deliveryAttempt, "sess_test1");
  await dispatch();
  assert.equal((await state.read(record.pr)).lastDelivered, undefined);
  await dispatch({ force: true });
  const verified = await state.read(record.pr);
  assert.equal(verified.lastDelivered, commit);
  await state.write(record.pr, verified, {
    sessions: verified.sessions,
    pending: null,
  });
  assert.equal((await state.read(record.pr)).lastDelivered, commit);
});

test("only valid, deduplicated owner thread IDs enter the limited read-only repair session", async () => {
  const { dispatch, posts } = fixture();
  await dispatch({
    records: [{ ...record, ownerThreadIds: ["PRRT_1", "PRRT_1"] }],
  });
  assert.deepEqual(JSON.parse(posts[0].body.input).ownerThreadIds, ["PRRT_1"]);
  await assert.rejects(
    dispatch({ records: [{ ...record, ownerThreadIds: ["not a valid id"] }] }),
    /Invalid repair record/,
  );
  assert.equal(posts.length, 1);
});

test("ordinary wakes, force and exact retries require authorization before starting a session", async () => {
  const { dispatch, posts, state } = fixture();
  const authorize = async () => null;
  await dispatch({ authorize });
  await dispatch({ authorize, force: true });
  await dispatch({ authorize, retry: { pr: record.pr, head: record.head } });
  assert.equal(posts.length, 0);
  assert.equal((await state.read(record.pr)).tip, null);
});

test("approved fork repairs return a bundle for retrieval and never reach the hosted writer", async () => {
  const { dispatch, posts, sessions, deliveries, logs } = fixture({
    checkpoint: { status: "validated", commit: "c".repeat(40) },
    bundle: Buffer.from("fork repair"),
  });
  const authorize = async () => "fork";
  await dispatch({ authorize });
  assert.equal(JSON.parse(posts[0].body.input).fork, true);
  assert.deepEqual(posts[0].body.agent.tools, []);
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({ authorize, force: true });
  assert.match(logs.at(-1), /available in sess_test1 for manual delivery/);
  assert.deepEqual(deliveries, []);
  assert.equal(posts.length, 1);
});

test("a revoked approval blocks a previously validated bundle even on exact retry", async () => {
  const { dispatch, posts, sessions, deliveries, requests } = fixture({
    checkpoint: { status: "validated", commit: "c".repeat(40) },
    bundle: Buffer.from("repair"),
  });
  await dispatch();
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({
    authorize: async () => null,
    retry: { pr: record.pr, head: record.head },
  });
  assert.deepEqual(deliveries, []);
  assert.equal(posts.length, 1);
  assert.ok(requests.every((route) => !route.includes("/artifacts")));
});

test("withdrawn authorization during CI lookups prevents reserving or creating a session", async () => {
  const { dispatch, posts, state } = fixture();
  let approved = true;
  await dispatch({
    authorize: async () => (approved ? "same-repository" : null),
    readCiEvidence: async () => {
      approved = false;
    },
  });
  assert.equal(posts.length, 0);
  assert.equal((await state.read(record.pr)).tip, null);
});

test("reports a blocked toolchain without treating the failed repair as delivered", async () => {
  const commit = "c".repeat(40);
  const { dispatch, posts, created, deliveries, requests, logs } = fixture({
    checkpoint: {
      status: "blocked",
      blocker: "toolchain",
      commit,
      candidateRetained: true,
    },
    bundle: Buffer.from("not a validated repair"),
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  assert.equal(posts.length, 1);
  assert.equal(deliveries.length, 0);
  assert.ok(!requests.some((request) => request.includes("/artifacts")));
  assert.match(logs.at(-1), /blocked.*toolchain.*candidate.*retained/i);
});

test("a retained timeout remains visible when its successor starts and on subsequent wakes", async () => {
  const { dispatch, logs, created, posts } = fixture({
    checkpoint: {
      status: "blocked",
      blocker: "validation-timeout",
      candidateRetained: true,
      commit: "c".repeat(40),
    },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  for (let wake = 0; wake < 2; wake++) {
    logs.length = 0;
    await dispatch();
    assert.equal(posts.length, 2);
    assert.match(
      logs.join("\n"),
      /validation-timeout.*sess_test1.*c{40}.*retained/,
    );
  }
});

test("nonactionable heads report recorded blockers without admitting work", async () => {
  const { dispatch, logs, created, posts, requests, state, deliveries } =
    fixture({
      checkpoint: {
        status: "blocked",
        blocker: "validation-timeout",
        candidateRetained: true,
        commit: "c".repeat(40),
      },
    });
  await dispatch();
  created.get("sess_test1").status = "idle";
  const before = await state.read(record.pr);
  const wake = {
    records: [],
    snapshots: [{ ...record, failed: [] }],
    force: true,
  };
  requests.length = 0;
  await dispatch({ ...wake, authorize: async () => null, state: {} });
  assert.deepEqual(requests, []);
  assert.doesNotMatch(logs.join("\n"), /validation-timeout/);
  await dispatch(wake);
  assert.match(
    logs.join("\n"),
    /validation-timeout.*sess_test1.*c{40}.*retained/,
  );
  assert.deepEqual(await state.read(record.pr), before);
  assert.deepEqual(deliveries, []);
  assert.equal(posts.length, 1);
});

test("a clean validator timeout gets one bounded recovery on the same snapshot", async () => {
  const { dispatch, posts, created, logs } = fixture({
    checkpoint: {
      status: "blocked",
      blocker: "validation-timeout",
      commit: null,
    },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  assert.equal(posts.length, 2);
  const input = JSON.parse(posts[1].body.input);
  assert.equal(input.prior.blocker, "validation-timeout");
  assert.match(
    input.prior.retryPlan,
    /validation.*timeout|timeout.*validation/i,
  );
  await dispatch();
  assert.equal(posts.length, 2);
  assert.match(logs.at(-1), /still active/);
  created.get("sess_test2").status = "idle";
  await dispatch();
  assert.equal(posts.length, 2);
  assert.match(logs.at(-1), /attempt limit.*validation-timeout/);
});

test("a cleanup blocker cannot use a proposed retry", async () => {
  const { dispatch, posts, created, logs } = fixture({
    checkpoint: {
      status: "blocked",
      blocker: "cleanup",
      retryPlan: "Run again.",
      commit: null,
    },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /blocked \(cleanup\)/i);
});

test("does not auto-retry a validation timeout after the base moves", async () => {
  const { dispatch, posts, created, logs } = fixture({
    checkpoint: {
      status: "blocked",
      blocker: "validation-timeout",
      retryPlan: "Run smaller validation batches.",
      commit: null,
    },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch({ records: [{ ...record, base: "c".repeat(40) }] });
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /blocked \(validation-timeout\)/i);
});

const changedChecks = { ...record, failed: ["Desktop integration tests"] };

for (const [sessionStatus, status] of [
  ["failed", null],
  ["budget_reached", null],
  ["idle", "failed"],
  ["idle", "cancelled"],
  ["idle", "completed"],
]) {
  for (const successor of [false, true]) {
    test(`${sessionStatus} session with ${status ?? "no"} turn reports missing checkpoint on ${successor ? "successor" : "quiet"} wake`, async () => {
      const { dispatch, posts, created, state, logs, deliveries } = fixture({
        status,
      });
      await dispatch();
      created.get("sess_test1").status = sessionStatus;
      if (successor) await dispatch({ records: [changedChecks] });
      const before = await state.read(record.pr);
      logs.length = 0;
      await dispatch(
        successor
          ? { records: [changedChecks] }
          : { records: [], snapshots: [record] },
      );
      assert.ok(
        logs.some((line) =>
          line.includes(
            `Session sess_test1 ended without a usable validation checkpoint (${status ?? sessionStatus})`,
          ),
        ),
        logs.join("\n"),
      );
      assert.deepEqual(await state.read(record.pr), before);
      assert.deepEqual(deliveries, []);
      assert.equal(posts.length, successor ? 2 : 1);
    });
  }
}

for (const blocker of ["toolchain", "cleanup"]) {
  test(`${blocker} blocks a same-snapshot retry but changed checks remain eligible`, async () => {
    const { dispatch, created, logs, posts } = fixture({
      checkpoint: { status: "blocked", blocker, retryPlan: "Try again." },
    });
    await dispatch();
    created.get("sess_test1").status = "idle";
    await dispatch();
    assert.equal(posts.length, 1);
    logs.length = 0;
    await dispatch({ records: [changedChecks] });
    assert.equal(posts.length, 2);
    assert.ok(
      logs.some((line) => line.includes(`blocked (${blocker}) in sess_test1`)),
    );
    assert.equal(JSON.parse(posts[1].body.input).prior.retryPlan, undefined);
  });
}

const pilot = {
  ...record,
  pr: 1161,
  head: "e31e3dbb144dbbe566fc7312b77809032b9a1f67",
  failed: [],
  ownerThreadIds: [],
  running: 0,
  reviewing: 0,
  unknown: false,
};
const rejection = {
  status: "rejected",
  head: pilot.head,
  base: pilot.base,
  evidence:
    "Loan lacks the outlined bevel. Test touch and 45ms down/90ms release.",
};
async function deliveredPilot(checkpoint = rejection, bundle, options) {
  const f = fixture({
    checkpoint,
    bundle,
    createdStatus: "idle",
    ...options,
  });
  const initial = await f.state.read(pilot.pr);
  await f.state.write(pilot.pr, initial, {
    ...initial,
    lastDelivered: pilot.head,
  });
  const wake = (options) =>
    f.dispatch({
      records: [],
      snapshots: [pilot],
      readAcceptance: async () => ({
        checks: "green",
        autoMerge: false,
        behind: false,
      }),
      ...options,
    });
  return { ...f, wake };
}

test("scheduled wake independently reviews a green held delivery and retries its missing requirements once", async () => {
  const { wake, posts, deliveries } = await deliveredPilot();
  await wake();
  assert.equal(posts.length, 1, "green delivery needs independent acceptance");
  assert.equal(posts[0].body.metadata.delivery, "review");
  await wake();
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.metadata.delivery, "runner");
  assert.equal(
    JSON.parse(posts[1].body.input).acceptance.evidence,
    rejection.evidence,
  );
  await wake();
  assert.equal(posts.length, 2);
  assert.deepEqual(deliveries, []);
});

test("acceptance is isolated, stays held on success and expires on head movement", async () => {
  const { wake, posts, state, logs } = await deliveredPilot({
    ...rejection,
    status: "accepted",
  });
  await wake();
  const review = posts[0].body;
  assert.deepEqual(review.agent.tools[0].allowed_tools, ["pull_request_read"]);
  assert.equal(review.environment.environment_template_id, "template_test");
  assert.equal(review.environment.files, undefined);
  assert.equal(review.agent.text.format.type, "json_schema");
  assert.deepEqual(review.agent.text.format.schema.required, [
    "head",
    "status",
    "evidence",
  ]);
  assert.deepEqual((await state.read(pilot.pr)).sessions, []);
  await wake();
  await wake({ force: true });
  assert.match(logs.join("\n"), /held for owner/);
  assert.equal(posts.length, 1);
  const changed = { ...pilot, head: "d".repeat(40) };
  await wake({ snapshots: [changed] });
  assert.equal(posts[1].body.metadata.delivery, "review");
  assert.equal(posts[1].body.metadata.head, changed.head);
  await wake({ snapshots: [changed] });
  assert.equal(
    posts.length,
    2,
    "a stale root answer cannot approve or trigger a repair",
  );
  assert.match(logs.at(-1), /needs owner/);
});

test("only current authorized deliveries with settled required CI enter review", async () => {
  const { wake, posts, dispatch } = await deliveredPilot();
  for (const checks of ["pending", "unknown", "red"])
    await wake({ readAcceptance: async () => ({ checks }) });
  for (const change of [
    { running: 1 },
    { reviewing: 1 },
    { unknown: true },
    { conflict: true },
    { ownerThreadIds: ["thread"] },
  ])
    await wake({ snapshots: [{ ...pilot, ...change }] });
  await wake({ authorize: async () => "fork" });
  await wake({ authorize: async () => null });
  await dispatch({
    records: [],
    snapshots: [{ ...pilot, pr: 44 }],
    readAcceptance: async () => ({ checks: "green" }),
  });
  assert.equal(posts.length, 0);
  await wake();
  let calls = 0;
  await wake({
    authorize: async () => (++calls < 3 ? "same-repository" : null),
  });
  assert.equal(
    posts.length,
    1,
    "revoked authorization blocks the rejected-head repair",
  );
});

test("forged review metadata, snapshot feedback and reviewer bundles cannot authorize a writer", async () => {
  const { wake, posts, created, deliveries, logs } = await deliveredPilot({
    status: "validated",
    commit: record.head,
  });
  await wake({
    snapshots: [{ ...pilot, acceptance: rejection, updateBase: true }],
  });
  assert.equal(posts[0].body.metadata.delivery, "review");
  await wake();
  assert.match(logs.at(-1), /needs owner/);
  assert.equal(posts.length, 1);
  assert.deepEqual(deliveries, []);
  created.get("sess_test1").metadata.pr = "42";
  await assert.rejects(wake(), /Mismatched acceptance receipt/);
});

test("only an exact manual retry reopens blocked review, and a running review stays reserved", async () => {
  const { wake, posts, created } = await deliveredPilot({
    ...rejection,
    status: "blocked",
  });
  await wake();
  const retry = { pr: pilot.pr, head: pilot.head };
  created.get("sess_test1").status = "in_progress";
  await wake({ retry });
  created.get("sess_test1").status = "idle";
  await wake({ force: true });
  await wake({ retry: { ...retry, head: record.head } });
  assert.equal(posts.length, 1);
  await wake({ retry });
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.metadata.delivery, "review");
});

test("accepted stale base uses the normal validated worker only while auto-merge is enabled", async () => {
  const { wake, posts, logs } = await deliveredPilot({
    ...rejection,
    status: "accepted",
  });
  const readAcceptance = async () => ({
    checks: "green",
    behind: true,
    autoMerge: true,
  });
  await wake({ readAcceptance });
  await wake({
    readAcceptance: async () => ({
      checks: "green",
      behind: true,
      autoMerge: false,
    }),
  });
  assert.equal(posts.length, 1);
  await wake({ readAcceptance });
  assert.equal(posts[1].body.metadata.delivery, "runner");
  assert.equal(JSON.parse(posts[1].body.input).updateBase, true);
  assert.ok(
    posts[1].body.environment.files.some(
      (f) => f.path === validationHelper.path,
    ),
  );
  await wake({
    readAcceptance: async () => ({
      checks: "green",
      behind: false,
      testedBase: pilot.base,
      autoMerge: true,
    }),
  });
  assert.match(logs.at(-1), /awaiting GitHub protected auto-merge/);
  assert.equal(posts.length, 2);
});

test("review reservations and follow-ups cannot be consumed by a v1-only writer", async () => {
  const tip = "1".repeat(40);
  const tree = "2".repeat(40);
  const acceptance = {
    head: pilot.head,
    base: pilot.base,
    dispatch: "3".repeat(36),
    id: "sess_review",
    status: "accepted",
    count: 6,
  };
  const receipt = {
    sessions: ["sess_writer"],
    pending: null,
    acceptance,
    lastDelivered: pilot.head,
    deliveryAttempt: "sess_writer",
    pendingDeliveryRestore: "sess_writer",
  };
  let message = "Electrify repair dispatch v1\n\n" + JSON.stringify(receipt);
  let sha = tip;
  const state = dispatchState(async (method, route, body) => {
    if (method === "GET" && route.startsWith("ref/"))
      return { ref: "refs/" + route.slice(4), object: { sha } };
    if (method === "GET" && route === "commits/" + sha)
      return { message, tree: { sha: tree } };
    if (method === "POST" && route === "commits") {
      assert.deepEqual(body.parents, [tip]);
      message = body.message;
      return { sha: "4".repeat(40) };
    }
    assert.equal(method, "PATCH");
    assert.equal(body.force, false);
    sha = body.sha;
    return { ref: route, object: { sha } };
  }, tip);
  const before = await state.read(pilot.pr);
  await state.write(pilot.pr, before, { ...before, acceptance: undefined });
  assert.ok(!message.startsWith("Electrify repair dispatch v1\n\n"));
  assert.deepEqual(await state.read(pilot.pr), { ...receipt, tree, tip: sha });
});

test("withdrawn auto-merge releases only the fresh delivery claim for a later eligible wake", async () => {
  const candidate = "c".repeat(40);
  const { wake, state, posts, deliveries } = await deliveredPilot(
    (path) =>
      path.includes("sess_test1")
        ? { ...rejection, status: "accepted" }
        : { status: "validated", commit: candidate },
    Buffer.from("bundle"),
  );
  const readAcceptance = async () => ({
    checks: "green",
    behind: true,
    autoMerge: true,
  });
  await wake({ readAcceptance });
  await wake({ readAcceptance });
  const before = await state.read(pilot.pr);
  await assert.rejects(
    wake({
      readAcceptance,
      deliver: async (update) => {
        assert.equal(update.updateBase, true);
        return delivery("fixture/repo", async () => ({ auto_merge: null }))(
          update,
        );
      },
    }),
    /ineligible/,
  );
  const restored = await state.read(pilot.pr);
  assert.equal(restored.deliveryAttempt, undefined);
  assert.equal(restored.pendingDeliveryRestore, undefined);
  assert.deepEqual(restored.acceptance, before.acceptance);
  await wake({ readAcceptance });
  assert.equal(posts.length, 2);
  assert.equal(deliveries.length, 1);
  assert.equal((await state.read(pilot.pr)).lastDelivered, candidate);
});

test("optional failures do not divert a delivered head from review or exact retry", async () => {
  for (const retry of [undefined, { pr: pilot.pr, head: pilot.head }]) {
    const { wake, posts } = await deliveredPilot();
    const snapshot = { ...pilot, failed: ["optional"] };
    await wake({ records: [snapshot], snapshots: [snapshot], retry });
    assert.equal(posts[0].body.metadata.delivery, "review");
    assert.equal(posts.length, 1);
  }
  const { wake, posts } = await deliveredPilot();
  const failed = { ...pilot, failed: ["check"] };
  await wake({
    records: [failed],
    snapshots: [failed],
    readAcceptance: async () => ({ checks: "red" }),
  });
  assert.equal(posts[0].body.metadata.delivery, "runner");
});

test("review receipts cannot consume or bypass a capped repair budget", async () => {
  const { wake, sessions, posts, logs } = await deliveredPilot();
  for (let i = 0; i < 5; i++)
    sessions.push({
      id: "sess_test" + (10 + i),
      status: "failed",
      metadata: {
        pr: String(pilot.pr),
        head: pilot.head,
        base: pilot.base,
        workflow: "electrify-pr-repair-v1",
        repository: "toddmedema/electrify",
      },
    });
  await wake();
  await wake();
  assert.equal(posts.length, 1);
  assert.match(logs.at(-1), /needs owner.*limit/);
  const retry = { pr: pilot.pr, head: pilot.head };
  await wake({ retry });
  await wake({ retry });
  assert.equal(posts.length, 2);
  assert.equal(JSON.parse(posts[1].body.input).prAttempt, 6);
});

test("acceptance review budget stops even explicit retries after the single extra review", async () => {
  const { wake, state, posts } = await deliveredPilot({
    ...rejection,
    status: "blocked",
  });
  await wake();
  const current = await state.read(pilot.pr);
  await state.write(pilot.pr, current, {
    ...current,
    acceptance: { ...current.acceptance, count: 6 },
  });
  const retry = { pr: pilot.pr, head: pilot.head };
  await wake({ retry });
  await wake({ retry });
  assert.equal(posts.length, 2);
  assert.equal((await state.read(pilot.pr)).acceptance.count, 7);
});

test("rejected delivery can advance only through a fresh authorized validated bundle and gets a new review", async () => {
  const candidate = "c".repeat(40);
  const { wake, state, deliveries, posts } = await deliveredPilot(
    (path) =>
      path.includes("sess_test1")
        ? rejection
        : { status: "validated", commit: candidate },
    Buffer.from("scoped bundle"),
  );
  await wake();
  await wake();
  await wake({ authorize: async () => null });
  assert.deepEqual(deliveries, []);
  await wake();
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].commit, candidate);
  assert.equal((await state.read(pilot.pr)).lastDelivered, candidate);
  await wake({ snapshots: [{ ...pilot, head: candidate }] });
  assert.equal(posts[2].body.metadata.delivery, "review");
  assert.equal(posts[2].body.metadata.head, candidate);
});

test("master alone invalidates integration without buying another product verdict or repairing a held branch", async () => {
  const { wake, posts, logs, state } = await deliveredPilot({
    ...rejection,
    status: "accepted",
  });
  const next = { ...pilot, base: "f".repeat(40) };
  const settled = async () => ({
    checks: "green",
    testedBase: pilot.base,
    autoMerge: false,
    behind: false,
  });
  await wake({ readAcceptance: settled });
  await wake({ readAcceptance: settled });
  const before = await state.read(pilot.pr);
  await wake({
    snapshots: [next],
    readAcceptance: async () => ({ ...(await settled()), behind: true }),
  });
  assert.match(logs.join("\n"), /integration stale/);
  assert.equal(posts.length, 1);
  assert.equal((await state.read(pilot.pr)).tip, before.tip);
  await wake({
    snapshots: [next],
    readAcceptance: async () => ({
      ...(await settled()),
      autoMerge: true,
      behind: true,
    }),
  });
  assert.equal(posts.length, 2);
  const input = JSON.parse(posts[1].body.input);
  assert.equal(input.updateBase, true);
  assert.equal(input.base, next.base);
  assert.equal(input.acceptance, undefined);
});

test("a verdict follows the reviewed head even if the reviewer names a newer base", async () => {
  const { wake, posts } = await deliveredPilot({
    ...rejection,
    base: "f".repeat(40),
    evidence: "x".repeat(2500),
  });
  await wake();
  await wake();
  assert.equal(posts.length, 2, "the rejection must reach the repair worker");
  assert.equal(posts[1].body.metadata.delivery, "runner");
  assert.equal(
    JSON.parse(posts[1].body.input).acceptance.evidence.length,
    2000,
  );
});

test("a rejection repair survives master movement", async () => {
  const candidate = "c".repeat(40);
  const { wake, deliveries, posts } = await deliveredPilot(
    (path) =>
      path.includes("sess_test1")
        ? rejection
        : { status: "validated", commit: candidate },
    Buffer.from("scoped bundle"),
  );
  await wake();
  await wake();
  await wake({ snapshots: [{ ...pilot, base: "f".repeat(40) }] });
  assert.equal(posts.length, 2);
  assert.deepEqual(
    deliveries.map(({ base, commit }) => [base, commit]),
    [[pilot.base, candidate]],
  );
});

test("a rejected review request releases its reservation for the next wake", async () => {
  const { wake, posts, state } = await deliveredPilot(rejection, undefined, {
    rejectFirstResponse: 400,
  });
  await assert.rejects(wake(), /OpenAI 400/);
  await wake();
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.metadata.delivery, "review");
  assert.equal((await state.read(pilot.pr)).acceptance.count, 1);
});

test("an accepted auto-merge PR waits for GitHub when only its tested base is old", async () => {
  const { wake, posts, logs } = await deliveredPilot({
    ...rejection,
    status: "accepted",
  });
  const readAcceptance = async () => ({
    checks: "green",
    testedBase: "f".repeat(40),
    autoMerge: true,
    behind: false,
    blocked: false,
  });
  await wake({ readAcceptance });
  await wake({ readAcceptance });
  assert.match(logs.at(-1), /awaiting GitHub protected auto-merge/);
  assert.equal(posts.length, 1);
});

test("settled PRs without a verified delivery are left alone", async () => {
  const { dispatch, posts, logs, state } = fixture();
  const read = state.read;
  state.read = async (pr) => {
    if (pr === 45) throw new Error("Invalid repair state for #45");
    return read(pr);
  };
  await dispatch({
    records: [],
    snapshots: [
      { ...pilot, pr: 44 },
      { ...pilot, pr: 45 },
    ],
    readAcceptance: async () => assert.fail("nothing was delivered"),
    authorize: async ({ pr }) => (pr === 44 ? null : "same-repository"),
  });
  assert.deepEqual(posts, []);
  assert.doesNotMatch(logs.join("\n"), /maintainer approval/);
});

test("a skipped session's reason reaches the wake log as one inert line", async () => {
  const { dispatch, created, logs } = fixture({
    checkpoint: {
      status: "skipped",
      commit: null,
      summary: "PR head moved.\n::error::x <img src=x> [a](https://x.test/b)",
    },
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  assert.match(logs.join("\n"), /ended with skipped.*PR head moved\./);
  for (const line of logs) assert.doesNotMatch(line, /[\n<>[\]]|x\.test/);
});

test("a delivered session isn't reported as lost on the new head", async () => {
  const commit = "c".repeat(40);
  const { dispatch, logs, created } = fixture({
    checkpoint: { status: "validated", commit },
    bundle: Buffer.from("bundle bytes"),
  });
  await dispatch();
  created.get("sess_test1").status = "idle";
  await dispatch();
  await dispatch({ records: [{ ...record, head: commit }] });
  assert.doesNotMatch(logs.join("\n"), /no new commit delivered/);
});
