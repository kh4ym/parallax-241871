// Records alert transitions: node scripts/evidence/alerts.cjs <seconds>
const fs = require("node:fs"),
  base = process.env.PROMETHEUS || "http://127.0.0.1:19090",
  end = Date.now() + 1000 * +process.argv[2],
  log = [];
let last = "";
(async () => {
  while (Date.now() < end) {
    const a =
      (await (await fetch(base + "/api/v1/alerts")).json()).data.alerts
        .map((x) => `${x.labels.alertname}:${x.state}`)
        .join() || "none";
    const up = (
      await (await fetch(base + "/api/v1/query?query=up")).json()
    ).data.result
      .map((r) => `${r.metric.instance}=${r.value[1]}`)
      .sort()
      .join();
    if (a + up !== last) {
      log.push({ at: new Date().toISOString(), alerts: a, up });
      last = a + up;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  fs.writeFileSync("evidence/alerts.json", JSON.stringify(log, null, 2));
  console.log(JSON.stringify(log));
})();
