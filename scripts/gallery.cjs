// Static placements for every cue: node scripts/gallery.cjs [score.json]
const fs = require("node:fs");
const { loadData, placements, project } = require("../dist/stage");
const score = process.argv[2]
  ? JSON.parse(fs.readFileSync(process.argv[2]))
  : loadData(process.env.SCORE === "tide" ? "tide" : "orbit");
console.log(
  JSON.stringify(
    score.cues.map((c) => {
      const p = placements(score, c.masks);
      return {
        tick: c.tick,
        occupiedSets: p.sets.length,
        labelAssignments: p.assignments.length,
        examples: p.assignments
          .slice(0, 6)
          .map((cells) => ({ cells, wall: project(cells)[3] })),
      };
    }),
    null,
    2,
  ),
);
