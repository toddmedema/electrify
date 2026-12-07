const fs = require("node:fs");
const { randomUUID } = require("node:crypto");

// The picker and later generator runs must only see complete binaries and manifests.
function writeWeatherFile(filename, data) {
  const staging = `${filename}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(staging, data, { flag: "wx" });
    fs.renameSync(staging, filename);
  } finally {
    fs.rmSync(staging, { force: true });
  }
}

module.exports = { writeWeatherFile };
