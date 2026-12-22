const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

test("advancing one leaderboard season preserves run identities and completed results", () => {
  // Use the real dependency graphs, with a private selector and generated manifest.
  const source = path.resolve(__dirname, "../..");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "electrify-season-"));
  const file = (name) => path.join(root, name);
  function run(...args) {
    const result = spawnSync(process.execPath, args, {
      cwd: root,
      env: { ...process.env, NODE_PATH: path.join(source, "node_modules") },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
  function manifest() {
    run("scripts/run-compatibility.js");
    return JSON.parse(
      fs.readFileSync(file("src/data/RunCompatibility.json"), "utf8"),
    );
  }
  try {
    for (const name of [
      "src",
      "electron",
      "public/data",
      "package-lock.json",
      "scripts/run-compatibility.js",
      "scripts/dev/harness.js",
      "scripts/testing/replication-runtime.js",
    ])
      fs.cpSync(path.join(source, name), file(name), { recursive: true });
    const selector = file("src/helpers/ScoreSeason.js");
    const active = fs.readFileSync(selector, "utf8");
    fs.writeFileSync(selector, active.replace("116: 3", ""));
    const check = (version) =>
      run(
        "-e",
        `require("node:assert/strict").equal(require("./src/helpers/ScoreSeason").scoreVersionForScenario(116), ${version})`,
      );
    check(2);
    const before = manifest();
    fs.writeFileSync(selector, active);
    check(3);
    const after = manifest();
    assert.equal(after.compatibilityId, before.compatibilityId);
    assert.equal(
      after.multiplayerCompatibilityId,
      before.multiplayerCompatibilityId,
    );
    run(
      "-e",
      `
      const assert = require("node:assert/strict");
      require("./scripts/testing/replication-runtime")();
      const { scoreVersionForScenario, scoreVersionFromStart } = require("./src/helpers/ScoreSeason");
      const { parseSavedRunResult } = require("./src/SaveModel");
      assert.equal(scoreVersionForScenario(116), 3);
      assert.equal(scoreVersionFromStart(116, undefined), 2);
      const score = { scenarioId: 116, scenarioName: "Test", difficulty: "CEO", outcome: "completed", score: 95, breakdown: { service: 80, financial: 20, environmental: -5 } };
      for (const result of [score, {...score, scoreVersion: 2}, {...score, scoreVersion: 3}])
        assert.deepEqual(parseSavedRunResult(result), result);
      assert.equal(parseSavedRunResult({...score, scoreVersion: 4}), null);
      assert.equal(parseSavedRunResult({...score, scenarioId: 101, scoreVersion: 3}), null);
    `,
    );
    fs.appendFileSync(
      file("src/reducers/Game.tsx"),
      "\nexport const changedSimulation = true;\n",
    );
    const changed = manifest();
    assert.notEqual(changed.compatibilityId, after.compatibilityId);
    assert.notEqual(
      changed.multiplayerCompatibilityId,
      after.multiplayerCompatibilityId,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
