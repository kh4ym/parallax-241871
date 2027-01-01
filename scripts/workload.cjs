// Seeded workload: 100 warm reads, then 1,000 operations from 20 clients.
// node scripts/workload.cjs --name healthy [--pace 700] [--stop west --down 8 --up 28]
const fs = require("node:fs"),
  os = require("node:os");
const { execFile } = require("node:child_process");
const arg = (n, d) => {
  const i = process.argv.indexOf("--" + n);
  return i < 0 ? d : process.argv[i + 1];
};
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const name = arg("name", "run"),
  pace = +arg("pace", 0),
  seed = +arg("seed", 20270101),
  victim = arg("stop", "");
const CLIENTS = 20,
  EACH = 50;
const random = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = performance.now(),
  log = [];
async function hit(op, path, token, body, extra = {}) {
  const from = performance.now(),
    row = { op, path, at: Math.round(from - t0), ...extra };
  try {
    const r = await fetch(base + "/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const text = await r.text();
    Object.assign(row, {
      ms: performance.now() - from,
      status: r.status,
      node: r.headers.get("x-node"),
      request: r.headers.get("x-request-id"),
    });
    row.body = r.headers.get("content-type")?.includes("json")
      ? JSON.parse(text)
      : null;
  } catch (e) {
    Object.assign(row, {
      ms: performance.now() - from,
      status: 0,
      error: e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message,
    });
  }
  log.push(row);
  return row;
}
const password = (r) =>
  process.env[r.toUpperCase() + "_PASSWORD"] || r + "-local";
const compose = (...a) =>
  new Promise((ok, no) =>
    execFile("docker", ["compose", ...a], (e, so, se) =>
      e ? no(Error(se)) : ok(),
    ),
  );
(async () => {
  const tokens = {};
  for (const r of ["director", "operator", "critic"])
    tokens[r] = (
      await hit("login", "login", "", { name: r, password: password(r) })
    ).body.token;
  const run = name + "-" + Date.now().toString(36);
  const accepted = new Map(),
    lost = [];
  let conflicts = 0;
  for (let i = 0; i < 100; i++)
    await hit("warm", `api/show/${run}-${i % CLIENTS}`, tokens.critic);
  const warm = log.length,
    start = performance.now();
  const drill = victim
    ? (async () => {
        await sleep(+arg("down", 8) * 1000);
        const down = performance.now();
        await compose("stop", "-t", "3", victim);
        const stopped = performance.now();
        await sleep(
          Math.max(0, +arg("up", 28) * 1000 - (performance.now() - start)),
        );
        await compose("start", victim);
        let back = null;
        for (let i = 0; i < 300 && !back; i++) {
          const r = await fetch(base + "/health").catch(() => null);
          if (r?.ok && r.headers.get("x-node") === victim)
            back = performance.now();
          else await sleep(100);
        }
        return {
          victim,
          stopAt: Math.round(down - t0),
          stoppedAt: Math.round(stopped - t0),
          restoredAt: back && Math.round(back - t0),
          lostForMs: back && Math.round(back - down),
        };
      })()
    : null;
  await Promise.all(
    Array.from({ length: CLIENTS }, async (_, c) => {
      const rnd = random(seed + c * 7919),
        id = `${run}-${c}`;
      let s = { version: 0, phase: "Dark", tick: 0 },
        n = 0;
      const read = async () => {
        const r = await hit("read", "api/show/" + id, tokens.critic);
        if (r.status === 200) {
          if (r.body.version < s.version) r.stale = true;
          if (r.body.version > s.version) s = r.body;
        }
      };
      for (let i = 0; i < EACH; i++) {
        if (pace) await sleep(rnd() * 2 * pace);
        const pick = rnd();
        if (i % 5 === 0) {
          // ten decisions per client, 200 in all
          let body,
            role = "director";
          if (s.phase === "Dark") body = { action: "open" };
          else if (s.phase === "Pending") {
            role = "operator";
            body = { action: "record", stall: -1 };
          } else
            body = {
              action: "queue",
              target: JSON.parse(fs.readFileSync("data/premiere.json")).filter(
                (x) => x.action === "queue",
              )[s.tick].target,
            };
          body = { ...body, key: `${id}-${n++}`, version: s.version };
          let r = await hit("decision", "api/show/" + id, tokens[role], body, {
            key: body.key,
          });
          for (
            let k = 0;
            r.status !== 201 && (r.status === 0 || r.status >= 500) && k < 5;
            k++
          ) {
            lost.push({
              key: body.key,
              status: r.status,
              error: r.error ?? null,
              at: r.at,
            });
            await sleep(300);
            r = await hit("retry", "api/show/" + id, tokens[role], body, {
              key: body.key,
            });
          }
          if (r.status === 201) {
            accepted.set(body.key, { show: id, version: r.body.version });
            s = r.body;
          }
        } else if (i === 23 || i === 41) {
          conflicts++;
          await hit("conflict", "api/show/" + id, tokens.director, {
            action: "open",
            key: `${id}-stale-${i}`,
            version: 99,
          });
        } else if (pick < 0.15)
          await hit(
            "history",
            `api/show/${id}?at=${Math.floor(rnd() * (s.version + 1))}`,
            tokens.critic,
          );
        else if (pick < 0.2)
          await hit("events", `api/show/${id}/events`, tokens.critic);
        else await read();
      }
    }),
  );
  const seconds = (performance.now() - start) / 1000;
  const outage = drill && (await drill);
  const measured = log.slice(warm).filter((r) => r.op !== "login");
  const after = [];
  for (let i = 0; i < 20; i++)
    after.push(
      (await hit("after", `api/show/${run}-${i}`, tokens.critic)).node,
    );
  // Reconcile every acknowledged key with the journal.
  const journal = new Map();
  for (let c = 0; c < CLIENTS; c++)
    for (const e of (
      await hit("reconcile", `api/show/${run}-${c}/events`, tokens.critic)
    ).body)
      journal.set(e.key, { show: e.show, version: e.version });
  const missing = [...accepted]
    .filter(([k, v]) => JSON.stringify(journal.get(k)) !== JSON.stringify(v))
    .map(([k]) => k);
  const unexplained = [...journal.keys()].filter((k) => !accepted.has(k));
  const quant = (rows) => {
    const a = rows.map((r) => r.ms).sort((x, y) => x - y),
      q = (p) => (a.length ? +a[Math.ceil(p * a.length) - 1].toFixed(1) : null);
    return { count: a.length, p50: q(0.5), p95: q(0.95), max: q(1) };
  };
  const good = (r) => r.status >= 200 && r.status < 300;
  const count = (rows, f) =>
    rows.reduce((a, r) => ((a[f(r)] = (a[f(r)] || 0) + 1), a), {});
  const planned = measured.filter((r) => r.op !== "retry");
  const unexpected = measured.filter((r) => !good(r) && r.op !== "conflict");
  const result = {
    run,
    seed,
    paceMs: pace,
    startedAt: new Date(Date.now() - (performance.now() - t0)).toISOString(),
    base,
    hardware: {
      cpu: os.cpus()[0].model,
      logicalCpus: os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
      os: os.release(),
    },
    operations: planned.length,
    retries: measured.length - planned.length,
    mix: count(planned, (r) => r.op),
    seconds: +seconds.toFixed(2),
    throughput: +(planned.length / seconds).toFixed(1),
    liveReads: quant(measured.filter((r) => r.op === "read" && good(r))),
    history: quant(measured.filter((r) => r.op === "history" && good(r))),
    decisions: quant(
      measured.filter((r) => ["decision", "retry"].includes(r.op) && good(r)),
    ),
    staleReads: measured.filter((r) => r.stale).length,
    timeouts: measured.filter((r) => r.error === "timeout").length,
    unexpectedFailures: unexpected.length,
    unexpectedShare: +(unexpected.length / planned.length).toFixed(4),
    failures: unexpected
      .slice(0, 20)
      .map(({ body, ...r }) => ({ ...r, code: body?.code })),
    deliberateConflicts: {
      sent: conflicts,
      refused409: measured.filter(
        (r) => r.op === "conflict" && r.status === 409,
      ).length,
    },
    byNode: count(measured, (r) => r.node ?? "none"),
    outage,
    nodesAfterwards: count(
      after.map((n) => ({ n })),
      (r) => r.n,
    ),
    reconciliation: {
      acknowledged: accepted.size,
      journalled: journal.size,
      missing,
      unexplained,
      unacknowledgedAttempts: lost.map((l) => ({
        ...l,
        finally: accepted.has(l.key)
          ? "accepted once, version " + accepted.get(l.key).version
          : journal.has(l.key)
            ? "journalled"
            : "not accepted",
      })),
    },
  };
  fs.mkdirSync("evidence/load", { recursive: true });
  fs.writeFileSync(
    `evidence/load/${name}.json`,
    JSON.stringify(result, null, 2),
  );
  fs.writeFileSync(
    `evidence/load/${name}-raw.ndjson`,
    log
      .map(({ body, ...r }) =>
        JSON.stringify({ ...r, ms: +r.ms.toFixed(2), version: body?.version }),
      )
      .join("\n"),
  );
  console.log(JSON.stringify(result, null, 2));
  if (missing.length || unexplained.length) process.exitCode = 1;
})();
