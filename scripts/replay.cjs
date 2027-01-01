// Separate reconstruction. Uses only the referee, never the application code.
// node scripts/replay.cjs <journal.json|report.json> [version] [--score f] [--model f]
const fs = require("node:fs");
const R = require("./lib/referee.cjs");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const args = process.argv.slice(2);
const option = (n, d) => {
  const i = args.indexOf("--" + n);
  return i < 0 ? d : args.splice(i, 2)[1];
};
const scoreFile = option(
  "score",
  `data/${process.env.SCORE === "tide" ? "tide" : "orbit"}.json`,
);
const modelFile = option("model", "data/model.json");
const input = read(args[0]);
const events = Array.isArray(input) ? input : input.events;
const score = input.score ?? read(scoreFile),
  model = input.model ?? read(modelFile);
const at = Number(args[1] ?? events.length);
if (!Number.isInteger(at) || at < 0 || at > events.length)
  throw Error("Unknown version " + args[1]);
if (
  events[0]?.scoreId &&
  (events[0].scoreId !== R.id(score) || events[0].modelId !== R.id(model))
)
  throw Error(
    "The journal names another score or model; pass --score and --model",
  );
let s = {
  phase: "Dark",
  version: 0,
  pending: [],
  tick: 0,
  cells: score.home,
  energy: 0,
  loss: 0,
  fault: false,
  previous: null,
};
const roles = {
  open: "director",
  queue: "director",
  record: "operator",
  submit: "director",
  publish: "critic",
};
let divergence = null;
for (const e of events.slice(0, at)) {
  const c = e.command,
    stop = (why) => {
      throw Error(`Version ${e.version}: ${why}`);
    };
  if (e.version !== s.version + 1 || c.version !== s.version)
    stop("out of order");
  if (e.actor !== roles[c.action]) stop(`${e.actor} may not ${c.action}`);
  const phase = {
    open: "Dark",
    queue: "Live",
    record: "Pending",
    submit: "Live",
    publish: "Review",
  }[c.action];
  if (s.phase !== phase) stop(`${c.action} while ${s.phase}`);
  if (c.action === "queue") {
    const g = R.geometry(score, s.cells, c.target);
    if (g) stop("illegal target: " + g);
    s = { ...s, phase: "Pending", pending: c.target };
  } else if (c.action === "record") {
    if (!R.possibleOutcomes(s.cells, s.pending, s.fault).includes(c.stall))
      stop("outcome not permitted");
    const p = R.play(score, model, s.tick, s.cells, s.pending, c.stall);
    if (p.fail) stop("performance ends in " + p.fail);
    s = {
      ...s,
      phase: "Live",
      pending: [],
      tick: s.tick + 1,
      previous: s.cells,
      cells: p.cells,
      energy: s.energy + p.energy,
      loss: s.loss + p.loss,
      fault: s.fault || c.stall >= 0,
    };
  } else
    s = {
      ...s,
      phase: { open: "Live", submit: "Review", publish: "Published" }[c.action],
    };
  s.version = e.version;
  if (e.snapshot && !divergence)
    for (const k of Object.keys(s))
      if (JSON.stringify(e.snapshot[k]) !== JSON.stringify(s[k])) {
        divergence = {
          version: e.version,
          field: k,
          recorded: e.snapshot[k],
          recalculated: s[k],
        };
        break;
      }
}
if (!divergence && input.state && at === events.length)
  for (const k of Object.keys(s))
    if (JSON.stringify(input.state[k]) !== JSON.stringify(s[k])) {
      divergence = {
        version: at,
        field: k,
        recorded: input.state[k],
        recalculated: s[k],
      };
      break;
    }
const wall = [
  ...new Set([...(s.previous ? R.marks(s.previous) : []), ...R.marks(s.cells)]),
].sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      agreement: !divergence,
      earliestDivergence: divergence,
      scoreId: R.id(score),
      modelId: R.id(model),
      state: s,
      visibleWall: wall,
      next:
        {
          Dark: "director",
          Live: "director",
          Pending: "operator",
          Review: "critic",
        }[s.phase] ?? null,
    },
    null,
    2,
  ),
);
if (divergence) process.exitCode = 1;
