const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");

const templateCli = require.resolve("./pr-repair-template");
const revision = "a".repeat(40);

test("the template request prepares CI's pinned toolchain before model execution", () => {
  const request = JSON.parse(
    execFileSync(process.execPath, [templateCli, "--revision", revision], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_TOKEN: "fixture-github-secret",
        OPENAI_API_KEY: "fixture-openai-secret",
      },
    }),
  );
  const version = request.env.ELECTRIFY_REPAIR_NODE_VERSION;
  assert.match(version, /^26\.\d+\.\d+$/);
  assert.deepEqual(request.packages.npm, [`node@${version}`]);
  assert.equal(request.env.ELECTRIFY_TASK_ID, "hosted-pr-repair");
  assert.deepEqual(request.packages.system, [
    "git-lfs",
    "jq",
    "ripgrep",
    "tini",
  ]);
  assert.equal(
    request.env.PLAYWRIGHT_BROWSERS_PATH,
    "/workspace/playwright-browsers",
  );
  assert.equal(request.setup_commands.length, 1);
  const [{ command, cwd }] = request.setup_commands;
  assert.equal(cwd, "/workspace");
  assert.ok(
    command.indexOf(`merge-base --is-ancestor ${revision}`) <
      command.indexOf(`checkout --detach ${revision}`),
  );
  assert.match(command, /credential\.helper= clone/);
  assert.match(
    command,
    /bash \/workspace\/pr-repair-toolchain\.sh --with-browser-deps$/,
  );
  assert.equal(request.files, undefined);
  const embedded =
    /<<'ELECTRIFY_REPAIR_TOOLCHAIN_EOF'\n([\s\S]+?)\nELECTRIFY_REPAIR_TOOLCHAIN_EOF\n/.exec(
      command,
    )?.[1];
  assert.equal(
    embedded,
    readFileSync(require.resolve("./pr-repair-toolchain.sh"), "utf8").trimEnd(),
  );
  assert.doesNotMatch(
    JSON.stringify(request),
    /fixture-(github|openai)-secret|vault_ids/,
  );
});

test("only a full revision and a credential-free HTTPS mirror enter the setup request", () => {
  const run = (...args) =>
    spawnSync(process.execPath, [templateCli, ...args], { encoding: "utf8" });
  const badRevision = run("--revision", `${revision}; echo wrong`);
  assert.equal(badRevision.status, 1);
  assert.equal(badRevision.stdout, "");
  for (const mirror of [
    "https://user:password@example.com/chrome",
    "http://example.com/chrome",
    "https://example.com/chrome?key=credential",
  ]) {
    const badMirror = run("--revision", revision, "--browser-mirror", mirror);
    assert.equal(badMirror.status, 1);
    assert.equal(badMirror.stdout, "");
  }
  const good = run(
    "--revision",
    revision,
    "--browser-mirror",
    "https://mirror.example.test/chrome/",
  );
  assert.equal(good.status, 0, good.stderr);
  assert.equal(
    JSON.parse(good.stdout).env.PLAYWRIGHT_DOWNLOAD_HOST,
    "https://mirror.example.test/chrome",
  );
});
