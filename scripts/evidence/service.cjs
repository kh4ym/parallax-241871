// Distribution, cache path, pinned history and Redis loss through the single address.
const fs = require("node:fs"),
  { execFileSync } = require("node:child_process"),
  { login } = require("../rehearsal.cjs");
const base = process.env.BASE_URL,
  project = process.env.PROJECT,
  dc = (...a) =>
    execFileSync("docker", a, {
      stdio: ["ignore", "pipe", "ignore"],
    }).toString();
const key = () => crypto.randomUUID(),
  t = {},
  out = {};
async function hit(path, role, body) {
  const f = performance.now(),
    r = await fetch(base + "/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + t[role],
      },
      body: body && JSON.stringify(body),
    }),
    b = await r.json();
  return {
    ms: +(performance.now() - f).toFixed(1),
    status: r.status,
    node: r.headers.get("x-node"),
    request: r.headers.get("x-request-id"),
    replayed: r.headers.get("x-replayed"),
    body: b,
  };
}
const brief = ({ body, ...r }) => ({
  ...r,
  version: body.version,
  code: body.code,
});
const metric = async () => {
  const n = { hit: 0, miss: 0, offline: 0 };
  for (const s of ["east", "west"])
    for (const m of dc(
      "exec",
      `${project}-${s}-1`,
      "node",
      "-e",
      "fetch('http://127.0.0.1:3000/metrics').then(r=>r.text()).then(console.log)",
    ).matchAll(/parallax_cache_reads_total\{result="(\w+)"\} (\d+)/g))
      n[m[1]] += +m[2];
  return n;
};
(async () => {
  for (const r of ["director", "operator", "critic"]) t[r] = await login(r);
  const show = "service-" + Date.now().toString(36),
    P = "api/show/" + show;
  const many = await Promise.all(
    Array.from({ length: 40 }, () => hit(P, "critic")),
  );
  out.distribution = many.reduce(
    (a, r) => ((a[r.node] = (a[r.node] || 0) + 1), a),
    {},
  );
  await hit(P, "director", { action: "open", key: key(), version: 0 });
  const m0 = await metric(),
    cold = await hit(P, "critic"),
    m1 = await metric(),
    warm = await hit(P, "critic"),
    m2 = await metric();
  const plan = (await hit(P + "/plan", "director")).body.target,
    queue = { action: "queue", key: key(), version: 1, target: plan },
    q = await hit(P, "director", queue),
    next = await hit(P, "critic"),
    m3 = await metric();
  out.cache = {
    cold: { ...brief(cold), counters: [m0, m1] },
    warm: { ...brief(warm), counters: [m1, m2] },
    afterDecision: {
      acknowledged: q.body.version,
      read: brief(next),
      counters: [m2, m3],
    },
  };
  const pinned = [];
  for (let i = 0; i < 6; i++) {
    pinned.push(brief(await hit(P + "?at=1", "critic")));
    pinned.push(brief(await hit(P, "critic")));
  }
  out.pinned = pinned;
  const again = await hit(P, "director", queue);
  out.repeatedQueue = {
    first: brief(q),
    again: brief(again),
    sameAnswer: JSON.stringify(q.body) === JSON.stringify(again.body),
  };
  const denied = [
    await hit(P, "critic", {
      action: "record",
      key: key(),
      version: 2,
      stall: -1,
    }),
    await hit(P, "director", {
      action: "record",
      key: key(),
      version: 2,
      stall: -1,
    }),
  ];
  out.denied = denied.map(brief);
  out.tracedDecision = {
    request: q.request,
    node: q.node,
    journal: (await hit(P + "/events", "critic")).body
      .filter((e) => e.requestId === q.request)
      .map((e) => ({ version: e.version, key: e.key, requestId: e.requestId })),
    logLine: dc("logs", "--since", "2m", `${project}-${q.node}-1`)
      .split("\n")
      .find((l) => l.includes(q.request)),
  };
  const sample = async () => {
    const a = [];
    for (let i = 0; i < 40; i++) a.push((await hit(P, "critic")).ms);
    a.sort((x, y) => x - y);
    return { p50: a[19], p95: a[37] };
  };
  const withRedis = await sample();
  dc("stop", "-t", "1", `${project}-cache-1`);
  const rec = await hit(P, "operator", {
      action: "record",
      key: key(),
      version: 2,
      stall: -1,
    }),
    read = await hit(P, "critic"),
    without = await sample(),
    m4 = await metric();
  dc("start", `${project}-cache-1`);
  out.redisLost = {
    decision: brief(rec),
    read: brief(read),
    readsWithRedis: withRedis,
    readsWithoutRedis: without,
    offlineReads: m4.offline - m3.offline,
    databaseLoad:
      "each live read keeps its indexed show lookup and now also recalculates the view; a pinned read adds one journal lookup",
  };
  fs.writeFileSync("evidence/service.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
})();
