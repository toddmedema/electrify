const { test } = require("node:test");
const assert = require("node:assert/strict");
const { observeUntil } = require("../../e2e/observe-until.ts");

test("the host can appear after the last clock check before 120 seconds", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const host = Promise.withResolvers();
  let observations = 0;
  await observeUntil(
    host.promise,
    async () => {
      observations++;
      // The host appears before the deadline but the next poll would be too late.
      now = 119999;
      host.resolve();
    },
    async () => now === 119999,
  );
  assert.equal(observations, 1);
});

test("a clock failure interrupts the host wait", async () => {
  await assert.rejects(
    observeUntil(
      new Promise(() => {}),
      async () => {
        throw new Error("clock failed");
      },
      async () => false,
    ),
    /clock failed/,
  );
});

test("a host timeout stops further observations", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const host = Promise.withResolvers();
  let observations = 0;
  const waiting = observeUntil(
    host.promise,
    async () => {
      observations++;
    },
    async () => false,
  );
  await new Promise(setImmediate);
  host.reject(new Error("host timeout"));
  await assert.rejects(waiting, /host timeout/);
  t.mock.timers.runAll();
  await new Promise(setImmediate);
  assert.equal(observations, 1);
});

test("a pending observation can still fail after host visibility", async () => {
  const host = Promise.withResolvers();
  const clock = Promise.withResolvers();
  const waiting = observeUntil(
    host.promise,
    () => clock.promise,
    async () => false,
  );
  await new Promise(setImmediate);
  host.resolve();
  await new Promise(setImmediate);
  clock.reject(new Error("late failure"));
  await assert.rejects(waiting, /late failure/);
});
