const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ESLint } = require("eslint");

const eslint = new ESLint();
const simulationPaths = [
  "src/data/LintProbe.tsx",
  "src/engine/LintProbe.ts",
  "src/helpers/LintProbe.ts",
  "src/reducers/LintProbe.tsx",
  "src/SaveGame.tsx",
  "src/testing/LintProbe.tsx",
  "src/workers/LintProbe.worker.ts",
];

async function restrictions(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath });
  assert(
    !result.messages.some((message) => message.fatal),
    JSON.stringify(result.messages),
  );
  return result.messages.filter((message) =>
    ["no-restricted-properties", "no-restricted-syntax"].includes(
      message.ruleId,
    ),
  );
}

test("simulation lint rejects ambient draws, platform transcendentals, aliases and unsafe powers", async () => {
  for (const filePath of simulationPaths) {
    for (const expression of [
      "Math.random()",
      "Math['random']()",
      "Math.random",
      "Math.pow(2, exponent)",
      "Math['pow'](value, exponent)",
      "const { random: draw } = Math",
      "const { pow: power } = Math",
      "value ** exponent",
      "value ** -exponent",
      "value ** +exponent",
      "value ** !(exponent)",
      "value ** -(exponent + 1)",
      "value **= 2",
      "value ** 0.1",
      "value ** -0.1",
      "2 ** 0.1",
      "2 ** -0.1",
      "value ** 3",
      "value ** -2",
      // A pinned cross-platform mismatch in helpers/Pow.test.ts, missed by the old selector.
      "2.70816 ** 3.711",
      // Transcendentals round differently on arm64; helpers/Libm.test.ts pins examples.
      "Math.log(value)",
      "Math['exp'](value)",
      "Math.sin",
      "const { cos: cosine } = Math",
      "Math.atan2(y, x)",
      "Math.log10(value)",
      "Math.cbrt(value)",
    ]) {
      assert.equal(
        (await restrictions(expression + ";", filePath)).length,
        1,
        filePath + ": " + expression,
      );
    }
  }
});

test("qualified global Math access cannot bypass the direct-Math restrictions", async () => {
  for (const filePath of simulationPaths) {
    for (const globalName of ["globalThis", "window", "self", "global"]) {
      for (const code of [
        globalName + ".Math.random();",
        globalName + "['Math']['pow'](value, exponent);",
        "const { random: draw } = " + globalName + ".Math;",
        "const { Math: math } = " + globalName + ";",
      ])
        assert.equal(
          (await restrictions(code, filePath)).length,
          1,
          filePath + ": " + code,
        );
    }
  }
});

test("simulation lint permits deterministic helpers, exact Math, squares and exact powers of two", async () => {
  const code = `import { pow } from "./Pow";
    import { log, sin } from "./Libm";
    import { randomAt, normalAt, RANDOM_STREAM } from "./Math";
    export const values = [pow(2, exponent), randomAt(seed, RANDOM_STREAM.economy, 0),
      normalAt(seed, RANDOM_STREAM.weather, 0), sin(value) ** 2, log(value),
      value ** 2, value ** 2.0, 2 ** 0, 2 ** 32, 2 ** -1022, 2 ** +32, 2 ** 1_009,
      Math.max(value, 0), Math.sqrt(value), Math.hypot(x, y), Math.PI];`;
  for (const filePath of simulationPaths)
    assert.deepEqual(await restrictions(code, filePath), [], filePath);
});

test("simulation lint keeps test and spec oracles and presentation math outside its scope", async () => {
  for (const filePath of [
    "src/helpers/LintProbe.test.tsx",
    "src/helpers/LintProbe.spec.ts",
    "src/data/LintProbe.spec.tsx",
    "src/reducers/LintProbe.spec.tsx",
    "src/testing/LintProbe.sim.test.tsx",
    "src/testing/LintProbe.spec.ts",
    "src/workers/LintProbe.spec.ts",
    "src/components/base/LintProbe.tsx",
  ])
    assert.deepEqual(
      await restrictions(
        "Math.random(); Math.pow(2, exponent); Math.log(value); value ** -exponent; globalThis.Math.random();",
        filePath,
      ),
      [],
      filePath,
    );
});

async function importRestrictions(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath });
  assert(
    !result.messages.some((message) => message.fatal),
    JSON.stringify(result.messages),
  );
  return result.messages.filter(
    (message) => message.ruleId === "no-restricted-imports",
  );
}

// Static imports and re-exports are the only forms the engine uses. The rule does not see
// require() or import(), so a new use of either needs its own check.
test("engine lint rejects imports of the store, reducers, clock and screens", async () => {
  for (const code of [
    'import { gameSlice } from "../reducers/Game";',
    'import { store } from "../Store";',
    'import { registry } from "../StoreRegistry";',
    'import { clock } from "../LiveClock";',
    'import { GameCard } from "../components/base/GameCard";',
    'import React from "react";',
    'import { useSelector } from "react-redux";',
    'import { Button } from "@mui/material";',
    'import type { RootState } from "../Store";',
    'export { gameSlice } from "../reducers/Game";',
  ])
    assert.equal(
      (await importRestrictions(code, "src/engine/LintProbe.ts")).length,
      1,
      code,
    );
});

test("engine lint permits helpers, data, types and Immer's current", async () => {
  const code = `import { current, isDraft } from "@reduxjs/toolkit";
    import cloneDeep from "lodash.clonedeep";
    import { pow } from "../helpers/Pow";
    import { FACILITIES } from "../data/Facilities";
    import type { GameType } from "../Types";
    import { settleProjectLoan } from "./Loans";
    export const values = [current, isDraft, cloneDeep, pow, FACILITIES, settleProjectLoan];`;
  assert.deepEqual(
    await importRestrictions(code, "src/engine/LintProbe.ts"),
    [],
  );
});

test("the engine import boundary stays out of screens, reducers and engine tests", async () => {
  const code =
    'import React from "react"; import { store } from "../Store"; import { gameSlice } from "../reducers/Game";';
  for (const filePath of [
    "src/components/base/LintProbe.tsx",
    "src/reducers/LintProbe.tsx",
    "src/engine/LintProbe.test.ts",
  ])
    assert.deepEqual(await importRestrictions(code, filePath), [], filePath);
});
