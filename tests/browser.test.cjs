const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict");
const { chromium } = require("@playwright/test"),
  fs = require("node:fs"),
  X = require("./services.cjs");
const P = 4201,
  base = process.env.BASE_URL || "http://127.0.0.1:" + P,
  shots = process.env.SHOTS,
  stamp = Date.now().toString(36);
const pass = (r) => process.env[r.toUpperCase() + "_PASSWORD"] || r + "-local";
let browser;
before(async () => {
  if (!process.env.BASE_URL) {
    const url = await X.database("it_browser");
    X.migrate(url);
    await X.server(P, url);
  }
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  X.stopAll();
});
async function desk(role, show, size = { width: 1280, height: 900 }) {
  const page = await (await browser.newContext({ viewport: size })).newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(`${base}/show/${show}/stage`);
  await page.getByLabel("Desk").selectOption(role);
  await page.getByLabel("Password", { exact: true }).fill(pass(role));
  const secret = page.getByLabel("Password", { exact: true });
  await page.getByLabel("Show password").check();
  assert.equal(await secret.getAttribute("type"), "text");
  await page.getByLabel("Show password").uncheck();
  assert.equal(await secret.getAttribute("type"), "password");
  if (role === "director") await snap(page, "0-sign-in");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByTestId("phase").waitFor();
  return page;
}
const snap = async (page, name) => {
  if (shots) {
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  }
};
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
const version = (p, n) =>
  p
    .getByTestId("version")
    .filter({ hasText: new RegExp(`^Version ${n}$`) })
    .waitFor({ timeout: 10000 });
test("journey 1: three desks take a show from opening to publication, with a stall", async () => {
  const show = "gala-" + stamp,
    [d, o, c] = await Promise.all(
      ["director", "operator", "critic"].map((r) => desk(r, show)),
    );
  await snap(d, "1-opening");
  await click(d, "Open show");
  await version(d, 1);
  await version(o, 1);
  for (let beat = 0, v = 1; beat < 8; beat++, v += 2) {
    await click(d, "Recommend");
    await click(d, "Use it");
    await click(d, "Queue frame");
    await version(d, v + 1);
    await version(o, v + 1);
    assert.match(await o.getByTestId("pending").innerText(), /Pending target/);
    if (!beat) await snap(o, "2-first-pending");
    await click(o, beat ? "Full execution" : "Stall A");
    await version(o, v + 2);
    await version(d, v + 2);
    if (beat === 1) await snap(d, "3-first-cue");
  }
  await click(d, "Submit for review");
  await version(c, 18);
  await click(c, "Publish");
  await version(c, 19);
  assert.equal(await c.getByTestId("phase").innerText(), "Published");
  await snap(c, "4-curtain-call");
  await c.getByRole("link", { name: "Journal" }).click();
  await c.getByTestId("verdict").waitFor();
  assert.match(await c.getByTestId("report").innerText(), /Journal verified/);
  assert.match(await c.getByTestId("verdict").innerText(), /preferred policy/);
  await snap(c, "5-critic-report");
  await c.getByRole("link", { name: "Policy" }).click();
  await c.getByRole("button", { name: "Compare policies" }).click();
  await c.getByTestId("compare").waitFor();
  await snap(c, "6-policy");
  assert.deepEqual([...d.errors, ...o.errors, ...c.errors], []);
});
test("journey 2: a preview never moves the live show; a pinned version survives a lost connection", async () => {
  const show = "pin-" + stamp,
    d = await desk("director", show);
  await click(d, "Open show");
  await version(d, 1);
  await d.getByLabel("Cube A target").selectOption("1");
  await click(d, "Preview");
  await d.getByTestId("preview").waitFor();
  assert.match(await d.getByTestId("preview").innerText(), /not admissible/);
  await version(d, 1);
  await click(d, "Queue frame");
  await d.getByTestId("notice").filter({ hasText: "Refused" }).waitFor();
  await version(d, 1);
  await snap(d, "7-refused");
  await d
    .getByRole("button", { name: /^East pixel 4, dark/ })
    .first()
    .click();
  assert.match(
    await d.getByTestId("inspector").first().innerText(),
    /C in cell 16/,
  );
  await click(d, "Recommend");
  await click(d, "Use it");
  await click(d, "Queue frame");
  await version(d, 2);
  await d.goto(`${base}/show/${show}/stage?at=1`);
  await version(d, 1);
  await d.context().setOffline(true);
  await d.getByTestId("offline").waitFor({ timeout: 10000 });
  await d.context().setOffline(false);
  await d.getByTestId("offline").waitFor({ state: "detached", timeout: 10000 });
  await version(d, 1);
  assert.match(d.url(), /at=1/);
  assert.match(
    await d.locator(".pinned").innerText(),
    /live show is at version 2/,
  );
  assert.deepEqual(d.errors, []);
});
test("journey 3: the matinee dispute ends in an accepted concession", async () => {
  const d = await desk("director", "dispute-" + stamp);
  await d.getByRole("link", { name: "Score editor" }).click();
  await click(d, "Move first cue one beat earlier");
  await click(d, "Check feasibility");
  await d.getByTestId("assess").waitFor();
  assert.match(
    await d.getByTestId("assess").innerText(),
    /No performance can be guaranteed/,
  );
  await click(d, "Show the council why");
  await d.getByText("Download proof").waitFor();
  await click(d, "Find smallest concession");
  await d.getByTestId("concession").waitFor();
  assert.match(await d.getByTestId("concession").innerText(), /6 edits/);
  await snap(d, "8-concession");
  await d
    .getByTestId("concession")
    .getByLabel("New show name")
    .fill("revised-" + stamp);
  await click(d, "Accept and create linked show");
  await d.waitForURL(/revised-/);
  await click(d, "Open show");
  await version(d, 1);
  assert.deepEqual(d.errors, []);
});
test("journey 4: caretaker's studio on a phone, an expired session and sign-out", async () => {
  const c = await desk("critic", "phone-" + stamp, { width: 390, height: 800 });
  await c.getByRole("link", { name: "Caretaker's studio" }).click();
  assert.match(
    await c.getByTestId("experiment").innerText(),
    /although neither frame/,
  );
  await snap(c, "9-caretaker-phone");
  await c.getByLabel("Stalled in cell 0").check();
  assert.match(
    await c.getByTestId("experiment").innerText(),
    /does not appear/,
  );
  assert.ok(
    await c.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "no sideways scrolling",
  );
  await c.evaluate(() => {
    const u = JSON.parse(sessionStorage.parallax);
    u.token = "expired";
    sessionStorage.parallax = JSON.stringify(u);
  });
  await c.reload();
  await c.getByText("Your session has ended").waitFor();
  await snap(c, "10-expired");
  await c.getByLabel("Desk").selectOption("critic");
  await c.getByLabel("Password", { exact: true }).fill(pass("critic"));
  await click(c, "Sign in");
  await click(c, "Sign out");
  await c.getByRole("heading", { name: "Sign in to a desk" }).waitFor();
  assert.deepEqual(c.errors, []);
});
