import "reflect-metadata";
import { db } from "./database";
/** Controlled release step: run once, before any replica starts. */
void (async () => {
  await db.initialize();
  const done = await db.runMigrations({ transaction: "each" });
  console.log(
    JSON.stringify({
      migrations: done.map((m) => m.name),
      pending: await db.showMigrations(),
    }),
  );
  await db.destroy();
})().catch((e) => {
  console.error(JSON.stringify({ migration: "failed", message: e.message }));
  process.exit(1);
});
