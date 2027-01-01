const R = require("../scripts/lib/referee.cjs");
/** Park-Miller generator, the same one the starter used for its data. */
const random = (seed) => (n) => (seed = (seed * 16807) % 2147483647) % n;
function randomScore(next, { cubes, beats, every }) {
  const draw = (k, max, avoid = []) => {
    const a = [];
    while (a.length < k) {
      const c = next(max);
      if (!a.includes(c) && !avoid.includes(c)) a.push(c);
    }
    return a;
  };
  const home = draw(cubes, 18),
    blocked = draw(2, 18, home);
  const score = {
    title: "Synthetic",
    home,
    blocked,
    seal: [next(5), 5 + next(5)],
    haze: Array.from({ length: beats }, () => next(26)),
    cues: [],
  };
  let c = home;
  for (let t = 1; t <= beats; t++) {
    const all = R.instructions(score, c);
    c = all[next(all.length)];
    if (t % every === 0 && t < beats)
      score.cues.push({
        tick: t,
        masks: R.screens(c).map((s) => [...s].sort((a, b) => a - b)),
      });
  }
  return score;
}
/** Exhaustive backward tabulation over every labelled pose, with no pruning. */
function tabulate(score, model) {
  const poses = [];
  const visit = (a) => {
    if (a.length === score.home.length) return poses.push(a);
    for (let c = 0; c < 18; c++)
      if (!a.includes(c) && !score.blocked.includes(c)) visit([...a, c]);
  };
  visit([]);
  const H = score.haze.length,
    less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  let next = new Map();
  for (const used of [0, 1])
    next.set(score.home.join() + "|" + used, { value: [0, 0] });
  const moves = new Map(
    poses.map((p) => [
      p.join(),
      R.instructions(score, p).sort((a, b) => {
        const i = a.findIndex((v, j) => v !== b[j]);
        return i < 0 ? 0 : a[i] - b[i];
      }),
    ]),
  );
  for (let t = H - 1; t >= 0; t--) {
    const now = new Map();
    for (const p of poses)
      for (const used of [0, 1]) {
        let best = null;
        for (const target of moves.get(p.join())) {
          let worst = [-1, -1];
          for (const o of R.possibleOutcomes(p, target, !!used)) {
            const r = R.play(score, model, t, p, target, o);
            const tail =
              !r.fail &&
              next.get(r.cells.join() + "|" + (used || o >= 0 ? 1 : 0));
            if (!tail) {
              worst = null;
              break;
            }
            const v = [tail.value[0] + r.energy, tail.value[1] + r.loss];
            if (less(worst, v)) worst = v;
          }
          if (worst && (!best || less(worst, best.value)))
            best = { value: worst, target };
        }
        if (best) now.set(p.join() + "|" + used, best);
      }
    next = now;
  }
  if (score.seal.every((s) => R.marks(score.home).has(s))) return null;
  return next.get(score.home.join() + "|0") ?? null;
}
module.exports = { random, randomScore, tabulate };
