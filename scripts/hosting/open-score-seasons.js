// The production publisher installs firebase-admin with the functions lockfile.
const { createRequire } = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

const {
  scoreSeasonReleaseMarker,
  scoreSeasonReleaseMarkers,
  scoreVersionForScenario,
} = require("../../src/helpers/ScoreSeason");

async function carrySeeds(closed) {
  const scores = closed[0].firestore.collection("scores");
  const { docs } = await scores.where("seeded", "==", true).get();
  const opening = new Set(closed.map((marker) => marker.id));
  const existing = new Set(docs.map((doc) => doc.id));
  for (const doc of docs) {
    const row = doc.data();
    const version = scoreVersionForScenario(row.scenarioId);
    if (
      row.outcome !== "completed" ||
      row.scoreVersion !== version - 1 ||
      !opening.has(scoreSeasonReleaseMarker(row.scenarioId, version))
    )
      continue;
    // A retry can resume after any individual create. Concurrent publishers
    // target the same document and neither can replace an existing score.
    const id = doc.id + "-v" + version;
    if (existing.has(id)) continue;
    try {
      await scores.doc(id).create({ ...row, scoreVersion: version });
    } catch (error) {
      if (error.code !== 6) throw error; // ALREADY_EXISTS
    }
  }
}

async function openScoreSeasons(markers, built, read) {
  const closed = [];
  for (const marker of markers)
    if (!(await marker.get()).exists) closed.push(marker);
  if (!closed.length) return;
  for (const file of ["index.html", "package.json"]) {
    const url =
      "https://electrifygame.com/" + (file === "index.html" ? "" : file);
    const live = await read(url);
    if (!live.ok || (await live.text()) !== built(file))
      throw new Error("Production does not serve the expected " + file);
  }
  await carrySeeds(closed);
  // Never replace an existing release record, including on a concurrent retry.
  for (const marker of closed) {
    try {
      await marker.create({ open: true });
    } catch (error) {
      if (error.code !== 6) throw error; // ALREADY_EXISTS
    }
    if (!(await marker.get()).exists)
      throw new Error("Score season activation was not confirmed");
  }
}

async function main() {
  const fromFunctions = createRequire(
    path.resolve("firebase/functions/package.json"),
  );
  const { cert, initializeApp } = fromFunctions("firebase-admin/app");
  const { getFirestore } = fromFunctions("firebase-admin/firestore");
  const account = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (
    account.project_id !== "electrify-game" ||
    process.env.FIRESTORE_EMULATOR_HOST
  )
    throw new Error("Expected production Firebase identity");
  const credential = cert(account);
  const app = initializeApp({ credential, projectId: account.project_id });
  const markers = scoreSeasonReleaseMarkers().map((id) =>
    getFirestore(app).doc("scoreSeasons/" + id),
  );
  const read = (url, options) =>
    fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      ...options,
    });
  if (process.argv[2] === "--preflight") {
    if (
      (await Promise.all(markers.map((marker) => marker.get()))).every(
        (snapshot) => snapshot.exists,
      )
    )
      return;
    const permissions = [
      "datastore.entities.create",
      "datastore.entities.list",
    ];
    const token = await credential.getAccessToken();
    const result = await read(
      "https://cloudresourcemanager.googleapis.com/v1/projects/electrify-game:testIamPermissions",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ permissions }),
      },
    );
    const granted = result.ok ? (await result.json()).permissions : [];
    if (!permissions.every((permission) => granted?.includes(permission)))
      throw new Error(
        "Cannot confirm permissions to read seeds and open score seasons",
      );
    return;
  }
  if (process.argv.length !== 2)
    throw new Error("Unexpected release arguments");
  await openScoreSeasons(
    markers,
    (file) => fs.readFileSync(path.join("build", file), "utf8"),
    read,
  );
  process.stdout.write("Score season release markers confirmed.\n");
}

if (require.main === module)
  main().catch(() => {
    console.error(
      "Score season release verification failed. Check production identity, Firestore permissions and served build.",
    );
    process.exitCode = 1;
  });
module.exports = { openScoreSeasons };
