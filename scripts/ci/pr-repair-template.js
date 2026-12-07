#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { shaPattern } = require("./pr-repair-safety.cjs");

const checkout = "/workspace/electrify";
const toolchainPath = "/workspace/pr-repair-toolchain.sh";

function repairTemplate({ revision, browserMirror }) {
  if (revision?.length !== 40 || !shaPattern.test(revision))
    throw new Error(
      "Supply the trusted default branch's full commit SHA with --revision.",
    );

  const installAction = readFileSync(
    path.join(__dirname, "../../.github/actions/install/action.yml"),
    "utf8",
  );
  const nodeVersion =
    /^ {2}node-version:\n(?: {4}[^\n]+\n)*? {4}default: (26\.\d+\.\d+)$/m.exec(
      installAction,
    )?.[1];
  if (!nodeVersion) throw new Error("Cannot read the CI Node 26 version.");

  const env = {
    PLAYWRIGHT_BROWSERS_PATH: "/workspace/playwright-browsers",
    ELECTRIFY_REPAIR_NODE_VERSION: nodeVersion,
    ELECTRIFY_TASK_ID: "hosted-pr-repair",
  };
  if (browserMirror) {
    const mirror = new URL(browserMirror);
    if (
      mirror.protocol !== "https:" ||
      mirror.username ||
      mirror.password ||
      mirror.search ||
      mirror.hash
    )
      throw new Error(
        "The Playwright mirror must be an HTTPS base URL without credentials, queries, or fragments.",
      );
    env.PLAYWRIGHT_DOWNLOAD_HOST = mirror.href.replace(/\/$/, "");
  }

  const toolchain = readFileSync(
    path.join(__dirname, "pr-repair-toolchain.sh"),
    "utf8",
  );
  // The dispatcher attaches its own session files. Keep setup self-contained
  // so it does not depend on merging the template's and session's file lists.
  const delimiter = "ELECTRIFY_REPAIR_TOOLCHAIN_EOF";
  if (toolchain.split("\n").includes(delimiter))
    throw new Error(
      "The toolchain script contains its setup heredoc delimiter.",
    );

  return {
    name: `Electrify read-only repair (${revision.slice(0, 12)})`,
    packages: {
      npm: [`node@${nodeVersion}`],
      system: ["git-lfs", "jq", "ripgrep", "tini"],
    },
    env,
    setup_commands: [
      {
        cwd: "/workspace",
        command: [
          "set -eu",
          "export GIT_LFS_SKIP_SMUDGE=1 GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null",
          `git -c credential.helper= clone --filter=blob:none --single-branch --no-checkout --branch master https://github.com/toddmedema/electrify.git ${checkout}`,
          `git -C ${checkout} merge-base --is-ancestor ${revision} refs/remotes/origin/master`,
          `git -C ${checkout} checkout --detach ${revision}`,
          "unset GIT_LFS_SKIP_SMUDGE",
          `cat > ${toolchainPath} <<'${delimiter}'
${toolchain.trimEnd()}
${delimiter}`,
          `bash ${toolchainPath} --with-browser-deps`,
        ].join("\n"),
      },
    ],
  };
}

if (require.main === module) {
  try {
    const { values } = parseArgs({
      options: {
        revision: { type: "string" },
        "browser-mirror": { type: "string" },
      },
    });
    const template = repairTemplate({
      revision: values.revision,
      browserMirror: values["browser-mirror"],
    });
    process.stdout.write(`${JSON.stringify(template, null, 2)}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { repairTemplate };
