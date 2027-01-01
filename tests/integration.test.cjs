const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const jwt = require("jsonwebtoken"),
  { Client } = require("pg");
const X = require("./services.cjs");
const A = 4101,
  B = 4102,
  C = 4103;
let url,
  sql,
  t = {},
  a,
  b,
  cut;
const key = () => crypto.randomUUID();
const on = (port, role) => X.api(port, t[role]);
before(async () => {
  url = await X.database("it_main");
  X.migrate(url);
  await Promise.all([X.server(A, url), X.server(B, url)]);
  sql = new Client(url);
  await sql.connect();
  for (const r of ["director", "operator", "critic"])
    t[r] = (
      await X.api(A)("login", { name: r, password: r + "-local" })
    ).body.token;
  a = on(A, "director");
  b = on(B, "director");
});
after(async () => {
  await sql?.end();
  cut?.cut();
  X.stopAll();
});
const rows = async (show) =>
  (
    await sql.query("SELECT count(*)::int n FROM decision WHERE show=$1", [
      show,
    ])
  ).rows[0].n;
/** Plays a whole show by the preferred policy, alternating replicas. */
async function perform(show, stallAt = -1, stop = Infinity) {
  let s = (
      await a("api/show/" + show, { action: "open", key: key(), version: 0 })
    ).body,
    n = 0;
  while (s.tick < s.H && s.version < stop) {
    const port = n++ % 2 ? A : B,
      p = (await on(port, "director")(`api/show/${show}/plan`)).body;
    s = (
      await on(port, "director")("api/show/" + show, {
        action: "queue",
        key: key(),
        version: s.version,
        target: p.target,
      })
    ).body;
    if (s.version >= stop) break;
    const mover = s.pending.findIndex((c, i) => c !== s.cells[i]);
    s = (
      await on(port === A ? B : A, "operator")("api/show/" + show, {
        action: "record",
        key: key(),
        version: s.version,
        stall: s.tick === stallAt ? mover : -1,
      })
    ).body;
  }
  return s;
}
test("two replicas racing to open a show with no row accept exactly one", async () => {
  for (let i = 0; i < 5; i++) {
    const r = await Promise.all(
      [a, b].map((f) =>
        f("api/show/race-" + i, { action: "open", key: key(), version: 0 }),
      ),
    );
    assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
    assert.equal(await rows("race-" + i), 1);
  }
});
test("the same command sent to both replicas is accepted once with one answer", async () => {
  const c = { action: "open", key: key(), version: 0 },
    r = await Promise.all([a("api/show/twin", c), b("api/show/twin", c)]);
  assert.deepEqual(
    r.map((x) => x.status),
    [201, 201],
  );
  assert.deepEqual(r[0].body, r[1].body);
  assert.deepEqual(r.map((x) => x.replayed).sort(), ["false", "true"]);
  assert.equal(await rows("twin"), 1);
});
test("a repeated key returns the original response after later decisions; a changed meaning conflicts", async () => {
  const open = { action: "open", key: key(), version: 0 },
    first = await a("api/show/repeat", open);
  await b("api/show/repeat", {
    action: "queue",
    key: key(),
    version: 1,
    target: [3, 5, 16],
  });
  assert.deepEqual((await b("api/show/repeat", open)).body, first.body);
  assert.equal(
    (await b("api/show/repeat", { ...open, version: 2 })).status,
    409,
  );
  assert.equal(
    (
      await a("api/show/repeat", {
        action: "submit",
        key: open.key,
        version: 0,
      })
    ).status,
    409,
  );
  assert.equal(await rows("repeat"), 2);
});
test("error classes 400, 401, 403 and 409 leave the journal unchanged", async () => {
  const P = "api/show/repeat",
    v = { key: key(), version: 2 };
  assert.equal((await a(P, { ...v, action: "open", surprise: 1 })).status, 400);
  assert.equal(
    (await a(P, { ...v, action: "open", target: [0, 2, 16] })).status,
    400,
  );
  assert.equal(
    (await on(A, "operator")(P, { ...v, action: "record" })).status,
    400,
  );
  assert.equal((await a(P, null, "{bad")).status, 400);
  assert.equal(
    (await a("api/show/BAD!", { ...v, action: "open" })).status,
    400,
  );
  assert.equal((await X.api(A)(P)).status, 401);
  assert.equal(
    (await X.api(A)("login", { name: "critic", password: "wrong-password" }))
      .status,
    401,
  );
  const no = await b(P, { ...v, action: "record", stall: -1 });
  assert.equal(no.status, 403);
  assert.ok(no.body.requestId);
  assert.equal(
    (await a(P, { ...v, action: "queue", target: [3, 5, 16] })).status,
    409,
  );
  assert.equal(await rows("repeat"), 2);
  assert.equal((await a(P)).body.version, 2);
});
test("an instruction that one stall would ruin is refused", async () => {
  await a("api/show/unsafe", { action: "open", key: key(), version: 0 });
  const check = (await a("api/show/unsafe/check", { target: [0, 2, 16] })).body;
  assert.equal(check.ok, true);
  assert.equal(check.admissible, false);
  const r = await a("api/show/unsafe", {
    action: "queue",
    key: key(),
    version: 1,
    target: [0, 2, 16],
  });
  assert.equal(r.status, 409);
  assert.match(r.body.message, /stall/);
});
test("sign-out and expiry are honoured by the other replica", async () => {
  const token = (
    await X.api(A)("login", { name: "critic", password: "critic-local" })
  ).body.token;
  assert.equal((await X.api(B, token)("api/session")).status, 200);
  await X.api(A, token)("logout", {});
  assert.equal((await X.api(B, token)("api/session")).status, 401);
  const old = jwt.sign({}, X.SECRET, {
    issuer: "parallax",
    audience: "console",
    subject: "critic",
    jwtid: key(),
    expiresIn: -5,
  });
  const r = await X.api(B, old)("api/session");
  assert.equal(r.status, 401);
  assert.match(r.body.message, /expired/);
});
test("a held show lock ends in a bounded wait while another show proceeds", async () => {
  const holder = new Client(url);
  await holder.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 41))", [
    "held",
  ]);
  const from = performance.now(),
    slow = a("api/show/held", { action: "open", key: key(), version: 0 });
  const other = await b("api/show/unrelated", {
    action: "open",
    key: key(),
    version: 0,
  });
  assert.equal(other.status, 201);
  assert.ok(performance.now() - from < 2000);
  const r = await slow,
    waited = performance.now() - from;
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "busy");
  assert.ok(waited > 3500 && waited < 7000, "waited " + waited);
  await holder.query("ROLLBACK");
  await holder.end();
  assert.equal(
    (await a("api/show/held", { action: "open", key: key(), version: 0 }))
      .status,
    201,
  );
});
test("a stalled performance is published, pinned versions are exact and replay agrees", async () => {
  let s = await perform("full", 0);
  assert.equal(s.fault, true);
  assert.deepEqual(s.cells, [0, 2, 16]);
  s = (
    await a("api/show/full", {
      action: "submit",
      key: key(),
      version: s.version,
    })
  ).body;
  assert.equal(
    (
      await a("api/show/full", {
        action: "publish",
        key: key(),
        version: s.version,
      })
    ).status,
    403,
  );
  s = (
    await on(B, "critic")("api/show/full", {
      action: "publish",
      key: key(),
      version: s.version,
    })
  ).body;
  assert.equal(s.phase, "Published");
  for (const v of [2, s.version, 0, 2])
    for (const p of [A, B])
      assert.equal(
        (await on(p, "critic")("api/show/full?at=" + v)).body.version,
        v,
      );
  assert.equal((await a("api/show/full?at=99")).status, 400);
  const report = (await a("api/show/full/report")).body;
  assert.equal(report.audit.verdict, "preferred policy");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plx-")),
    f = path.join(dir, "j.json");
  fs.writeFileSync(f, JSON.stringify((await a("api/show/full/events")).body));
  const mid = JSON.parse(
    execFileSync(process.execPath, ["scripts/replay.cjs", f, "2"]),
  );
  assert.equal(mid.state.phase, "Pending");
  assert.equal(mid.next, "operator");
  assert.equal(
    JSON.parse(execFileSync(process.execPath, ["scripts/replay.cjs", f]))
      .agreement,
    true,
  );
  const j = JSON.parse(fs.readFileSync(f));
  j[4].snapshot.energy++;
  fs.writeFileSync(f, JSON.stringify(j));
  const bad = spawnSync(process.execPath, ["scripts/replay.cjs", f]);
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).earliestDivergence.version, 5);
});
test("the database refuses to change journal rows and published shows", async () => {
  await assert.rejects(
    sql.query("UPDATE decision SET actor='critic' WHERE show='full'"),
    /immutable/,
  );
  await assert.rejects(
    sql.query("DELETE FROM decision WHERE show='full'"),
    /immutable/,
  );
  await assert.rejects(
    sql.query("UPDATE show SET state='{}' WHERE id='full'"),
    /immutable/,
  );
});
test("an accepted concession becomes a linked show and the original score is kept", async () => {
  const orbit = require("../data/orbit.json"),
    base = {
      ...orbit,
      cues: orbit.cues.map((c, i) => (i ? c : { ...c, tick: 1 })),
    };
  assert.equal(
    (await a("api/shows", { id: "matinee", score: base })).status,
    201,
  );
  assert.equal(
    (await a("api/show/matinee", { action: "open", key: key(), version: 0 }))
      .status,
    409,
  );
  const p = (await a("api/lab/concession", { score: base })).body;
  assert.equal(p.size, 6);
  const n = await b("api/proposals/accept", {
    base,
    edits: p.edits,
    show: "matinee-two",
    parentShow: "matinee",
  });
  assert.equal(n.status, 201);
  assert.equal((await a("api/show/matinee-two")).body.parent, "matinee");
  assert.equal(
    (
      await a("api/show/matinee-two", {
        action: "open",
        key: key(),
        version: 0,
      })
    ).status,
    201,
  );
  const { scoreId, model, ...kept } = (await b("api/score?show=matinee")).body;
  assert.deepEqual(kept, base);
  assert.equal((await b("api/scores/" + n.body.scoreId)).body.parent, scoreId);
  assert.ok(model);
});
test("without Redis decisions continue; without PostgreSQL the answer is 503, not an unopened show", async () => {
  const port = Number(new URL(X.ADMIN).port || 5432),
    u = new URL(url);
  u.port = "55999";
  cut = await X.relay(55999, port);
  await X.server(C, u.href, { REDIS_URL: "redis://127.0.0.1:1" });
  const c = on(C, "director");
  assert.equal(
    (await c("api/show/no-cache", { action: "open", key: key(), version: 0 }))
      .status,
    201,
  );
  assert.equal((await c("api/show/no-cache")).body.version, 1);
  const dark = await c("api/show/never-opened");
  assert.equal(dark.status, 200);
  assert.equal(dark.body.opened, false);
  cut.cut();
  const r = await c("api/show/never-opened");
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "database_unavailable");
});
test("a starter database with shows is upgraded without losing a command", async () => {
  const old = await X.database("it_old"),
    c = new Client(old);
  await c.connect();
  await c.query(fs.readFileSync("ops/baseline-schema.sql", "utf8"));
  const snap = (x) =>
    JSON.stringify({
      phase: "Live",
      pending: [],
      energy: 0,
      loss: 0,
      fault: false,
      tick: 0,
      cells: [0, 2, 16],
      ...x,
    });
  const list = [
    [
      1,
      "director",
      { action: "open", version: 0, key: "a" },
      snap({ version: 1 }),
    ],
    [
      2,
      "director",
      { action: "queue", version: 1, key: "b", target: [3, 5, 16] },
      snap({ version: 2, phase: "Pending", pending: [3, 5, 16] }),
    ],
    [
      3,
      "operator",
      { action: "record", version: 2, key: "c", stall: 0 },
      snap({ version: 3, tick: 1, cells: [0, 5, 16], fault: true }),
    ],
    [
      4,
      "director",
      { action: "queue", version: 3, key: "d", target: [3, 5, 16] },
      snap({
        version: 4,
        tick: 1,
        cells: [0, 5, 16],
        phase: "Pending",
        pending: [3, 5, 16],
        fault: true,
      }),
    ],
    [
      5,
      "operator",
      { action: "record", version: 4, key: "e", stall: -1 },
      snap({ version: 5, tick: 2, cells: [3, 5, 16] }),
    ],
  ];
  await c.query("INSERT INTO show VALUES ('old',$1)", [list[4][3]]);
  for (const [v, who, cmd, s] of list)
    await c.query(
      `INSERT INTO decision(show,version,actor,key,command,snapshot,"at") VALUES ('old',$1,$2,$3,$4,$5,'2026-12-31T00:00:00Z')`,
      [v, who, cmd.key, JSON.stringify(cmd), s],
    );
  X.migrate(old);
  const s = JSON.parse((await c.query("SELECT state FROM show")).rows[0].state),
    n = (
      await c.query("SELECT command FROM decision ORDER BY version")
    ).rows.map((r) => JSON.parse(r.command));
  await c.end();
  assert.deepEqual(
    n,
    list.map((l) => l[2]),
  );
  assert.equal(s.fault, true, "the starter forgot the stall");
  assert.deepEqual(s.previous, [0, 5, 16]);
});
