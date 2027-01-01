const rows = require("../data/studio.json");
const x = (s) => [1, s.contrast / 100, s.focus / 100, s.haze / 25];
const w = [0, 0, 0, 0];
const predict = (s) =>
  1 / (1 + Math.exp(-x(s).reduce((a, b, i) => a + b * w[i], 0)));
const train = rows.filter((r) => r.batch <= 90);
for (let epoch = 0; epoch < 160; epoch++)
  for (const s of train) {
    let delta = s.visible - predict(s);
    x(s).forEach((v, i) => (w[i] += 0.025 * v * delta));
  }
const validation = rows.filter((s) => s.batch > 90);
const brier =
  validation.reduce((a, s) => a + (s.visible - predict(s)) ** 2, 0) /
  validation.length;
const model = { version: "logit-1", w, brier, trainingRows: train.length };
require("node:fs").writeFileSync(
  "data/model.json",
  JSON.stringify(model, null, 2),
);
console.log(model);
