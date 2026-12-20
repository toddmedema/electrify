import manifest from "../data/RunCompatibility.json";
import { multiplayerUpdateRequired } from "./PublishedVersion";

jest.mock("../AppVersion", () => ({ APP_VERSION: "31dec26-2359" }));

let fetchRelease: jest.Mock;
beforeEach(() => {
  fetchRelease = jest.fn();
  global.fetch = fetchRelease;
});
const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

test.each([
  ["01jan27-0000", true],
  ["31dec26-2359", false],
  ["31dec26-2358", false],
  ["1.1.0", false],
])("checks whether web build %s is newer", async (version, required) => {
  fetchRelease.mockResolvedValue({ ok: true, json: async () => ({ version }) });
  await expect(multiplayerUpdateRequired(false)).resolves.toBe(required);
  expect(fetchRelease).toHaveBeenCalledWith(
    expect.stringMatching(/^\/package\.json\?check=\d+$/),
    expect.objectContaining({ cache: "no-store" }),
  );
});

test("web releases use co-op rules rather than the build timestamp when available", async () => {
  const rules = manifest.multiplayerCompatibilityId;
  fetchRelease.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      version: "01jan27-0000",
      multiplayerCompatibilityId: rules,
    }),
  });
  fetchRelease.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      version: "31dec26-2359",
      multiplayerCompatibilityId: rules.replace(/.$/, (last) =>
        last === "a" ? "b" : "a",
      ),
    }),
  });
  await expect(multiplayerUpdateRequired(false)).resolves.toBe(false);
  await expect(multiplayerUpdateRequired(false)).resolves.toBe(true);
});

test("checks Steam cross-play rules independently of when the depot was built", async () => {
  const rules = manifest.multiplayerCompatibilityId;
  fetchRelease.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      version: "01jan27-0000",
      multiplayerCompatibilityId: rules,
    }),
  });
  fetchRelease.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      version: "31dec26-2359",
      multiplayerCompatibilityId: rules.replace(/.$/, (last) =>
        last === "a" ? "b" : "a",
      ),
    }),
  });
  await expect(multiplayerUpdateRequired(true)).resolves.toBe(false);
  await expect(multiplayerUpdateRequired(true)).resolves.toBe(true);
  expect(fetchRelease).toHaveBeenCalledWith(
    "https://electrifygame.com/package.json",
    expect.objectContaining({ credentials: "omit" }),
  );
});

test("leaves multiplayer available when the release lookup fails", async () => {
  fetchRelease.mockRejectedValue(new Error("Offline"));
  await expect(multiplayerUpdateRequired(false)).resolves.toBe(false);
});
