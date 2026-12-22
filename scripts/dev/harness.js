const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function listHarnessFiles(root) {
  const listed = {};
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink())
        throw new Error("Repair harness contains a symlink.");
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const relative = path.relative(root, full);
        if (relative === "harness-manifest.json") continue;
        listed[relative] = digest(fs.readFileSync(full));
      }
    }
  };
  walk(root);
  return Object.fromEntries(
    Object.keys(listed)
      .sort()
      .map((key) => [key, listed[key]]),
  );
}

function writeHarnessManifest(root) {
  const body = JSON.stringify(listHarnessFiles(root));
  fs.writeFileSync(path.join(root, "harness-manifest.json"), body);
  return digest(body);
}

function assertHarnessIntact(root, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected || ""))
    throw new Error("Repair harness digest is missing.");
  const manifest = path.join(root, "harness-manifest.json");
  const body = fs.readFileSync(manifest);
  if (digest(body) !== expected)
    throw new Error(
      "Repair harness manifest does not match the trusted digest.",
    );
  const listed = JSON.parse(body.toString("utf8"));
  if (!listed || typeof listed !== "object" || Array.isArray(listed))
    throw new Error("Repair harness manifest is unreadable.");
  const files = Object.keys(listed).sort();
  const current = listHarnessFiles(root);
  if (files.join("\n") !== Object.keys(current).join("\n"))
    throw new Error("Repair harness files changed after it was trusted.");
  for (const relative of files) {
    if (
      path.isAbsolute(relative) ||
      relative.split(/[\\/]/).includes("..") ||
      listed[relative] !== current[relative]
    )
      throw new Error(
        `Repair harness changed after it was trusted: ${relative}`,
      );
  }
}

function commandRoot(env, checkout) {
  const harness = env.ELECTRIFY_REPAIR_HARNESS;
  if (!harness) return path.resolve(checkout);
  const root = path.resolve(harness);
  const candidate = path.resolve(checkout);
  if (root === candidate || root.startsWith(candidate + path.sep))
    throw new Error(
      "The repair harness must stay outside the candidate checkout.",
    );
  assertHarnessIntact(root, env.ELECTRIFY_REPAIR_HARNESS_SHA);
  return root;
}

// Code/fixtures belong to the candidate checkout, not the archive of trusted
// scripts. Only the supervisor sets this environment in a hosted repair.
function checkoutRoot(ordinaryRoot) {
  return process.env.ELECTRIFY_REPAIR_HARNESS ? process.cwd() : ordinaryRoot;
}

function checkoutRequire(root) {
  return createRequire(path.resolve(root, "package.json"));
}

module.exports = {
  checkoutRoot,
  checkoutRequire,
  assertHarnessIntact,
  commandRoot,
  writeHarnessManifest,
};
