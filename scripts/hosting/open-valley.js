// The production publisher installs firebase-admin with the functions lockfile.
const { createRequire } = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

async function openValley(marker, built, read) {
  if ((await marker.get()).exists) return;
  for (const file of ["index.html", "package.json"]) {
    const url =
      "https://electrifygame.com/" + (file === "index.html" ? "" : file);
    const live = await read(url);
    if (!live.ok || (await live.text()) !== built(file))
      throw new Error("Production does not serve the expected " + file);
  }
  // Never replace an existing release record, including on a concurrent retry.
  try {
    await marker.create({ open: true });
  } catch (error) {
    if (error.code !== 6) throw error; // ALREADY_EXISTS
  }
  if (!(await marker.get()).exists)
    throw new Error("Valley activation was not confirmed");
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
  const marker = getFirestore(app).doc("scoreSeasons/116-v3");
  const read = (url, options) =>
    fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      ...options,
    });
  if (process.argv[2] === "--preflight") {
    if ((await marker.get()).exists) return;
    const permission = "datastore.entities.create";
    const token = await credential.getAccessToken();
    const result = await read(
      "https://cloudresourcemanager.googleapis.com/v1/projects/electrify-game:testIamPermissions",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ permissions: [permission] }),
      },
    );
    if (!result.ok || !(await result.json()).permissions?.includes(permission))
      throw new Error(
        "Cannot confirm permission to create the Valley release marker",
      );
    return;
  }
  if (process.argv.length !== 2)
    throw new Error("Unexpected release arguments");
  await openValley(
    marker,
    (file) => fs.readFileSync(path.join("build", file), "utf8"),
    read,
  );
  process.stdout.write("Across the Valley v3 release marker confirmed.\n");
}

if (require.main === module)
  main().catch(() => {
    console.error(
      "Valley release verification failed. Check production identity, Firestore permissions and served build.",
    );
    process.exitCode = 1;
  });
module.exports = { openValley };
