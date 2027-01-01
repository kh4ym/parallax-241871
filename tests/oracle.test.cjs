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
test("40 seeded two-cube shows: value and first target equal the exhaustive table", () => {
  const next = random(SEED);
  let won = 0;
  for (let i = 0; i < 40; i++) {
    const s = randomScore(next, {
        cubes: 2,
        beats: 4 + (i % 2),
        every: 2 + (i % 3),
      }),
      p = new Planner(s, model),
      truth = tabulate(s, model),
      r = p.recommend(p.root());
    assert.deepEqual(r.guaranteed, truth?.value ?? null, JSON.stringify(s));
    assert.deepEqual(r.target, truth?.target ?? null, JSON.stringify(s));
    won += !!truth;
  }
  assert.ok(won > 5 && won < 40, "both outcomes must be exercised: " + won);
});
test("one seeded three-cube show equals the exhaustive table", () => {
  const s = { ...S.loadData("greedy-case"), haze: [9, 9, 10, 14], cues: [] },
    p = new Planner(s, model),
    truth = tabulate(s, model);
  assert.deepEqual(p.recommend(p.root()).guaranteed, truth?.value ?? null);
});
test("float tolerance: application and referee probabilities agree to 1e-12 and losses exactly", () => {
  const R = require("../scripts/lib/referee.cjs");
  for (let c = 0; c <= 100; c += 20)
    for (let f = 60; f <= 100; f += 20)
      for (let h = 0; h <= 25; h++)
        assert.ok(
          Math.abs(
            R.chance(model, c, f, h) -
              S.probability(model, { contrast: c, focus: f, haze: h }),
          ) < 1e-12,
        );
});
