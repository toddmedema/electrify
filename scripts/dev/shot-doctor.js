const { createServer } = require("node:http");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { chromium } = require("playwright");
const { browserLaunchOptions } = require("../ci/browser-launch");

async function loopback() {
  const server = createServer((_, res) => res.end("ready"));
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, {
      signal: AbortSignal.timeout(5000),
    });
    if ((await response.text()) !== "ready")
      throw new Error("Preview did not respond");
  } finally {
    if (server.listening) server.close();
  }
}

async function browser() {
  const instance = await chromium.launch({
    ...browserLaunchOptions(),
    timeout: 15000,
  });
  try {
    const page = await instance.newPage();
    await page.screenshot();
  } finally {
    await instance.close();
  }
}

async function github() {
  const gh = promisify(execFile);
  const options = {
    timeout: 15000,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  };
  const { stdout } = await gh("gh", ["pr", "edit", "--help"], options);
  if (!stdout.includes("--attach"))
    throw new Error("Install GitHub CLI 2.99 or newer");
  await gh("gh", ["api", "repos/toddmedema/electrify", "--silent"], options);
}

async function main() {
  for (const [name, probe] of Object.entries({ loopback, browser, github })) {
    try {
      await probe();
      process.stdout.write(`${name}: ready\n`);
    } catch (error) {
      const lines = error.message.split("\n");
      console.error(
        `${name}: ${lines.find((line) => line.includes("FATAL:")) || lines.slice(0, 2).join(" ")}`,
      );
      console.error(
        {
          loopback: "Use npm run shot -- --local to capture without a server.",
          browser:
            "Local capture needs Chromium. If macOS denies bootstrap_check_in, run the capture in a local terminal that permits browser startup.",
          github:
            "Use --local and attach reviewed images in the GitHub PR editor.",
        }[name],
      );
      process.exitCode = 1;
    }
  }
  if (process.exitCode)
    console.error("See docs/development-workflow.md#pr-screenshots.");
}
void main();
