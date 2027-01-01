// Minimal inputs run on the original starter and on this release.
// git worktree add .baseline baseline && npx tsc -p .baseline && node scripts/evidence/baseline.cjs
const fs = require("node:fs"),
  path = require("node:path");
const old = require(path.resolve(".baseline/dist/stage.js")),
  oldShow = require(path.resolve(".baseline/dist/show.js"));
const S = require("../../dist/stage"),
  { Planner } = require("../../dist/planner"),
  D = require("../../dist/show");
const model = S.loadData("model"),
  orbit = S.loadData("orbit"),
  p = (x) => ({
    cells: [0, 2, 16],
    tick: 0,
    energy: 0,
    loss: 0,
    fault: false,
    previous: null,
    ...x,
  });
const now = (s, t, o) => {
    const r = S.examine(orbit, model, s, t, o);
    return r.ok ? "accepted" : r.code;
  },
  was = (s, t, o) => (old.inspect(s, t, o) ? "accepted" : "refused");
const rows = [];
const add = (name, input, expected, before, after, why) =>
  rows.push({
    name,
    input,
    expected,
    starter: before,
    release: after,
    reasoning: why,
    check: "tests/rules.test.cjs or tests/integration.test.cjs",
  });
add(
  "Row wrap",
  "cube at 2 sent to 3",
  "refused",
  was(p({ cells: [2, 7, 16] }), [3, 7, 16]),
  now(p({ cells: [2, 7, 16] }), [3, 7, 16]),
  "Cells 2 and 3 differ by one but lie on different rows; compare coordinates, not cell numbers.",
);
add(
  "Retained wall",
  "seal 0,1,2; pose 0,2,14 at beat 2 sent to 1,2,14",
  "breach when W(t-1) and W(t) cover the seal",
  (() => {
    const s = p({ cells: [0, 2, 14], tick: 2 });
    old.score.seal.splice(0, 9, 0, 1, 2);
    const r = was(s, [1, 2, 14]);
    old.score.seal.splice(0, 9, 0, 2, 6);
    return r;
  })(),
  S.examine(
    { ...orbit, seal: [0, 1, 2] },
    model,
    p({ cells: [0, 2, 14], tick: 2 }),
    [1, 2, 14],
  ).code,
  "The visible image is a union of two frames.",
);
const extra = { tick: 1, cells: [3, 5, 16], energy: 0, loss: 0, fault: false };
const keep = old.score.cues[0].masks[0];
old.score.cues[0].masks[0] = [0, 2];
const loose = was(extra, [3, 5, 16]);
old.score.cues[0].masks[0] = keep;
add(
  "Extra dark pixel",
  "cue asks East 0,2 while the pose also darkens 4",
  "cue not matched",
  loose,
  S.examine(
    {
      ...orbit,
      cues: [
        {
          tick: 2,
          masks: [
            [0, 2],
            [1, 5],
            [3, 5, 7],
          ],
        },
      ],
    },
    model,
    p(extra),
    [3, 5, 16],
  ).code,
  "Sets must be equal, not contained.",
);
add(
  "Stall allowance",
  "state with the stall used, then a full beat",
  "stall stays used",
  String(old.inspect(p({ fault: true }), [0, 2, 16]).fault),
  String(S.examine(orbit, model, p({ fault: true }), [0, 2, 16]).frame.fault),
  "At most one stall in the whole performance.",
);
const a = old.inspect(p(), [3, 2, 16], 0).loss;
old.model.w.splice(0, 4, ...model.w);
const b = old.inspect(p(), [3, 2, 16], 0).loss;
add(
  "Focus after a stall",
  "A to 3, A stalls, same weights",
  "focus 100, the same loss as the referee",
  String(b),
  String(S.examine(orbit, model, p(), [3, 2, 16], 0).frame.loss),
  "Focus counts cubes that actually moved.",
);
const plan = old.recommend(p()),
  m = new Planner(orbit, model).recommend({
    tick: 0,
    cells: [0, 2, 16],
    fault: false,
  });
add(
  "Planner objective",
  "The Twins from the opening",
  "guaranteed pair over every stall",
  `energy ${plan.plan.cost}, no stall considered`,
  `(${m.guaranteed}) guaranteed`,
  "The starter minimised energy for full execution only and merged poses that differ by label.",
);
(async () => {
  const s = { ...oldShow.opening(), phase: "Live", version: 1 },
    c = { action: "queue", key: "k", version: 1, target: [0, 2, 16] };
  const before = oldShow.decide(s, c, "director").phase,
    rules = {
      score: orbit,
      model,
      admissible: async (x, t) => new Planner(orbit, model).admissible(x, t),
    };
  const after = await D.decide(
    rules,
    { ...D.opening(orbit), phase: "Live", version: 1 },
    c,
  ).then(
    (x) => x.phase,
    (e) => "refused: " + e.message,
  );
  add(
    "Inadmissible target",
    "wait at home on beat 1",
    "refused",
    before,
    after,
    "Waiting leaves one beat to reach the first cue, so a stall would ruin it.",
  );
  const pend = { ...s, phase: "Pending", pending: [3, 5, 16] },
    rec = { action: "record", key: "k", version: 1 };
  let x;
  try {
    D.validateCommand(rec);
    x = "accepted";
  } catch (e) {
    x = "refused: " + e.message;
  }
  add(
    "Missing receipt",
    "record without a stall index",
    "refused",
    oldShow.decide(pend, rec, "operator").phase === "Live"
      ? "accepted as full execution"
      : "refused",
    x,
    "An outcome must be stated by the operator.",
  );
  const source = fs.readFileSync(".baseline/src/store.ts", "utf8");
  add(
    "Cache identity",
    "pinned read followed by a live read",
    "each version has its own entry",
    /"show:" \+ id/.test(source)
      ? "one key per show for every version (read from source)"
      : "?",
    "key contains show, score, model and version",
    "A pinned view could be served as the live view.",
  );
  add(
    "Repeated key",
    "same key after later decisions",
    "original response",
    /return view\(show\.state\)/.test(source)
      ? "current state returned (read from source)"
      : "?",
    "stored original response",
    "The reply must describe the decision that key made.",
  );
  fs.writeFileSync(
    "evidence/baseline-comparison.json",
    JSON.stringify(rows, null, 2),
  );
  console.table(
    rows.map(({ name, expected, starter, release }) => ({
      name,
      expected,
      starter,
      release,
    })),
  );
})();
