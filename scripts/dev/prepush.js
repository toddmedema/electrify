const { execFileSync } = require("node:child_process");
const { checkChangedSite } = require("../site/check-changed");

// Exercise callers across input modes, including when a shared component changes.
function interactionChecks(paths) {
  const files = new Set(
    paths.map((file) => file.replace(/\.(?:tsx?|scss|cjs)$/, "")),
  );
  const changed = (...names) => names.some((name) => files.has(name));
  const shared = (...names) =>
    changed(...names.map((name) => "src/components/base/" + name));
  const suites = [];
  const commands = [];
  if (
    paths.some((file) =>
      /^src\/desktop\/Input\w*\.(?:tsx?|scss)$/.test(file),
    ) ||
    changed(
      "src/desktop/MapPan",
      "src/desktop/ControllerGlyph",
      "src/FocusVisibility",
      "src/InitialMenuFocus",
      "src/_focus-visibility",
      "src/components/views/MainMenu",
    ) ||
    shared(
      "useMenuKeys",
      "dialogFocus",
      "DropdownKeys",
      "GlobalShortcuts",
      "KeyboardShortcuts",
      "Navigation",
      "GameNavigation",
    )
  )
    suites.push(
      "src/desktop/Input.test.tsx",
      "src/desktop/InputNavigation.test.tsx",
      "src/components/base/GlobalShortcuts.test.tsx",
      "src/components/base/useMenuKeys.test.tsx",
    );
  if (
    changed("src/InterfaceScale", "src/InterfaceLayout", "src/app") ||
    shared(
      "GameWorkspace",
      "MapWorkspace",
      "GameNavigation",
      "Navigation",
      "useDockLabels",
      "TileWorkspaceSurface",
      "MapPanelWindow",
      "GameToolMemory",
    )
  )
    suites.push(
      "src/InterfaceScale.test.ts",
      "src/components/base/GameWorkspace.test.tsx",
    );
  if (shared("UPlotChart", "ChartViewportContext", "ChartPresentationContext"))
    suites.push("src/components/base/UPlotChart.test.tsx");
  if (
    changed(
      "src/Desktop",
      "src/Globals",
      "src/DesktopState",
      "src/desktop/Runtime",
      "src/desktop/Startup",
    )
  )
    suites.push(
      "src/DesktopGlobals.test.ts",
      "src/Globals.test.ts",
      "src/DesktopLifecycle.test.tsx",
    );
  if (
    changed(
      "src/couch/Root",
      "src/couch/Bindings",
      "src/couch/JoinRoster",
      "src/couch/Seat",
      "src/couch/Menu",
      "src/couch/Toolbar",
      "src/couch/couch",
    )
  )
    suites.push(
      "src/couch/Root.test.tsx",
      "src/couch/Bindings.test.ts",
      "src/couch/Toolbar.test.tsx",
    );
  if (suites.length)
    commands.push([
      "test:once",
      "--",
      "--runInBand",
      "--runTestsByPath",
      ...suites,
    ]);
  if (
    changed(
      "electron/main",
      "electron/preload",
      "electron/steam-input",
      "electron/steam-text-input",
      "electron/display",
      "src/Desktop",
    )
  )
    commands.push([
      "node",
      "--test",
      "electron/main.test.cjs",
      "electron/steam-input.test.cjs",
      "electron/steam-text-input.test.cjs",
      "electron/display.test.cjs",
    ]);
  if (changed("src/FocusVisibility", "src/_focus-visibility"))
    commands.push([
      "test:e2e",
      "--",
      "menu-keyboard.spec.ts",
      "--project=mobile-390px",
      "--retries=0",
      "--grep",
      "touch hides button focus rings",
    ]);
  if (shared("GameAppBar", "GameCalendar"))
    commands.push([
      "test:multiplayer",
      "--",
      "multiplayer.spec.ts",
      "--project=desktop-chromium",
      "--retries=0",
      "--grep",
      "V2 speed controls fit the toolbar",
    ]);
  return commands;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

function prepush(args) {
  if (args.length > 1)
    throw new Error("Usage: npm run check:prepush -- [base]");
  const base = args[0] ?? "origin/master";
  const commit = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    base + "^{commit}",
  ).trim();
  const status = checkChangedSite(commit);
  if (status || process.env.ELECTRIFY_REPAIR_CHECK === "1") return status;
  const paths = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    commit + "...HEAD",
    "--",
    "src",
    "electron",
  ).split("\0");
  const commands = interactionChecks(paths);
  if (!commands.length) return 0;
  if (
    git(
      "status",
      "--porcelain",
      "--",
      "src",
      "electron",
      "e2e",
      "scripts",
      "package.json",
      "package-lock.json",
    )
  )
    throw new Error(
      "Commit or set aside local code and test changes before running interaction checks.",
    );
  for (const [name, ...options] of commands) {
    const command =
      name === "node"
        ? options
        : [process.env.npm_execpath, "run", name, ...options];
    const env = { ...process.env };
    if (name === "test:e2e" || name === "test:multiplayer") {
      // Author checks must exercise the local checkout, even after a preview.
      delete env.E2E_BASE_URL;
      delete env.MULTIPLAYER_BUILD_DIR;
    }
    execFileSync(process.execPath, command, { stdio: "inherit", env });
  }
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = prepush(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = { interactionChecks };
