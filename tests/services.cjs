// Starts replicas as separate processes against real PostgreSQL and Redis.
const { spawn, execFileSync } = require("node:child_process");
const net = require("node:net");
const { Client } = require("pg");
const ADMIN =
  process.env.TEST_DATABASE_URL ||
  "postgres://stage:test@127.0.0.1:55432/stage";
const REDIS = process.env.TEST_REDIS_URL || "redis://127.0.0.1:56379";
const SECRET = "integration-only-signing-key-0123456789abcdef";
const children = [];
async function database(name) {
  const c = new Client(ADMIN);
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await c.query(`CREATE DATABASE ${name}`);
  await c.end();
  const u = new URL(ADMIN);
  u.pathname = "/" + name;
  return u.href;
}
const migrate = (url, env = {}) =>
  execFileSync(process.execPath, ["dist/migrate.js"], {
    env: { ...process.env, DATABASE_URL: url, ...env },
  }).toString();
async function server(port, url, env = {}) {
  const p = spawn(process.execPath, ["dist/main.js"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PORT: port,
      DATABASE_URL: url,
      REDIS_URL: REDIS,
      JWT_SECRET: SECRET,
      INSTANCE: "r" + port,
      DIRECTOR_PASSWORD: "director-local",
      OPERATOR_PASSWORD: "operator-local",
      CRITIC_PASSWORD: "critic-local",
      ...env,
    },
  });
  children.push(p);
  p.log = "";
  p.stdout.on("data", (d) => (p.log += d));
  p.stderr.on("data", (d) => (p.log += d));
  for (let i = 0; i < 150; i++) {
    if (p.log.includes('"ready"')) return p;
    if (p.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("server did not start: " + p.log);
}
const stopAll = () => children.forEach((c) => c.kill());
function api(port, token) {
  return async (path, body, raw) => {
    const r = await fetch(`http://127.0.0.1:${port}/${path}`, {
      method: body || raw ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: raw ?? (body && JSON.stringify(body)),
    });
    return {
      status: r.status,
      body: await r.json(),
      node: r.headers.get("x-node"),
      replayed: r.headers.get("x-replayed"),
    };
  };
}
/** A TCP relay that can be cut, to make a database unreachable on demand. */
function relay(port, to) {
  const open = new Set();
  const s = net.createServer((a) => {
    const b = net.connect(to, "127.0.0.1");
    for (const x of [a, b]) {
      open.add(x);
      x.on("error", () => {});
      x.on("close", () => {
        a.destroy();
        b.destroy();
      });
    }
    a.pipe(b).pipe(a);
  });
  return new Promise((ok) =>
    s.listen(port, "127.0.0.1", () =>
      ok({
        cut: () => {
          s.close();
          open.forEach((x) => x.destroy());
        },
      }),
    ),
  );
}
module.exports = {
  database,
  migrate,
  server,
  stopAll,
  api,
  relay,
  SECRET,
  ADMIN,
};
