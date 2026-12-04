const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dispatchRepair, openaiRequest } = require("./dispatch-pr-repair");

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
} = {}) {
  const posts = [];
  const logs = [];
  const request = async (route, options) => {
    const url = new URL(route, "https://api.openai.com");
    switch (url.pathname) {
      case "/agents/agent_test":
        return { tools: savedTools };
      case "/agents/sessions":
        if (options?.body) {
          posts.push(options);
          return { id: `sess_test${posts.length}` };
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
      default:
        assert.fail(`Unexpected API request: ${route}`);
    }
  };
  const dispatch = (options) =>
    dispatchRepair({
      request,
      repository: "toddmedema/electrify",
      agentId: "agent_test",
      templateId: "template_test",
      vaultIds: ["vault_test"],
      instructions: "Repair one pull request.",
      records: [record],
      log: (line) => logs.push(line),
      ...options,
    });
  return { dispatch, posts, logs, sessions };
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
  });
  assert.deepEqual(routine.vault_ids, ["vault_test"]);
  assert.deepEqual(JSON.parse(routine.input).failed, [
    "CPU tests and static checks",
  ]);
  assert.equal(JSON.parse(routine.input).pr, 27);
  assert.equal(JSON.parse(complex.input).pr, 28);
  assert.notEqual(posts[0].key, posts[1].key);
});

test("dispatch keeps a stable request key and reads the compact checkpoint when the head changes", async () => {
  const checkpoint = {
    status: "blocked",
    commit: null,
    summary: "Runner timed out.",
  };
  const { dispatch, posts, sessions } = fixture({ checkpoint });
  await dispatch({ runId: "10" });
  await dispatch({ runId: "11" });
  assert.equal(
    posts[0].key,
    posts[1].key,
    "same POST key when a new session is not indexed yet",
  );
  sessions.push({
    id: "sess_test1",
    status: "idle",
    metadata: posts[0].body.metadata,
  });
  await dispatch({ records: [{ ...record, base: "c".repeat(40) }] });
  assert.equal(
    posts.length,
    2,
    "moving the base alone need not requeue a failed CI check",
  );
  await dispatch({ records: [{ ...record, head: "d".repeat(40) }] });
  assert.equal(posts.length, 3);
  const input = JSON.parse(posts[2].body.input);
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
