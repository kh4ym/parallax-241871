const { test, describe } = require("node:test"),
  assert = require("node:assert/strict");
const S = require("../dist/stage"),
  { Planner, compare, pair } = require("../dist/planner"),
  { smallestConcession } = require("../dist/edits");
const { check, Rejected } = require("../scripts/lib/check-certificate.cjs");
const R = require("../scripts/lib/referee.cjs");
const model = S.loadData("model"),
  orbit = S.loadData("orbit"),
  tide = S.loadData("tide");
const open = {
  home: [0, 2, 16],
  blocked: [],
  seal: [9],
  haze: [2, 2, 2, 2, 2, 2],
  cues: [],
  title: "Open",
};
const at = (cells, x = {}) => ({
  cells,
  tick: 0,
  energy: 0,
  loss: 0,
  fault: false,
  previous: null,
  ...x,
});
const codeOf = (score, s, t, o) => S.examine(score, model, s, t, o).code;

describe("geometry and motion", () => {
  test("cell numbers map to coordinates", () => {
    assert.deepEqual(S.coord(0), [0, 0, 0]);
    assert.deepEqual(S.coord(16), [1, 2, 1]);
    assert.deepEqual(S.coord(17), [2, 2, 1]);
  });
  test("four projections of the opening, worked by hand", () =>
    assert.deepEqual(S.project([0, 2, 16]), [
      [0, 2, 4],
      [0, 5],
      [0, 2, 7],
      [0, 2, 8],
    ]));
  test("a step may not wrap from one row to the next", () =>
    assert.equal(codeOf(open, at([2, 7, 16]), [3, 7, 16]), "step"));
  test("a step may not wrap from one level to the next", () =>
    assert.equal(codeOf(open, at([6, 2, 16]), [9, 2, 16]), "step"));
  test("two cubes may not exchange cells", () =>
    assert.equal(codeOf(open, at([0, 1, 16]), [1, 0, 16]), "exchange"));
  test("a cube may enter a cell vacated on the same beat", () =>
    assert.equal(codeOf(open, at([0, 1, 16]), [1, 2, 16]), ""));
  test("the stall of the leading cube is a collision", () =>
    assert.equal(codeOf(open, at([0, 1, 16]), [1, 2, 16], 1), "collision"));
  test("three movers are refused", () =>
    assert.equal(codeOf(open, at([0, 2, 16]), [1, 5, 13]), "movers"));
  test("a stationary cube cannot stall, and only one stall is allowed", () => {
    assert.equal(codeOf(open, at([0, 2, 16]), [1, 2, 16], 1), "stall-idle");
    assert.equal(
      codeOf(open, at([0, 2, 16], { fault: true }), [1, 2, 16], 0),
      "stall-used",
    );
  });
  test("a used stall stays used on later beats", () =>
    assert.equal(
      S.examine(open, model, at([0, 2, 16], { fault: true }), [1, 2, 16]).frame
        .fault,
      true,
    ));
});
describe("images, wall and cost", () => {
  test("an extra dark pixel breaks a cue", () => {
    const score = { ...open, cues: [{ tick: 1, masks: [[0], [0], [0]] }] };
    const r = S.examine(score, model, at([0, 2, 16]), [0, 2, 16]);
    assert.equal(r.code, "cue");
    assert.deepEqual(r.cueDiff[0].extra, [2, 4]);
  });
  test("the caretaker's seal needs two frames", () => {
    const studio = { ...open, seal: [0, 1, 2] };
    assert.equal(codeOf(studio, at([0, 2, 16]), [3, 2, 16]), "breach");
    assert.equal(codeOf(studio, at([0, 2, 16]), [3, 2, 16], 0), "");
  });
  test("a stalled move still costs its energy but does not reduce focus", () => {
    const full = S.examine(open, model, at([0, 2, 16]), [9, 2, 16]),
      stall = S.examine(open, model, at([0, 2, 16]), [9, 2, 16], 0);
    assert.equal(full.immediate[0], 2);
    assert.equal(stall.immediate[0], 2);
    assert.equal(
      stall.immediate[1],
      Math.floor(1000 * (1 - R.chance(model, 60, 100, 2)) + 0.5),
    );
    assert.equal(
      full.immediate[1],
      Math.floor(1000 * (1 - R.chance(model, 60, 80, 2)) + 0.5),
    );
  });
  test("halves round upward", () =>
    assert.equal(
      S.beatLoss({ version: "x", kind: "constant", p: 0.9375 }, 1, 0, 0),
      63,
    ));
  test("placements separate occupied sets from label assignments", () => {
    const p = S.placements(orbit, orbit.cues[0].masks);
    assert.deepEqual([p.sets, p.assignments.length], [[[3, 5, 16]], 6]);
  });
  test("identical looking placements stay distinct", () => {
    const p = S.placements(
      { ...open, home: [0, 1, 2, 3] },
      S.project([0, 4, 10, 12]).slice(0, 3),
    );
    assert.ok(p.sets.length > 1);
    for (const s of p.sets)
      assert.deepEqual(
        S.project(s).slice(0, 3),
        S.project([0, 4, 10, 12]).slice(0, 3),
      );
  });
});
describe("score validation", () => {
  const bad = (x, text) =>
    assert.ok(
      S.validateScore({ ...orbit, ...x }).some((e) => e.includes(text)),
      text,
    );
  test("supplied scores are valid", () => {
    assert.deepEqual(S.validateScore(orbit), []);
    assert.deepEqual(S.validateScore(tide), []);
  });
  test("each malformed field is reported", () => {
    bad({ home: [0, 0, 1] }, "duplicate");
    bad({ home: [4, 2, 16] }, "blocked");
    bad({ seal: [] }, "seal");
    bad({ haze: [1, 2, 3] }, "haze");
    bad({ haze: [1, 2, 3, 26] }, "haze");
    bad({ extra: 1 }, "extra");
    bad({ cues: [orbit.cues[1], orbit.cues[0]] }, "increase");
    bad({ cues: [{ tick: 1, masks: [[1, 1], [], []] }] }, "duplicate");
    bad({ cues: [{ tick: 1, masks: [[6], [], []] }] }, "0 to 5");
  });
  test("an unattainable image is well formed and reaches the analysis", () => {
    const s = { ...orbit, cues: [{ tick: 2, masks: [[0], [5], [8]] }] };
    assert.deepEqual(S.validateScore(s), []);
    const p = new Planner(s, model);
    assert.equal(p.solve(p.root()), Infinity);
  });
});
describe("policy and certificates", () => {
  for (const score of [orbit, tide])
    test(score.title + ": certificate is accepted as optimal", () => {
      const r = check(score, model, new Planner(score, model).certificate());
      assert.equal(r.verdict, "guaranteed");
      assert.equal(r.optimal, true);
    });
  const altered = (change, text) => {
    const c = new Planner(orbit, model).certificate();
    change(c);
    assert.throws(
      () => check(orbit, model, c),
      (e) => e instanceof Rejected && e.message.includes(text),
    );
  };
  test("verifier rejects an absent branch", () =>
    altered(
      (c) => delete c.policy[c.policy[c.root].outcomes["0"]],
      "absent branch",
    ));
  test("verifier rejects an altered value", () =>
    altered((c) => c.policy[c.root].value[1]--, "recomputed"));
  test("verifier rejects a cycle or wrong successor", () =>
    altered(
      (c) => (c.policy[c.root].outcomes["-1"] = c.root),
      "wrong successor",
    ));
  test("verifier rejects an inflated alternative", () =>
    altered((c) => {
      const k = Object.keys(c.table).find(
        (k) => c.table[k] === null && !k.startsWith("8") && !c.policy[k],
      );
      c.table[k] = [0, 0];
    }, "recorded value"));
  test("a legal but dearer policy is not called optimal", () => {
    const s = { ...open, haze: [2, 2, 2, 2] };
    const c = new Planner(s, model).certificate();
    assert.equal(check(s, model, c).value[0], 0);
    delete c.table;
    assert.equal(check(s, model, c).optimal, "not claimed");
  });
  test("the early matinee works uninterrupted but cannot be guaranteed", () => {
    const m = {
      ...orbit,
      cues: orbit.cues.map((c, i) => (i ? c : { ...c, tick: 1 })),
    };
    const p = new Planner(m, model);
    assert.ok(pair(p.solve(p.root(true))));
    assert.equal(p.solve(p.root()), Infinity);
    const cert = p.certificate();
    assert.equal(check(m, model, cert).verdict, "impossible");
    cert.refutations[cert.root].moves.pop();
    assert.throws(() => check(m, model, cert), /not accounted for/);
  });
  test("nearest-cue director fails where the policy is guaranteed", () => {
    const c = compare(new Planner(S.loadData("greedy-case"), model));
    assert.equal(c.policy.failures.length, 0);
    assert.ok(c.greedy.failures.length > 0);
  });
  test("an opening that shows the seal cannot be repaired by edits", () =>
    assert.equal(
      smallestConcession({ ...orbit, seal: [0, 2] }).possible,
      false,
    ));
});
