#!/usr/bin/env bash
# Run during setup of the credential-free OpenAI repair template.
set -euo pipefail

browser_install=(install --only-shell chromium)
if [[ ${1:-} == --with-browser-deps && $# == 1 ]]; then
  browser_install=(install --with-deps --only-shell chromium)
elif (( $# != 0 )); then
  echo "Usage: pr-repair-toolchain.sh [--with-browser-deps]" >&2
  exit 1
fi

cd /workspace/electrify
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/workspace/playwright-browsers}"
export GIT_TERMINAL_PROMPT=0

for tool in node npm git rg jq tini; do
  command -v "$tool" >/dev/null || { echo "Repair template needs $tool." >&2; exit 1; }
done
node -e '
  const current = process.versions.node;
  const expected = process.env.ELECTRIFY_REPAIR_NODE_VERSION;
  if (expected ? current !== expected : !current.startsWith("26.")) {
    throw Error(`Use Node ${expected || 26} for repair setup (found ${current}).`);
  }
'
git lfs version
git lfs install --local
git -c credential.helper= lfs pull
npm run check:assets

if ! node -e 'require("./scripts/dev/preflight").checkDependencies()'; then
  npm ci --prefer-offline --no-audit
  node -e 'require("./scripts/dev/preflight").checkDependencies()'
fi

# The same browser selection used by Test Code. A prepared cache is reused.
# With restricted egress the template can seed this cache or use a trusted mirror.
node node_modules/@playwright/test/cli.js "${browser_install[@]}"

# Check runtime libraries and the capabilities required by production renderer tests.
node <<'NODE'
const { chromium } = require("@playwright/test");
(async () => {
  const browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream"],
  });
  try {
    const context = await browser.newContext({ permissions: ["camera"] });
    const page = await context.newPage();
    await page.route("http://localhost/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<canvas></canvas>" }),
    );
    await page.goto("http://localhost/");
    const capabilities = await page.evaluate(async () => {
      const canvas = document.querySelector("canvas");
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const hasVideo = stream.getVideoTracks().length === 1;
      stream.getTracks().forEach((track) => track.stop());
      return { hasVideo, hasWebGL2: !!canvas.getContext("webgl2") };
    });
    if (!capabilities.hasVideo || !capabilities.hasWebGL2)
      throw new Error("The locked Chromium must support synthetic camera and WebGL2.");
    console.log(`Repair browser ready (${browser.version()}).`);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
NODE
