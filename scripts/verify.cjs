// node scripts/verify.cjs <score.json> <model.json> <certificate.json>
const fs = require("node:fs");
const { check, Rejected } = require("./lib/check-certificate.cjs");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const [score, model, cert] = process.argv.slice(2, 5).map(read);
try {
  console.log(
    JSON.stringify(
      { accepted: true, title: score.title, ...check(score, model, cert) },
      null,
      2,
    ),
  );
} catch (e) {
  if (!(e instanceof Rejected)) throw e;
  console.log(
    JSON.stringify({ accepted: false, firstRejectedClaim: e.message }, null, 2),
  );
  process.exitCode = 1;
}
