// Offline planning: node scripts/plan.cjs <score.json> [--model f] [--out certificate.json]
const fs = require("node:fs");
const {
  validateScore,
  loadData,
  applyEdits,
  identity,
} = require("../dist/stage");
const { Planner, pair, compare } = require("../dist/planner");
const { smallestConcession } = require("../dist/edits");
const arg = (n) => {
  const i = process.argv.indexOf("--" + n);
  return i < 0 ? null : process.argv[i + 1];
};
const score = JSON.parse(fs.readFileSync(process.argv[2]));
const model = arg("model")
  ? JSON.parse(fs.readFileSync(arg("model")))
  : loadData("model");
const errors = validateScore(score);
if (errors.length) {
  console.log(JSON.stringify({ valid: false, errors }, null, 2));
  process.exit(1);
}
const p = new Planner(score, model),
  r = p.recommend(p.root());
const out = {
  title: score.title,
  scoreId: identity(score),
  modelId: identity(model),
  uninterrupted: pair(p.solve(p.root(true))),
  guaranteed: r.guaranteed,
  target: r.target,
  worst: r.worst,
  fullExecution: r.uninterrupted,
  measure: p.measure(),
};
if (!r.feasible) {
  out.concession = smallestConcession(score);
  if (arg("revised") && out.concession.possible)
    fs.writeFileSync(
      arg("revised"),
      JSON.stringify(applyEdits(score, out.concession.edits), null, 2),
    );
} else out.comparison = compare(p);
if (arg("out"))
  fs.writeFileSync(
    arg("out"),
    JSON.stringify(new Planner(score, model).certificate()),
  );
console.log(JSON.stringify(out, null, 2));
