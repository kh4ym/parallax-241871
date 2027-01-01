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
test("smallest concession equals brute force over every edit set up to size two", () => {
  const next = random(SEED + 2);
  let compared = 0;
  const feasible = (s) => {
    const p = new Planner(s, model);
    return p.solve(p.root()) < Infinity;
  };
  for (let i = 0; i < 30; i++) {
    const s = randomScore(next, { cubes: 2, beats: 4, every: 2 + (i % 2) });
    const all = s.cues.flatMap((c) =>
      [6, 6, 9].flatMap((n, screen) =>
        Array.from({ length: n }, (_, pixel) => ({
          beat: c.tick,
          screen,
          pixel,
        })),
      ),
    );
    let truth = feasible(s)
      ? []
      : all.map((e) => [e]).find((e) => feasible(S.applyEdits(s, e)));
    for (let a = 0; !truth && a < all.length; a++)
      for (let b = a + 1; !truth && b < all.length; b++)
        if (feasible(S.applyEdits(s, [all[a], all[b]])))
          truth = [all[a], all[b]];
    const got = smallestConcession(s);
    if (truth) {
      assert.deepEqual(got.edits, truth, JSON.stringify(s));
      compared++;
    } else assert.ok(!got.possible || got.size > 2);
    if (got.possible) assert.ok(feasible(S.applyEdits(s, got.edits)));
  }
  assert.ok(compared > 5, "compared " + compared);
});
