const { test } = require("node:test");
const assert = require("node:assert/strict");
const { prepare } = require("./review-shots");
const { parseShotArgs } = require("../dev/shot");

test("a single renderer defaults to desktop and phone", () => {
  const { builds, args } = prepare({ after: 42, url: "/" });
  assert.deepEqual(builds, { after: 42 });
  const shot = parseShotArgs(args);
  assert.equal(shot.game, false);
  assert.deepEqual(
    shot.viewports.map((v) => v.width),
    [1280, 390],
  );
});

test("both renderers use the same scenario, themes and literal selector", () => {
  const clip = 'button:has-text("Build")';
  const { builds, args } = prepare({
    before: 12,
    after: 42,
    scenario: 103,
    view: "map",
    theme: "light,dark",
    clip,
  });
  assert.deepEqual(builds, { before: 12, after: 42 });
  const shot = parseShotArgs(args);
  assert.equal(shot.route, "/?scenario=103");
  assert.equal(shot.view, "map");
  assert.equal(shot.clip, clip);
  assert.deepEqual(shot.themes, ["light", "dark"]);
});

test("reject invalid builds and keep the origin, output and capture count under runner control", () => {
  for (const bad of [
    {},
    { after: 0 },
    { after: "1\nbefore=2" },
    { before: 42, after: 42 },
    { after: 42, before: -1 },
    { after: 42, out: "../public" },
    { after: 42, "base-url": "https://example.com" },
    { after: 42, url: "//example.com" },
    { after: 42, view: "missing" },
    { after: 42, viewports: "360,390,768,1280", theme: "light,dark" },
  ])
    assert.throws(() => prepare(bad), Error, JSON.stringify(bad));
});
