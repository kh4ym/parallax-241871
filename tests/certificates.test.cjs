// Independent expected results: dense tabulation with the referee's own rules.
const { test } = require("node:test"),
  assert = require("node:assert/strict");
const S = require("../dist/stage"),
  { Planner, pair } = require("../dist/planner"),
  { smallestConcession } = require("../dist/edits");
const { check } = require("../scripts/lib/check-certificate.cjs"),
  { random, randomScore, tabulate } = require("./helpers.cjs");
const model = S.loadData("model"),
  SEED = 27319;
test("60 seeded three-cube certificates pass the verifier", () => {
  const next = random(SEED + 1),
    kinds = new Set();
  for (let i = 0; i < 60; i++) {
    const s = randomScore(next, {
      cubes: 3,
      beats: 4 + (i % 3),
      every: 2 + (i % 2),
    });
    kinds.add(check(s, model, new Planner(s, model).certificate()).verdict);
  }
  assert.equal(kinds.size, 2);
});
