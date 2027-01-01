// Certificates, the matinee and Ferryman disputes, model and encore comparisons.
const fs = require("node:fs"),
  S = require("../../dist/stage"),
  { Planner, pair, compare } = require("../../dist/planner"),
  { smallestConcession } = require("../../dist/edits");
const m = S.loadData("model"),
  old = S.loadData("model-starter"),
  orbit = S.loadData("orbit"),
  tide = S.loadData("tide");
for (const d of ["certificates", "matinee", "ferryman"])
  fs.mkdirSync("evidence/" + d, { recursive: true });
const write = (f, x) =>
  fs.writeFileSync("evidence/" + f, JSON.stringify(x, null, 1) + "\n");
const first = (p) => p.recommend(p.root());
write("certificates/orbit.json", new Planner(orbit, m).certificate());
write("certificates/tide.json", new Planner(tide, m).certificate());
const bad = new Planner(orbit, m).certificate();
bad.policy[bad.root].value[1] -= 1;
write("certificates/altered.json", bad);
const study = (dir, score, note) => {
  const p = new Planner(score, m),
    concession = smallestConcession(score),
    revised = S.applyEdits(score, concession.edits),
    q = new Planner(revised, m);
  write(dir + "/score.json", score);
  write(dir + "/refutation.json", new Planner(score, m).certificate());
  write(dir + "/revised.json", revised);
  write(
    dir + "/revised-certificate.json",
    new Planner(revised, m).certificate(),
  );
  const out = {
    note,
    placements: score.cues.map((c) => {
      const x = S.placements(score, c.masks);
      return {
        beat: c.tick,
        sets: x.sets.length,
        assignments: x.assignments.length,
      };
    }),
    uninterrupted: pair(p.solve(p.root(true))),
    guaranteed: pair(p.solve(p.root())),
    concession,
    revisedGuarantee: pair(q.solve(q.root())),
  };
  write(dir + "/summary.json", out);
  return out;
};
const out = {};
out.matinee = study(
  "matinee",
  { ...orbit, cues: orbit.cues.map((c, i) => (i ? c : { ...c, tick: 1 })) },
  "The Twins with its first cue moved from beat 2 to beat 1",
);
out.ferryman = study(
  "ferryman",
  S.applyEdits(tide, [{ beat: 4, screen: 1, pixel: 4 }]),
  "The Ferryman with West pixel 4 toggled at beat 4",
);
out.models = {};
for (const [n, s] of [
  ["The Twins", orbit],
  ["The Ferryman", tide],
  ["The Hurried Director", S.loadData("greedy-case")],
]) {
  out.models[n] = {};
  for (const [k, model] of Object.entries({
    "visibility-2": m,
    "starter logit-1": old,
    "fixed p=0.5": { version: "fixed-half", kind: "constant", p: 0.5 },
  })) {
    const r = first(new Planner(s, model));
    out.models[n][k] = {
      target: r.target,
      guaranteed: r.guaranteed,
      uninterrupted: r.uninterrupted.total,
      possible: r.possible,
      admissible: r.admissible,
      worstStall: r.worst.beats
        .filter((b) => b.stall >= 0)
        .map((b) => `beat ${b.tick} cube ${S.label(b.stall)}`),
    };
  }
}
write("model-comparison.json", out.models);
write("policy-comparison.json", {
  orbit: compare(new Planner(orbit, m)),
  hurried: compare(new Planner(S.loadData("greedy-case"), m)),
});
const run = (stalls) => {
  let s = {
      cells: tide.home,
      tick: 0,
      energy: 0,
      loss: 0,
      fault: false,
      previous: null,
    },
    target;
  const rows = [];
  for (const c of S.loadData("encore")) {
    if (c.action === "queue") target = c.target;
    if (c.action === "record") {
      const r = S.examine(tide, m, s, target, stalls ? c.stall : -1);
      s = r.frame;
      rows.push({
        tick: s.tick,
        cells: s.cells,
        fault: s.fault,
        total: [s.energy, s.loss],
        ok: r.ok,
      });
    }
  }
  return rows;
};
const a = run(true),
  b = run(false),
  part = a.findIndex((x, i) => String(x.cells) !== String(b[i].cells)),
  back = a.findIndex(
    (x, i) => i > part && String(x.cells) === String(b[i].cells),
  ),
  p = new Planner(tide, m);
const rest = (x) => {
  const r = p.recommend({ tick: x.tick, cells: x.cells, fault: x.fault });
  return {
    fault: x.fault,
    possible: r.possible,
    admissible: r.admissible,
    target: r.target,
    guaranteed: r.guaranteed,
  };
};
out.encore = {
  recorded: a,
  uninterrupted: b,
  firstDivergence: a[part].tick,
  firstReturn: a[back].tick,
  continuations: { recorded: rest(a[back]), uninterrupted: rest(b[back]) },
};
write("encore-comparison.json", out.encore);
console.log(JSON.stringify(out));
