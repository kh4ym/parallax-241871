// Backup, restore into a separate PostgreSQL instance, replay there, and resume
// a show that was interrupted between a queued instruction and its outcome.
const fs = require("node:fs"),
  { execFileSync } = require("node:child_process"),
  { Client } = require("pg");
const X = require("../../tests/services.cjs"),
  { login } = require("../rehearsal.cjs");
const project = process.env.PROJECT,
  bin = process.env.PG_BIN ? process.env.PG_BIN + "/" : "",
  key = () => crypto.randomUUID(),
  out = {};
const live = async (path, token, body) => {
  const r = await fetch(process.env.BASE_URL + "/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: body && JSON.stringify(body),
  });
  return r.json();
};
const replay = (f, ...a) =>
  JSON.parse(execFileSync(process.execPath, ["scripts/replay.cjs", f, ...a]));
(async () => {
  const d = await login("director"),
    o = await login("operator"),
    show = "interrupted-" + Date.now().toString(36),
    P = "api/show/" + show;
  await live(P, d, { action: "open", key: key(), version: 0 });
  const queue = {
      action: "queue",
      key: key(),
      version: 1,
      target: (await live(P + "/plan", d)).target,
    },
    original = await live(P, d, queue);
  await live(P, o, { action: "record", key: key(), version: 2, stall: 0 });
  const before = { live: await live(P, d), pinned: await live(P + "?at=2", d) };
  const dump = execFileSync(
    "docker",
    [
      "exec",
      `${project}-db-1`,
      "pg_dump",
      "-U",
      "stage",
      "-Fc",
      "--no-owner",
      "stage",
    ],
    { maxBuffer: 2 ** 28 },
  );
  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync("exports/backup.dump", dump);
  const url = await X.database("restored");
  execFileSync(bin + "pg_restore", [
    "--no-owner",
    "-d",
    url,
    "exports/backup.dump",
  ]);
  const sql = new Client(url);
  await sql.connect();
  out.source = "PostgreSQL 17 container " + project;
  out.restoredInto =
    "separate PostgreSQL " +
    (await sql.query("SHOW server_version")).rows[0].server_version;
  out.backupBytes = dump.length;
  out.restoredRows = (
    await sql.query(
      "SELECT (SELECT count(*)::int FROM show) shows, (SELECT count(*)::int FROM decision) decisions",
    )
  ).rows[0];
  await sql.end();
  await X.server(4301, url, { REDIS_URL: "redis://127.0.0.1:1" });
  const token = async (r) =>
    (await X.api(4301)("login", { name: r, password: r + "-local" })).body
      .token;
  const d2 = X.api(4301, await token("director")),
    o2 = X.api(4301, await token("operator"));
  const all = (await d2("api/shows")).body
    .filter((s) => s.phase === "Published")
    .slice(0, 10);
  out.replayed = [];
  for (const s of all) {
    const r = (await d2(`api/show/${s.id}/report`)).body,
      f = "exports/restored.json";
    fs.writeFileSync(f, JSON.stringify(r));
    const v = replay(f);
    out.replayed.push({
      show: s.id,
      agreement: v.agreement,
      total: [v.state.energy, v.state.loss],
    });
  }
  const events = (await d2(P + "/events")).body;
  fs.writeFileSync("exports/interrupted.json", JSON.stringify(events));
  const two = replay("exports/interrupted.json", "2"),
    pinned = (await d2(P + "?at=2")).body,
    plan = (await d2(P + "/plan")).body,
    same = (await d2(P, queue)).body;
  out.interrupted = {
    show,
    versionTwo: {
      phase: pinned.phase,
      pending: pinned.pending,
      previous: pinned.previous,
      cells: pinned.cells,
      wall: pinned.wall.visible,
      stallUnused: !pinned.fault,
      sameAsBeforeBackup:
        JSON.stringify(pinned) === JSON.stringify(before.pinned),
      replayAgrees:
        JSON.stringify(two.state.pending) === JSON.stringify(pinned.pending),
      mayResume: two.next,
    },
    live: {
      version: (await d2(P)).body.version,
      sameAsBeforeBackup:
        JSON.stringify((await d2(P)).body) === JSON.stringify(before.live),
      policyBranch: { target: plan.target, guaranteed: plan.guaranteed },
    },
    originalQueueAgain: {
      sameAnswer: JSON.stringify(same) === JSON.stringify(original),
      journalRows: (await d2(P + "/events")).body.length,
    },
  };
  const q2 = (
      await d2(P, {
        action: "queue",
        key: key(),
        version: 3,
        target: plan.target,
      })
    ).body,
    r2 = (await o2(P, { action: "record", key: key(), version: 4, stall: -1 }))
      .body;
  out.interrupted.resumed = {
    queued: q2.version,
    recorded: r2.version,
    beat: r2.tick,
  };
  out.mustSurvive = [
    "show row: score id, model id, parent",
    "score and model rows",
    "decision rows: version, key, actor, command, response",
  ];
  out.canBeRegenerated = [
    "snapshot and show.state (by replay)",
    "walls and projections",
    "policy, values and certificates",
    "Redis entries",
  ];
  fs.writeFileSync("evidence/restore.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
  X.stopAll();
})().catch((e) => {
  console.error(e);
  X.stopAll();
  process.exitCode = 1;
});
