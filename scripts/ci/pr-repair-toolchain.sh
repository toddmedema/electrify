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
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("http://localhost/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<canvas></canvas>" }),
    );
    await page.goto("http://localhost/");
    const capabilities = await page.evaluate(async () => {
      const canvas = document.querySelector("canvas");
      // Production tests generate a canvas video stream without camera access.
      const source = document.createElement("canvas");
      source.getContext("2d").fillRect(0, 0, 10, 10);
      const stream = source.captureStream(30);
      const peer = new RTCPeerConnection();
      try {
        peer.addTrack(stream.getVideoTracks()[0], stream);
        peer.createDataChannel("repair-smoke");
        const offer = await peer.createOffer();
        return {
          hasVideo: offer.sdp.includes("m=video "),
          hasDataChannel: offer.sdp.includes("m=application "),
          hasWebGL2: !!canvas.getContext("webgl2"),
        };
      } finally {
        peer.close();
        stream.getTracks().forEach((track) => track.stop());
      }
    });
    if (!capabilities.hasVideo || !capabilities.hasDataChannel || !capabilities.hasWebGL2)
      throw new Error("The locked Chromium must support canvas video, WebRTC data channels, and WebGL2.");
    console.log(`Repair browser ready (${browser.version()}).`);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
NODE
