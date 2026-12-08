const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  assertHarnessIntact,
  commandRoot,
  writeHarnessManifest,
} = require("../dev/harness");

test("a trusted repair harness rejects changes after it is sealed", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "electrify-harness-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts/dev"), { recursive: true });
  writeFileSync(path.join(root, "scripts/dev/run.js"), "exports.ok = true\n");
  const digest = writeHarnessManifest(root);
  assertHarnessIntact(root, digest);
  writeFileSync(path.join(root, "scripts/dev/run.js"), "exports.ok = false\n");
  assert.throws(
    () => assertHarnessIntact(root, digest),
    /changed after it was trusted/,
  );
  assert.throws(
    () => commandRoot({ ELECTRIFY_REPAIR_HARNESS: root }, root),
    /outside the candidate checkout/,
  );
});
