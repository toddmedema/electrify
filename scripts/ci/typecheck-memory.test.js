const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { writeHarnessManifest } = require("../dev/harness");

test("repair typecheck sizes only its sequential TypeScript processes to available memory", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "electrify-typecheck-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const candidate = path.join(root, "candidate");
  const sealed = path.join(root, "sealed");
  for (const checkout of [candidate, sealed]) {
    mkdirSync(path.join(checkout, "scripts/dev"), { recursive: true });
    writeFileSync(path.join(checkout, "package.json"), "{}");
    for (const script of ["typecheck.js", "harness.js"])
      copyFileSync(
        path.join(__dirname, "../dev", script),
        path.join(checkout, "scripts/dev", script),
      );
  }
  const sha = writeHarnessManifest(sealed);
  const tsc = path.join(candidate, "node_modules/typescript/bin/tsc");
  mkdirSync(path.dirname(tsc), { recursive: true });
  writeFileSync(
    tsc,
    `
    console.log(JSON.stringify({ node: process.execArgv, args: process.argv.slice(2), options: process.env.NODE_OPTIONS }));
  `,
  );

  // Simulate the memory visible to Node rather than assuming CI's host size.
  // Node treats a backslash as an escape inside quoted NODE_OPTIONS, and every
  // Windows path has them. Put one in the path so Linux CI checks the quoting too.
  const memory = path.join(root, "preload\\memory.cjs");
  mkdirSync(path.dirname(memory), { recursive: true });
  writeFileSync(
    memory,
    `
    process.constrainedMemory = () => Number(process.env.FIXTURE_LIMIT) * 1024 ** 3;
    require("node:os").totalmem = () => Number(process.env.FIXTURE_TOTAL) * 1024 ** 3;
  `,
  );

  for (const [name, hosted, limit, total, override, heap] of [
    ["large sandbox", true, 16, 64, "", ["--max-old-space-size=8192"]],
    ["medium sandbox", true, 4, 64, "", []],
    ["small machine", true, 0, 8, "", []],
    [
      "unconstrained large machine",
      true,
      0,
      16,
      "",
      ["--max-old-space-size=8192"],
    ],
    ["normal local and CI checks", false, 16, 64, "", []],
    ["explicit heap limit", true, 16, 64, " --max_old_space_size=6144", []],
    ["explicit total heap limit", true, 16, 64, " --max-heap-size=6144", []],
  ]) {
    const env = { ...process.env };
    delete env.ELECTRIFY_REPAIR_HARNESS;
    delete env.ELECTRIFY_REPAIR_HARNESS_SHA;
    const options = `--require=${JSON.stringify(memory)}${override}`;
    const result = spawnSync(
      process.execPath,
      [path.join(hosted ? sealed : candidate, "scripts/dev/typecheck.js")],
      {
        cwd: candidate,
        encoding: "utf8",
        env: {
          ...env,
          NODE_OPTIONS: options,
          FIXTURE_LIMIT: String(limit),
          FIXTURE_TOTAL: String(total),
          ...(hosted
            ? {
                ELECTRIFY_REPAIR_HARNESS: sealed,
                ELECTRIFY_REPAIR_HARNESS_SHA: sha,
              }
            : {}),
        },
      },
    );
    assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    assert.deepEqual(
      result.stdout.trim().split("\n").map(JSON.parse),
      [
        { node: heap, args: ["--noEmit"], options },
        { node: heap, args: ["-p", "e2e"], options },
      ],
      name,
    );
  }
});
