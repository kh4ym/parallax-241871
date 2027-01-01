// Repeatable: node scripts/train.cjs [--out file]. Deterministic, no randomness.
const fs = require("node:fs");
const crypto = require("node:crypto");
const raw = fs.readFileSync("data/studio.json", "utf8").replace(/\r\n/g, "\n");
const rows = JSON.parse(raw);
const dataHash = crypto
  .createHash("sha256")
  .update(raw)
  .digest("hex")
  .slice(0, 16);
const x = (s) => [1, s.contrast / 100, s.focus / 100, s.haze / 25];
const sigma = (z) => 1 / (1 + Math.exp(-z));
const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
const between = (a, b) => rows.filter((r) => r.batch >= a && r.batch <= b);
const fit = between(1, 75),
  select = between(76, 90),
  final = between(91, 140),
  refit = between(1, 90);

function solve(A, b) {
  const M = A.map((r, i) => [...r, b[i]]),
    n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i; r < n; r++)
      if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++)
      if (r !== i) {
        const f = M[r][i] / M[i][i];
        for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
      }
  }
  return M.map((r, i) => r[n] / r[i]);
}
/** Ridge logistic regression by Newton steps; the intercept is not penalised. */
function logistic(data, ridge) {
  let w = [0, 0, 0, 0];
  for (let k = 0; k < 25; k++) {
    const g = [0, 0, 0, 0],
      H = g.map(() => [0, 0, 0, 0]);
    for (const s of data) {
      const v = x(s),
        p = sigma(v.reduce((a, b, i) => a + b * w[i], 0));
      v.forEach((a, i) => {
        g[i] += a * (s.visible - p);
        v.forEach((b, j) => (H[i][j] += a * b * p * (1 - p)));
      });
    }
    for (let i = 1; i < 4; i++) {
      g[i] -= ridge * w[i];
      H[i][i] += ridge;
    }
    const d = solve(H, g);
    w = w.map((a, i) => a + d[i]);
    if (Math.max(...d.map(Math.abs)) < 1e-10) break;
  }
  return { kind: "logistic", w };
}
const constant = (data) => ({
  kind: "constant",
  p: mean(data.map((s) => s.visible)),
});
/** Third method: additive boosted decision stumps on the same features. */
function stumps(data, rounds, rate = 0.1) {
  const y = mean(data.map((s) => s.visible)),
    base = Math.log(y / (1 - y));
  const X = data.map(x),
    F = data.map(() => base),
    out = [];
  for (let k = 0; k < rounds; k++) {
    const p = F.map(sigma),
      g = p.map((v, i) => data[i].visible - v),
      h = p.map((v) => v * (1 - v));
    let best = null;
    for (const f of [1, 2, 3])
      for (let q = 1; q < 20; q++) {
        const cut = q / 20;
        let gl = 0,
          hl = 0,
          gr = 0,
          hr = 0;
        for (let i = 0; i < X.length; i++)
          if (X[i][f] <= cut) {
            gl += g[i];
            hl += h[i];
          } else {
            gr += g[i];
            hr += h[i];
          }
        const gain = (gl * gl) / (hl + 1) + (gr * gr) / (hr + 1);
        if (!best || gain > best.gain)
          best = {
            gain,
            tree: {
              f,
              cut,
              lo: (rate * gl) / (hl + 1),
              hi: (rate * gr) / (hr + 1),
            },
          };
      }
    const t = best.tree;
    out.push(t);
    X.forEach((v, i) => (F[i] += v[t.f] <= t.cut ? t.lo : t.hi));
  }
  return { kind: "stumps", base, stumps: out };
}
function predict(m, s) {
  const v = x(s);
  if (m.kind === "constant") return m.p;
  if (m.kind === "stumps")
    return sigma(
      m.stumps.reduce((a, t) => a + (v[t.f] <= t.cut ? t.lo : t.hi), m.base),
    );
  return sigma(v.reduce((a, b, i) => a + b * m.w[i], 0));
}
const brier = (m, data) =>
  mean(data.map((s) => (predict(m, s) - s.visible) ** 2));
function bands(m, data) {
  const b = Array.from({ length: 5 }, () => []);
  for (const s of data) {
    const p = predict(m, s);
    b[Math.min(4, Math.floor(p * 5))].push([p, s.visible]);
  }
  return b.map((v, i) => ({
    band: `[${(i / 5).toFixed(1)}, ${((i + 1) / 5).toFixed(1)}${i === 4 ? "]" : ")"}`,
    n: v.length,
    empty: !v.length,
    predicted: v.length ? mean(v.map((a) => a[0])) : null,
    observed: v.length ? mean(v.map((a) => a[1])) : null,
  }));
}
const candidates = [
  { name: "constant", make: constant },
  ...[0, 0.1, 1, 10].map((r) => ({
    name: "logistic ridge=" + r,
    make: (d) => logistic(d, r),
  })),
  ...[50, 100, 200].map((r) => ({
    name: "stumps rounds=" + r,
    make: (d) => stumps(d, r),
  })),
].map((c) => ({ ...c, selectionBrier: brier(c.make(fit), select) }));
const least = (a, b) => (b.selectionBrier < a.selectionBrier ? b : a);
const finalists = ["constant", "logistic", "stumps"].map((f) =>
  candidates.filter((c) => c.name.startsWith(f)).reduce(least),
);
const winner = finalists.reduce(least);
// The final sessions are read only after the winner is fixed.
const evaluation = finalists.map((c) => {
  const m = c.make(refit);
  return {
    method: c.name,
    selected: c === winner,
    n: final.length,
    meanSquaredDifference: brier(m, final),
    bands: bands(m, final),
  };
});
const core = winner.make(refit);
const sessions = [...new Set(final.map((r) => r.batch))].map((batch) => {
  const d = final.filter((r) => r.batch === batch);
  return {
    batch,
    n: d.length,
    brier: brier(core, d),
    predicted: mean(d.map((s) => predict(core, s))),
    observed: mean(d.map((s) => s.visible)),
  };
});
const worst = sessions.reduce((a, b) => (b.brier > a.brier ? b : a));
const model = {
  version: "visibility-2",
  ...core,
  features: ["1", "contrast/100", "focus/100", "haze/25"],
  choice: winner.name,
  trainedOn: "sessions 1-90",
  trainingRows: refit.length,
  dataHash,
  calibration: bands(core, final),
};
const report = {
  split: {
    fit: [1, 75, fit.length],
    selection: [76, 90, select.length],
    final: [91, 140, final.length],
  },
  selection: candidates.map(({ name, selectionBrier }) => ({
    name,
    selectionBrier,
  })),
  winner: winner.name,
  evaluation,
  poorSession: {
    ...worst,
    records: final
      .filter((r) => r.batch === worst.batch)
      .map((r) => ({ ...r, p: predict(core, r) })),
  },
};
const i = process.argv.indexOf("--out");
const file = i > 0 ? process.argv[i + 1] : "data/model.json";
fs.writeFileSync(file, JSON.stringify(model, null, 2) + "\n");
fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync(
  "evidence/model-report.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify({ ...report, poorSession: worst, file }, null, 2));
