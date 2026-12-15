const { test } = require("node:test");
const assert = require("node:assert/strict");
const { interactionChecks } = require("../dev/prepush");

test("pre-push limits checks to shared boundaries and combines overlapping suites once", () => {
  assert.deepEqual(
    interactionChecks([
      "src/desktop/Input.test.tsx",
      "src/data/Facilities.tsx",
      "docs/saves.md",
    ]),
    [],
  );
  const [jest, ...other] = interactionChecks([
    "src/components/base/Navigation.tsx",
    "src/desktop/InputNavigation.ts",
    "src/couch/JoinRoster.tsx",
    "src/components/base/UPlotChart.tsx",
  ]);
  assert.deepEqual(other, []);
  assert.equal(jest[0], "test:once");
  assert.equal(new Set(jest).size, jest.length);
  for (const suite of [
    "src/components/base/GameWorkspace.test.tsx",
    "src/components/base/useMenuKeys.test.tsx",
    "src/desktop/InputNavigation.test.tsx",
    "src/couch/Root.test.tsx",
    "src/components/base/UPlotChart.test.tsx",
  ])
    assert.ok(jest.includes(suite), suite);
});

test("pre-push checks both renderer environments and the native shell across the desktop boundary", () => {
  const [jest, native] = interactionChecks(["src/Desktop.ts"]);
  assert.ok(jest.includes("src/DesktopGlobals.test.ts"));
  assert.ok(jest.includes("src/Globals.test.ts"));
  assert.ok(native.includes("electron/main.test.cjs"));
  assert.ok(native.includes("electron/steam-text-input.test.cjs"));
  assert.deepEqual(interactionChecks(["electron/steam-text-input.cjs"]), [
    native,
  ]);
  assert.deepEqual(interactionChecks(["electron/preload.cjs"]), [native]);
});

test("pre-push selects the touch and responsive toolbar cases only for their respective inputs", () => {
  const touch = interactionChecks(["src/_focus-visibility.scss"]).filter(
    ([name]) => name !== "test:once",
  );
  const toolbar = interactionChecks([
    "src/components/base/GameAppBar.scss",
    "src/components/base/GameCalendar.tsx",
  ]);
  assert.equal(touch.length, 1);
  assert.equal(toolbar.length, 1);
  assert.equal(touch[0][0], "test:e2e");
  assert.ok(touch[0].includes("--project=mobile-390px"));
  assert.equal(toolbar[0][0], "test:multiplayer");
  assert.ok(toolbar[0].includes("--project=desktop-chromium"));
  for (const args of [...touch, ...toolbar]) {
    assert.ok(args.includes("--retries=0"));
    assert.ok(args.includes("--grep"));
  }
});
