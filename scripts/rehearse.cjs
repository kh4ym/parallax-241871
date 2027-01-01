const fs = require("node:fs");
const { opening } = require("../dist/show");
const { score, inspect, project } = require("../dist/stage");
const input = JSON.parse(
  fs.readFileSync(process.argv[2] || "data/premiere.json"),
);
const frames = input
  .filter((row) => row.action === "queue")
  .map((row) => row.target);
const traces = [];
function follow(state, stall, trace) {
  const t = state.tick;
  if (t === frames.length) {
    const closed = state.cells.every((p, i) => score.home[i] === p);
    traces.push({
      stall,
      trace,
      closed,
      energy: state.energy,
      loss: state.loss,
    });
    return;
  }
  const target = frames[t],
    choices = [-1];
  if (!stall)
    target.forEach((v, i) => {
      if (v !== state.cells[i]) choices.push(i);
    });
  for (const outcome of choices) {
    const event =
      outcome === -1
        ? stall
        : { tick: t + 1, label: String.fromCharCode(65 + outcome) };
    const next = inspect(state, target, outcome);
    if (!next) {
      traces.push({ stall: event, trace, stoppedAt: t + 1, closed: false });
      continue;
    }
    const masks = project(next.cells);
    const prior = project(state.cells)[3];
    const salt = Array.from(new Set([...prior, ...masks[3]])).sort(
      (a, b) => a - b,
    );
    const row = {
      tick: t + 1,
      target,
      outcome,
      cells: next.cells,
      masks,
      salt,
      energy: next.energy,
      loss: next.loss,
    };
    follow(next, event, [...trace, row]);
  }
}
follow(opening(), null, []);
const report = {
  score: score.title,
  frames: frames.length,
  branches: traces.length,
  completed: traces.filter((t) => t.closed).length,
  traces,
};
console.log(JSON.stringify(report, null, 2));
