const MAX_LIBRARY_BYTES = 64 * 1024 * 1024;

function libraryJson(library) {
  if (!library || typeof library !== "object" || library.version !== 1)
    throw new Error("Invalid desktop save library");
  const json = JSON.stringify(library);
  if (Buffer.byteLength(json) > MAX_LIBRARY_BYTES)
    throw new Error("The desktop save library is too large");
  return json;
}

function parseLibrary(json) {
  if (Buffer.byteLength(json) > MAX_LIBRARY_BYTES)
    throw new Error("The desktop save library is too large");
  const library = JSON.parse(json);
  libraryJson(library);
  return library;
}

module.exports = { MAX_LIBRARY_BYTES, libraryJson, parseLibrary };
