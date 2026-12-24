import { parseSave, serializeSave } from "./SaveGame";
import { assertSupportedSaveSchema } from "./SaveModel";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { createGame } from "./testing/Simulator";

const game = createGame({ scenarioId: 101, seed: 31337 });

it.each([
  undefined,
  SAVE_SCHEMA_VERSION - 1,
  SAVE_SCHEMA_VERSION + 1,
  -1,
  1.5,
  String(SAVE_SCHEMA_VERSION),
  null,
])(
  "rejects an unsupported or malformed schema %p without repairing it",
  (schemaVersion) => {
    const save = { ...serializeSave(game), schemaVersion };
    expect(parseSave(save)).toBeNull();
    expect(save.schemaVersion).toBe(schemaVersion);
    expect(parseSave(serializeSave(game))).not.toBeNull();
  },
);

it("validates new challenge metadata without rewriting an invalid run identity", () => {
  const save = JSON.parse(JSON.stringify(serializeSave(game)));
  save.game.challenge = {
    scenarioId: game.scenarioId,
    difficulty: game.difficulty,
    target: 400,
  };
  expect(parseSave(save)?.game.challenge).toEqual(save.game.challenge);
  const { scenarioId, seed, difficulty, compatibilityId } = game.runIdentity!;
  for (const challenge of [
    { ...save.game.challenge, difficulty: "CEO" },
    { run: { scenarioId, seed, difficulty, compatibilityId }, target: 400 },
  ]) {
    expect(
      parseSave({ ...save, game: { ...save.game, challenge } }),
    ).toBeNull();
  }
  save.game.runIdentity.compatibilityId = "different-rules";
  const original = JSON.stringify(save);
  expect(parseSave(save)).toBeNull();
  expect(JSON.stringify(save)).toBe(original);
});

it("distinguishes previous valid save versions from malformed metadata without migrating", () => {
  expect(() =>
    assertSupportedSaveSchema({ schemaVersion: SAVE_SCHEMA_VERSION - 1 }),
  ).toThrow("older, unsupported");
  expect(() =>
    assertSupportedSaveSchema({ schemaVersion: SAVE_SCHEMA_VERSION + 1 }),
  ).toThrow("newer version");
  expect(() =>
    assertSupportedSaveSchema({ schemaVersion: "48" }),
  ).not.toThrow();
});
