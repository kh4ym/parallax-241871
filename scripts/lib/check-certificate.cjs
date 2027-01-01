"use strict";
const R = require("./referee.cjs");
class Rejected extends Error {}
const fail = (where, why) => {
  throw new Rejected(where + ": " + why);
};
const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
const isPair = (v) =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((n) => Number.isInteger(n) && n >= 0);
const manhattan = (a, b) => {
  const p = R.at(a),
    q = R.at(b);
  return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.z - q.z);
};
const tooLate = (score, t, cells) => {
  const d = cells.map((c, i) => manhattan(c, score.home[i])),
    left = score.haze.length - t;
  return d.some((v) => v > left) || d.reduce((a, b) => a + b, 0) > 2 * left;
};
/** Throws Rejected at the first false claim; otherwise returns a summary. */
function check(score, model, cert) {
  const H = score.haze.length;
  if (cert.format !== "parallax-certificate-1")
    fail("header", "unknown format");
  if (cert.scoreId !== R.id(score))
    fail("header", "certificate belongs to another score");
  if (cert.modelId !== R.id(model))
    fail("header", "certificate belongs to another model");
  const root = R.key(0, score.home, false);
  if (cert.root !== root) fail("header", "root is not the opening pose");
  const openingBreach = score.seal.every((s) => R.marks(score.home).has(s));
  if (cert.kind === "impossible") {
    const g = cert.refutations;
    if (!g?.[root]) fail(root, "no refutation of the opening");
    let moves = 0;
    const need = [root],
      seen = new Set(need);
    while (need.length) {
      const k = need.pop(),
        s = R.parse(k),
        r = g[k];
      if (!r) fail(k, "losing state has no refutation");
      if (r.terminal === "breach") {
        if (k !== root || !openingBreach) fail(k, "opening breach is false");
        continue;
      }
      if (r.terminal === "late") {
        if (!tooLate(score, s.t, s.cells))
          fail(k, "home is still within reach");
        continue;
      }
      if (r.terminal || !Array.isArray(r.moves))
        fail(k, "unknown terminal claim");
      const given = new Map(r.moves.map((m) => [m.target.join(), m]));
      for (const target of R.instructions(score, s.cells)) {
        const m = given.get(target.join());
        if (!m) fail(k, "instruction " + target + " is not accounted for");
        if (!R.possibleOutcomes(s.cells, target, s.used).includes(m.outcome))
          fail(k, "outcome " + m.outcome + " is not permitted");
        const p = R.play(score, model, s.t, s.cells, target, m.outcome);
        moves++;
        if (m.violation) {
          if (p.fail !== m.violation)
            fail(k, `${target} claims ${m.violation}, found ${p.fail}`);
        } else {
          const n = R.key(s.t + 1, p.cells, s.used || m.outcome >= 0);
          if (p.fail) fail(k, `${target} omits an immediate ${p.fail}`);
          if (m.next !== n) fail(k, `${target} names the wrong successor`);
          if (!seen.has(n)) {
            seen.add(n);
            need.push(n);
          }
        }
      }
    }
    return { verdict: "impossible", states: seen.size, instructions: moves };
  }
  if (cert.kind !== "success") fail("header", "unknown kind");
  if (openingBreach) fail(root, "the opening already shows the seal");
  // 1. The policy is complete, acyclic (beats increase) and its values add up.
  const values = new Map(),
    open = new Set();
  const walk = (k) => {
    if (values.has(k)) return values.get(k);
    if (open.has(k)) fail(k, "cycle");
    const e = cert.policy[k],
      s = R.parse(k);
    if (!e) fail(k, "absent branch");
    if (!isPair(e.value)) fail(k, "malformed value");
    if (s.t === H) {
      if (s.cells.join() !== score.home.join())
        fail(k, "false claim of success");
      if (e.value[0] || e.value[1]) fail(k, "closing value must be (0, 0)");
      values.set(k, [0, 0]);
      return [0, 0];
    }
    open.add(k);
    const geo = R.geometry(score, s.cells, e.target);
    if (geo) fail(k, "illegal instruction: " + geo);
    const outs = R.possibleOutcomes(s.cells, e.target, s.used);
    if (Object.keys(e.outcomes).length !== outs.length)
      fail(k, "wrong set of outcomes");
    let worst = [-1, -1];
    for (const o of outs) {
      if (!e.outcomes[o]) fail(k, "absent branch for outcome " + o);
      const p = R.play(score, model, s.t, s.cells, e.target, o);
      if (p.fail) fail(k, `outcome ${o} ends in ${p.fail}`);
      const n = R.key(s.t + 1, p.cells, s.used || o >= 0);
      if (e.outcomes[o] !== n)
        fail(k, `outcome ${o} names the wrong successor`);
      const v = walk(n),
        sum = [v[0] + p.energy, v[1] + p.loss];
      if (less(worst, sum)) worst = sum;
    }
    if (worst[0] !== e.value[0] || worst[1] !== e.value[1])
      fail(k, `value ${e.value} recorded, ${worst} recomputed`);
    open.delete(k);
    values.set(k, worst);
    return worst;
  };
  const total = walk(root);
  if (String(total) !== String(cert.value))
    fail("header", "total differs from the root value");
  for (const k of Object.keys(cert.policy))
    if (!values.has(k)) fail(k, "unreachable policy entry");
  // 2. The worst path really attains the guaranteed pair.
  let k = root,
    sum = [0, 0];
  for (const step of cert.worstPath) {
    if (step.key !== k) fail(step.key, "worst path is broken");
    const s = R.parse(k),
      e = cert.policy[k];
    if (!e.outcomes?.[step.outcome])
      fail(k, "worst path uses an impossible outcome");
    const p = R.play(score, model, s.t, s.cells, e.target, step.outcome);
    sum = [sum[0] + p.energy, sum[1] + p.loss];
    k = e.outcomes[step.outcome];
  }
  if (R.parse(k).t !== H || String(sum) !== String(total))
    fail("worst path", "does not attain the guaranteed pair");
  const legal = {
    verdict: "guaranteed",
    value: total,
    policyStates: values.size,
  };
  if (!cert.table) return { ...legal, optimal: "not claimed" };
  // 3. Optimality: every recorded state satisfies the decision rule.
  const table = cert.table;
  let compared = 0;
  for (const [name, claim] of Object.entries(table)) {
    const s = R.parse(name);
    if (claim !== null && !isPair(claim)) fail(name, "malformed table value");
    let best = null,
      first = null;
    if (s.t === H) best = s.cells.join() === score.home.join() ? [0, 0] : null;
    else if (!(claim === null && tooLate(score, s.t, s.cells)))
      for (const target of R.instructions(score, s.cells)) {
        compared++;
        const plays = R.possibleOutcomes(s.cells, target, s.used).map((o) => ({
          o,
          ...R.play(score, model, s.t, s.cells, target, o),
        }));
        if (plays.some((p) => p.fail)) continue;
        const tails = plays.map(
          (p) => table[R.key(s.t + 1, p.cells, s.used || p.o >= 0)],
        );
        if (tails.includes(null)) continue;
        if (tails.includes(undefined))
          fail(name, "no recorded value rejects " + target);
        const worst = plays
          .map((p, i) => [p.energy + tails[i][0], p.loss + tails[i][1]])
          .reduce((a, b) => (less(a, b) ? b : a));
        const tie = best && !less(worst, best) && !less(best, worst);
        const earlier =
          tie &&
          target.findIndex((c, i) => c !== first[i]) >= 0 &&
          (() => {
            const i = target.findIndex((c, j) => c !== first[j]);
            return target[i] < first[i];
          })();
        if (!best || less(worst, best) || earlier)
          [best, first] = [worst, target];
      }
    if (String(best) !== String(claim))
      fail(name, `table says ${claim}, decision rule gives ${best}`);
    const e = cert.policy[name];
    if (e?.target && first && e.target.join() !== first.join())
      fail(name, `preferred target should be ${first}`);
  }
  for (const [name, v] of values)
    if (String(table[name]) !== String(v))
      fail(name, "policy value is not the optimal value");
  return {
    ...legal,
    optimal: true,
    tableStates: Object.keys(table).length,
    comparisons: compared,
  };
}
module.exports = { check, Rejected };
