import { canStartLightweightHome } from "./HomeEligibility";
import { ACHIEVEMENT_STORAGE_KEY } from "./achievements/StorageKey";
import { emptyRecord } from "./achievements/Progress";

jest.mock("./WebAuth", () => ({
  hasStoredWebAccount: jest.fn().mockResolvedValue(false),
}));
const inventory = jest.fn();
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  Object.defineProperty(window, "indexedDB", {
    configurable: true,
    value: { databases: inventory },
  });
  inventory.mockResolvedValue([]);
});
it("uses the small entry only for visitors with no local save database", async () => {
  expect(await canStartLightweightHome()).toBe(true);
  inventory.mockResolvedValue([{ name: "electrify-saves" }]);
  expect(await canStartLightweightHome()).toBe(false);
});
it("uses the full menu when the player has legacy tutorial plays", async () => {
  localStorage.setItem(
    "plays",
    JSON.stringify({
      plays: [{ scenarioId: 0, timesPlayed: 1, date: "2026-11-18" }],
    }),
  );
  expect(await canStartLightweightHome()).toBe(false);
});
it("uses the full menu for guest tutorial progress held only in the journal", async () => {
  localStorage.setItem(
    ACHIEVEMENT_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      guest: { ...emptyRecord(), tutorials: [0] },
      accounts: {},
    }),
  );
  expect(await canStartLightweightHome()).toBe(false);
});
it("keeps the lightweight entry for empty guest progress and signed-out account history", async () => {
  localStorage.setItem(
    ACHIEVEMENT_STORAGE_KEY,
    JSON.stringify({ version: 1, guest: emptyRecord(), accounts: {} }),
  );
  expect(await canStartLightweightHome()).toBe(true);
  localStorage.setItem(
    ACHIEVEMENT_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      guest: emptyRecord(),
      accounts: { alice: { ...emptyRecord(), tutorials: [0, 1] } },
    }),
  );
  expect(await canStartLightweightHome()).toBe(true);
});
it.each([
  ["invalid JSON", "{"],
  [
    "a future device version",
    JSON.stringify({
      version: 2,
      guest: emptyRecord(),
      accounts: {},
    }),
  ],
  [
    "an unknown tutorial",
    JSON.stringify({
      version: 1,
      guest: { ...emptyRecord(), tutorials: [999] },
      accounts: {},
    }),
  ],
])(
  "uses the full entry without rewriting a journal with %s",
  async (_, raw) => {
    localStorage.setItem(ACHIEVEMENT_STORAGE_KEY, raw);
    expect(await canStartLightweightHome()).toBe(false);
    expect(localStorage.getItem(ACHIEVEMENT_STORAGE_KEY)).toBe(raw);
  },
);
it("keeps direct game links, saved preferences and unavailable inventories on the full entry", async () => {
  window.history.replaceState(null, "", "/?scenario=107");
  expect(await canStartLightweightHome()).toBe(false);
  window.history.replaceState(null, "", "/");
  localStorage.setItem("interfaceScale", "1.5");
  expect(await canStartLightweightHome()).toBe(false);
  localStorage.clear();
  inventory.mockRejectedValue(new Error("denied"));
  expect(await canStartLightweightHome()).toBe(false);
});

it("keeps Safari-style installed sessions on the full startup", async () => {
  Object.defineProperty(navigator, "standalone", {
    configurable: true,
    value: true,
  });
  try {
    expect(await canStartLightweightHome()).toBe(false);
  } finally {
    Reflect.deleteProperty(navigator, "standalone");
  }
});
