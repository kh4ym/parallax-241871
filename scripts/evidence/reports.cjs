// Saves the critic's report of a show as JSON and as a printable PDF.
const fs = require("node:fs"),
  { chromium } = require("@playwright/test"),
  { login, request } = require("../rehearsal.cjs");
(async () => {
  const [show] = process.argv.slice(2),
    token = await login("critic");
  fs.writeFileSync(
    `evidence/journals/${show}-report.json`,
    JSON.stringify(await request(`api/show/${show}/report`, token), null, 1),
  );
  const b = await chromium.launch(),
    p = await b.newPage();
  await p.goto(`${process.env.BASE_URL}/show/${show}/journal`);
  await p.getByLabel("Desk").selectOption("critic");
  await p
    .getByLabel("Password", { exact: true })
    .fill(process.env.CRITIC_PASSWORD || "critic-local");
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.getByTestId("verdict").waitFor();
  await p.pdf({
    path: `evidence/journals/${show}-critic-report.pdf`,
    format: "A4",
    printBackground: true,
  });
  await b.close();
})();
