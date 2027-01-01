// Every outcome trace of a command file: node scripts/rehearse.cjs data/premiere.json
const fs = require("node:fs");
const { loadData } = require("../dist/stage");
const { allTraces } = require("../dist/planner");
const score = loadData(process.env.SCORE === "tide" ? "tide" : "orbit");
const targets = JSON.parse(
  fs.readFileSync(process.argv[2] || "data/premiere.json"),
)
  .filter((r) => r.action === "queue")
  .map((r) => r.target);
const traces = allTraces(
  score,
  loadData("model"),
  (s) => targets[s.tick] ?? null,
);
console.log(
  JSON.stringify(
    {
      score: score.title,
      traces: traces.length,
      completed: traces.filter((t) => t.completed).length,
      results: traces,
    },
    null,
    2,
  ),
);
