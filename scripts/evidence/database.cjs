// Query plans, index cost and lock behaviour on two independent connections.
const fs = require("node:fs"),
  { Client } = require("pg"),
  { database, migrate } = require("../../tests/services.cjs");
(async () => {
  const url = await database("evidence_db");
  migrate(url);
  const a = new Client(url),
    b = new Client(url);
  await a.connect();
  await b.connect();
  const out = {};
  out.server = (await a.query("SHOW server_version")).rows[0].server_version;
  const { score_id, model_id } = (
    await a.query("SELECT s.id score_id, m.id model_id FROM score s, model m")
  ).rows[0];
  await a.query(
    `INSERT INTO show SELECT 'load-'||g, '{"phase":"Live"}', $1, $2 FROM generate_series(1,5000) g`,
    [score_id, model_id],
  );
  await a.query(
    `INSERT INTO decision(show,version,actor,key,command,snapshot,"at",score_id,model_id) SELECT 'load-'||g, v, 'director', 'k'||v, '{}', repeat('x',300), now()::text, $1, $2 FROM generate_series(1,5000) g, generate_series(1,20) v`,
    [score_id, model_id],
  );
  await a.query("ANALYZE decision");
  out.rows = 100000;
  const q = `EXPLAIN (ANALYZE, BUFFERS) SELECT version, actor, command, snapshot FROM decision WHERE show='load-2500' ORDER BY version`,
    plan = async () => (await a.query(q)).rows.map((r) => r["QUERY PLAN"]);
  const insert = async () => {
    const t = [];
    for (let i = 0; i < 300; i++) {
      const f = performance.now();
      await a.query(
        `INSERT INTO decision(show,version,actor,key,command,snapshot,"at",score_id,model_id) VALUES ('load-1',$3,'director',$4,'{}','{}','x',$1,$2)`,
        [score_id, model_id, 1000 + n, "i" + n++],
      );
      t.push(performance.now() - f);
    }
    t.sort((x, y) => x - y);
    return { medianMs: +t[150].toFixed(3), p95Ms: +t[284].toFixed(3) };
  };
  let n = 0;
  await plan();
  out.withIndex = await plan();
  out.insertWithIndexes = await insert();
  const cons = (
    await a.query(
      "SELECT conname FROM pg_constraint WHERE conrelid='decision'::regclass AND contype='u'",
    )
  ).rows.map((r) => r.conname);
  out.uniqueIndexes = cons;
  for (const c of cons)
    await a.query(`ALTER TABLE decision DROP CONSTRAINT "${c}"`);
  out.withoutIndex = await plan();
  out.insertWithoutIndexes = await insert();
  const L = "SELECT pg_advisory_xact_lock(hashtextextended($1, 41))",
    t0 = performance.now(),
    log = [],
    note = (who, what) =>
      log.push({
        ms: Math.round(performance.now() - t0),
        connection: who,
        event: what,
      });
  await a.query("BEGIN");
  await a.query(L, ["gala"]);
  note("A", "holds the lock for show gala");
  await b.query("BEGIN");
  await b.query("SET LOCAL lock_timeout='1s'");
  await b.query(L, ["other"]);
  note("B", "takes the lock for show other at once");
  await b.query(L, ["gala"]).then(
    () => note("B", "unexpected"),
    (e) => note("B", `gives up on gala: ${e.code} ${e.message}`),
  );
  await b.query("ROLLBACK");
  await b.query("BEGIN");
  const wait = b
    .query(L, ["gala"])
    .then(() => note("B", "acquires gala after A commits"));
  await new Promise((r) => setTimeout(r, 300));
  out.waiting = (
    await a.query(
      "SELECT locktype, mode, granted FROM pg_locks WHERE locktype='advisory' ORDER BY granted DESC",
    )
  ).rows;
  note("A", "commits");
  await a.query("COMMIT");
  await wait;
  await b.query("COMMIT");
  out.locks = log;
  await a.end();
  await b.end();
  fs.writeFileSync("evidence/database.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 1));
})();
