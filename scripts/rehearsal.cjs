const assert = require("node:assert/strict");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
async function request(path, token, body) {
  const r = await fetch(base + "/" + path, {
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
  });
  const v = await r.json();
  if (!r.ok) throw Error(JSON.stringify(v));
  return v;
}
async function login(name) {
  return (
    await request("login", "", {
      name,
      password:
        process.env[name.toUpperCase() + "_PASSWORD"] || name + "-local",
    })
  ).token;
}
async function field(actions, id) {
  const tokens = {
    director: await login("director"),
    operator: await login("operator"),
    critic: await login("critic"),
  };
  const path = "api/show/" + id;
  let s = await request(path, tokens.director);
  if (s.version !== 0) throw Error("Choose an unopened show");
  for (const cmd of actions) {
    const role =
      cmd.action === "record"
        ? "operator"
        : cmd.action === "publish"
          ? "critic"
          : "director";
    s = await request(path, tokens[role], {
      ...cmd,
      key: crypto.randomUUID(),
      version: s.version,
    });
  }
  const rows = await request(path + "/events", tokens.critic);
  assert.equal(rows.length, s.version);
  console.log(id, s.phase, rows.length);
  return rows;
}
/** Score-independent rehearsal: play the service's own preferred policy. */
async function preferred(id) {
  const t = {};
  for (const r of ["director", "operator", "critic"]) t[r] = await login(r);
  const path = "api/show/" + id,
    send = (role, s, x) =>
      request(path, t[role], {
        ...x,
        key: crypto.randomUUID(),
        version: s.version,
      });
  let s = await request(path, t.director);
  s = await send("director", s, { action: "open" });
  while (s.tick < s.H) {
    const { target } = await request(path + "/plan", t.director);
    s = await send("director", s, { action: "queue", target });
    s = await send("operator", s, { action: "record", stall: -1 });
  }
  s = await send("director", s, { action: "submit" });
  s = await send("critic", s, { action: "publish" });
  console.log(id, s.title, s.phase, s.version, `(${s.energy}, ${s.loss})`);
}
module.exports = { request, login, field };
if (require.main === module) preferred("show-" + Date.now());
