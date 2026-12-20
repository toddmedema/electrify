const { execFileSync } = require("node:child_process");

/** A problem the user can act on: reported as one line by shot.js, without a stack trace. */
class LocalShotError extends Error {}

function buildLocal(root, directory) {
  try {
    execFileSync(process.execPath, ["scripts/dev/run.js", "build"], {
      cwd: root,
      env: { ...process.env, BUILD_PATH: directory },
      stdio: ["ignore", 2, 2],
    });
  } catch (error) {
    throw new LocalShotError(
      `Local build failed${error.status ? ` (exit ${error.status})` : `: ${error.message}`}. Its output is above.`,
    );
  }
  return { url: "https://electrify.invalid", source: "local build" };
}

module.exports = { LocalShotError, buildLocal };
