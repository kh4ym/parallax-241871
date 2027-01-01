const { score, project } = require("../dist/stage");
function catalogue(cue) {
  const poses = [],
    occupancy = new Map();
  function visit(a) {
    if (a.length === score.home.length) {
      const masks = project(a);
      if (!cue.masks.every((m, i) => m.every((p) => masks[i].includes(p))))
        return;
      const key = [...a].sort((a, b) => a - b).join("/");
      occupancy.set(key, (occupancy.get(key) || 0) + 1);
      poses.push({ cells: a, wall: masks[3] });
      return;
    }
    for (let i = 0; i < 18; i++) {
      if (score.blocked.includes(i) || a.includes(i)) continue;
      visit([...a, i]);
    }
  }
  visit([]);
  return {
    tick: cue.tick,
    placements: poses.length,
    sculptures: occupancy.size,
    examples: poses.slice(0, 6),
  };
}
console.log(JSON.stringify(score.cues.map(catalogue), null, 2));
