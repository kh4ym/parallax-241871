"use strict";
// Independent statement of the operating agreement. It imports nothing from
// src or dist: cells are coordinate triples and images are sets of strings.
const crypto = require("node:crypto");
const at = (c) => ({ x: c % 3, y: ((c - (c % 3)) / 3) % 3, z: c > 8 ? 1 : 0 });
const num = (p) => p.x + 3 * p.y + 9 * p.z;
const sorted = (o) =>
  Array.isArray(o)
    ? o.map(sorted)
    : o && typeof o === "object"
      ? Object.fromEntries(
          Object.entries(o)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, sorted(v)]),
        )
      : o;
const id = (o) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify(sorted(o)))
    .digest("hex")
    .slice(0, 16);
const marks = (cells) => new Set(cells.map(at).map((p) => p.x + p.y + 5 * p.z));
const screens = (cells) => {
  const ps = cells.map(at);
  return [
    ps.map((p) => p.x + 3 * p.z),
    ps.map((p) => p.y + 3 * p.z),
    ps.map((p) => p.x + 3 * p.y),
  ].map((a) => new Set(a));
};
const equal = (set, list) =>
  set.size === new Set(list).size && list.every((v) => set.has(v));
const key = (t, cells, used) =>
  t + "|" + cells.join(",") + "|" + (used ? 1 : 0);
const parse = (k) => {
  const [t, c, u] = k.split("|");
  return { t: +t, cells: c.split(",").map(Number), used: u === "1" };
};
function chance(model, contrast, focus, haze) {
  if (model.kind === "constant") return model.p;
  let z;
  if (model.kind === "stumps") {
    const v = [1, contrast / 100, focus / 100, haze / 25];
    z = model.base;
    for (const s of model.stumps) z += v[s.f] > s.cut ? s.hi : s.lo;
  } else {
    const [b, c, f, h] = model.w;
    z = b + (c * contrast) / 100 + (f * focus) / 100 + (h * haze) / 25;
  }
  return 1 / (1 + Math.exp(-z));
}
// Swept motion: solve for a common instant instead of testing for a swap.
function meet(a0, a1, b0, b1) {
  const gap = ["x", "y", "z"].map((k) => a0[k] - b0[k]);
  const rate = ["x", "y", "z"].map((k) => a1[k] - a0[k] - (b1[k] - b0[k]));
  const i = rate.findIndex((r) => r !== 0);
  if (i < 0) return gap.every((g) => g === 0);
  const s = -gap[i] / rate[i];
  return (
    s >= 0 && s <= 1 && gap.every((g, j) => Math.abs(g + s * rate[j]) < 1e-9)
  );
}
function geometry(score, from, to) {
  if (!Array.isArray(to) || to.length !== from.length) return "shape";
  let moved = 0;
  for (let i = 0; i < to.length; i++) {
    if (!Number.isInteger(to[i]) || to[i] < 0 || to[i] > 17) return "outside";
    if (score.blocked.includes(to[i])) return "blocked";
    const p = at(from[i]),
      q = at(to[i]);
    const d = Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.z - q.z);
    if (d > 1) return "step";
    moved += d;
  }
  if (moved > 2) return "movers";
  for (let i = 0; i < to.length; i++)
    for (let j = 0; j < i; j++)
      if (meet(at(from[i]), at(to[i]), at(from[j]), at(to[j])))
        return "meeting";
  return null;
}
function instructions(score, cells) {
  const steps = cells.map((c) => {
    const p = at(c),
      out = [c];
    for (const k of ["x", "y", "z"])
      for (const d of [-1, 1]) {
        const q = { ...p, [k]: p[k] + d };
        if (q[k] >= 0 && q[k] <= (k === "z" ? 1 : 2)) out.push(num(q));
      }
    return out;
  });
  let all = [[]];
  for (const s of steps) all = all.flatMap((a) => s.map((c) => [...a, c]));
  return all.filter((t) => geometry(score, cells, t) === null);
}
/** Apply one outcome. Returns { cells, fail, energy, loss }. */
function play(score, model, t, from, target, outcome) {
  const cells = target.map((c, i) => (i === outcome ? from[i] : c));
  const beat = t + 1;
  let energy = 0;
  target.forEach((c, i) => {
    if (c !== from[i]) energy += at(c).z !== at(from[i]).z ? 2 : 1;
  });
  const changed = cells.filter((c, i) => c !== from[i]).length;
  const now = marks(cells);
  const p = chance(model, 20 * now.size, 100 - 20 * changed, score.haze[t]);
  const raw = 1000 * (1 - p);
  const loss = raw - Math.floor(raw) >= 0.5 ? Math.ceil(raw) : Math.floor(raw);
  let fail = null;
  const before = marks(from);
  const cue = score.cues.find((c) => c.tick === beat);
  if (new Set(cells).size < cells.length) fail = "collision";
  else if (score.seal.every((s) => now.has(s) || before.has(s)))
    fail = "breach";
  else if (cue && screens(cells).some((s, i) => !equal(s, cue.masks[i])))
    fail = "cue";
  else if (beat === score.haze.length && cells.join() !== score.home.join())
    fail = "home";
  return { cells, fail, energy, loss };
}
const possibleOutcomes = (from, target, used) => [
  -1,
  ...(used
    ? []
    : target.map((c, i) => (c !== from[i] ? i : -1)).filter((i) => i >= 0)),
];
module.exports = {
  at,
  id,
  marks,
  screens,
  key,
  parse,
  chance,
  geometry,
  instructions,
  play,
  possibleOutcomes,
};
