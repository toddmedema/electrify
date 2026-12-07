const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const shipped = path.join(root, "public/data/weather");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "weather-generation-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const source of [
    "scripts/cities.json",
    "scripts/fetch-weather.js",
    "scripts/write-weather-file.js",
    "src/data/WeatherFileHeader.ts",
  ]) {
    const target = path.join(dir, source);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, source), target);
  }
  const output = path.join(dir, "public/data/weather");
  fs.mkdirSync(output, { recursive: true });
  const file = (name) => path.join(output, name);
  const index = JSON.parse(fs.readFileSync(path.join(shipped, "index.json")));
  index.updated = "2001-01-01";
  index.cities = { PIT: index.cities.PIT, SF: index.cities.SF };
  for (const id of Object.keys(index.cities)) {
    const record = fs.readFileSync(path.join(shipped, id + ".bin"));
    // Keep two complete years from the shipped layout even after future annual updates.
    record.writeUInt16LE(2, 10);
    fs.writeFileSync(
      file(id + ".bin"),
      record.subarray(0, 16 + 2 * 12 * 24 * record[7]),
    );
    index.cities[id].endingYear = 1981;
  }
  fs.writeFileSync(file("index.json"), JSON.stringify(index) + "\n");

  // An offline archive with one complete day for each request. Advance the archive clock
  // between requests so the free-tier pacing does not make the fixture wait a minute.
  const preload = path.join(dir, "archive.cjs");
  fs.writeFileSync(
    preload,
    `
    const fs = require("node:fs");
    let clock = Date.now();
    Date.now = () => (clock += 60_001);
    global.fetch = async () => ({
      ok: true,
      text: async () => JSON.stringify({
        timezone: "America/New_York", elevation: 236,
        hourly: { temperature_2m: [9], wind_speed_10m: [12], cloud_cover: [50], precipitation: [0] }
      })
    });
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (require("node:path").basename(to) === process.env.FAIL_RENAME_TO) throw new Error("injected rename failure");
      return rename(from, to);
    };
  `,
  );
  const run = (args, failRenameTo) => {
    const result = spawnSync(
      process.execPath,
      [
        "--require",
        preload,
        path.join(dir, "scripts/fetch-weather.js"),
        ...args,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          FAIL_RENAME_TO: path.basename(failRenameTo ?? ""),
        },
      },
    );
    if (result.error) throw result.error;
    assert.equal(result.status, failRenameTo ? 1 : 0, result.stderr);
    if (failRenameTo) assert.match(result.stderr, /injected rename failure/);
    return result.stdout;
  };
  return {
    file,
    run,
    index: () => JSON.parse(fs.readFileSync(file("index.json"))),
  };
}

test("reindex on a later date preserves the exact bytes of an unchanged index", (t) => {
  const { file, run } = fixture(t);
  const before = fs.readFileSync(file("index.json"));
  run(["--reindex"]);
  assert.deepEqual(fs.readFileSync(file("index.json")), before);
});

test("an interrupted onshore or offshore binary is unlisted, then the next download repairs it", (t) => {
  const { file, run, index } = fixture(t);
  fs.truncateSync(file("PIT.bin"), 0);
  fs.truncateSync(file("SF.bin"), 16);
  assert.doesNotMatch(run(["--list"]), /^ {2}x (PIT|SF) -/m);
  run(["--reindex"]);
  assert.deepEqual(index().cities, {});
  run(["PIT"]);
  assert.match(run(["--list"]), /^ {2}x PIT -/m);
  assert.ok(index().cities.PIT.endingYear >= 1981);
  assert.equal(fs.readFileSync(file("PIT.bin")).readInt16LE(16), 90);
  assert.match(run(["PIT"]), /Nothing to fetch/);
});

test("resumes a completed binary missing its first index entry without replacing its observations", (t) => {
  const { file, run, index } = fixture(t);
  const existing = fs.readFileSync(file("PIT.bin"));
  const partial = index();
  delete partial.cities.PIT;
  fs.writeFileSync(file("index.json"), JSON.stringify(partial));
  run(["PIT"]);
  assert.deepEqual(fs.readFileSync(file("PIT.bin")), existing);
  assert.equal(index().cities.PIT.timeZone, "America/New_York");
  assert.equal(index().cities.PIT.endingYear, 1981);
});

test("an offshore upgrade preserves each existing onshore reading and the record's own ending year", (t) => {
  const { file, run, index } = fixture(t);
  const onshore = fs.readFileSync(file("PIT.bin"));
  fs.writeFileSync(file("SF.bin"), onshore);
  run(["--reindex"]);
  assert.equal(index().cities.SF.offshore, undefined);
  run(["SF"]);
  const extended = fs.readFileSync(file("SF.bin"));
  assert.equal(index().cities.SF.endingYear, 1981);
  assert.equal(index().cities.SF.offshore, true);
  for (let at = 16, newAt = 16; at < onshore.length; at += 5, newAt += 6) {
    assert.deepEqual(
      extended.subarray(newAt, newAt + 5),
      onshore.subarray(at, at + 5),
    );
    assert.equal(extended[newAt + 5], 24);
  }
});

test("extending a record atomically publishes the complete year and can resume after a failed replacement", (t) => {
  const { file, run, index } = fixture(t);
  const binary = file("PIT.bin");
  const shippedFile = fs.readFileSync(binary);
  const prior = shippedFile.subarray(
    0,
    shippedFile.length - 12 * 24 * shippedFile[7],
  );
  prior.writeUInt16LE(prior.readUInt16LE(10) - 1, 10);
  fs.writeFileSync(binary, prior);
  run(["--reindex"]);
  assert.equal(index().cities.PIT.endingYear, 1980);
  const before = fs.readFileSync(file("index.json"));
  const args = ["--update", "--through", "1981", "PIT"];
  run(args, binary);
  assert.deepEqual(fs.readFileSync(binary), prior);
  assert.deepEqual(fs.readFileSync(file("index.json")), before);

  run(args, file("index.json"));
  assert.equal(fs.statSync(binary).size, shippedFile.length);
  assert.deepEqual(fs.readFileSync(file("index.json")), before);
  run(args);
  const final = fs.readFileSync(binary);
  assert.deepEqual(final.subarray(16, prior.length), prior.subarray(16));
  assert.equal(final.readInt16LE(prior.length), 90);
  assert.equal(index().cities.PIT.endingYear, 1981);
  assert.notEqual(index().updated, "2001-01-01");
  assert.deepEqual(fs.readdirSync(path.dirname(binary)).sort(), [
    "PIT.bin",
    "SF.bin",
    "index.json",
  ]);
});
