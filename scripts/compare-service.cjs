// Offline predictions compared with the running service on recorded inputs.
const { probability, loadData } = require("../dist/stage");
const { login, request } = require("./rehearsal.cjs");
(async () => {
  const model = loadData("model"),
    token = await login("critic");
  const inputs = loadData("studio")
    .filter((r) => r.batch > 90)
    .filter((_, i) => i % 20 === 0);
  let worst = 0;
  for (const { contrast, focus, haze } of inputs) {
    const input = { contrast, focus, haze };
    const remote = await request("api/model/predict", token, input);
    worst = Math.max(worst, Math.abs(remote.p - probability(model, input)));
  }
  const agreement = worst <= 1e-12;
  console.log(
    JSON.stringify({
      inputs: inputs.length,
      largestDifference: worst,
      tolerance: 1e-12,
      agreement,
    }),
  );
  if (!agreement) process.exitCode = 1;
})();
