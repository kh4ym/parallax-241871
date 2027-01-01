import type { MigrationInterface, QueryRunner } from "typeorm";
import { Score, identity, loadData } from "./stage";

/** The schema shipped with the starter. A no-op on an existing starter database. */
export class Baseline1700000000000 implements MigrationInterface {
  name = "Baseline1700000000000";
  async up(q: QueryRunner) {
    await q.query(
      `CREATE TABLE IF NOT EXISTS show (id varchar PRIMARY KEY, state text NOT NULL)`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS decision (
      seq serial PRIMARY KEY, show varchar NOT NULL REFERENCES show(id),
      version integer NOT NULL, actor varchar NOT NULL, key varchar NOT NULL,
      command text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL,
      UNIQUE(show,version), UNIQUE(show,key))`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP TABLE decision`);
    await q.query(`DROP TABLE show`);
  }
}
/** Score and model identities, original responses, and the two facts the starter lost. */
export class Evidence1700000000001 implements MigrationInterface {
  name = "Evidence1700000000001";
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE score (id varchar PRIMARY KEY, body text NOT NULL,
      parent varchar REFERENCES score(id), edits text, "at" varchar NOT NULL)`);
    await q.query(
      `CREATE TABLE model (id varchar PRIMARY KEY, body text NOT NULL)`,
    );
    await q.query(
      `CREATE TABLE revoked (jti varchar PRIMARY KEY, expires integer NOT NULL)`,
    );
    const score: Score = loadData(
      process.env.SCORE === "tide" ? "tide" : "orbit",
    );
    const old = loadData("model-starter");
    const sid = identity(score),
      mid = identity(old);
    await q.query(`INSERT INTO score VALUES ($1,$2,NULL,NULL,$3)`, [
      sid,
      JSON.stringify(score),
      new Date().toISOString(),
    ]);
    await q.query(`INSERT INTO model VALUES ($1,$2)`, [
      mid,
      JSON.stringify(old),
    ]);
    await q.query(
      `ALTER TABLE show ADD score_id varchar REFERENCES score(id), ADD model_id varchar REFERENCES model(id), ADD parent varchar`,
    );
    await q.query(
      `ALTER TABLE decision ADD score_id varchar REFERENCES score(id), ADD model_id varchar REFERENCES model(id), ADD response text, ADD request_id varchar`,
    );
    await q.query(`UPDATE show SET score_id=$1, model_id=$2`, [sid, mid]);
    await q.query(`UPDATE decision SET score_id=$1, model_id=$2`, [sid, mid]);
    // Starter snapshots have no previous pose and forget a stall after one beat.
    // Both are derivable from the accepted commands, which are left untouched.
    for (const { id } of await q.query(`SELECT id FROM show`)) {
      let previous: number[] | null = null,
        cells = score.home,
        fault = false,
        last = null;
      for (const r of await q.query(
        `SELECT seq, command, snapshot FROM decision WHERE show=$1 ORDER BY version`,
        [id],
      )) {
        const c = JSON.parse(r.command),
          s = JSON.parse(r.snapshot);
        if (c.action === "record") {
          previous = cells;
          cells = s.cells;
          fault ||= (c.stall ?? -1) >= 0;
        }
        last = { ...s, previous, fault };
        await q.query(`UPDATE decision SET snapshot=$1 WHERE seq=$2`, [
          JSON.stringify(last),
          r.seq,
        ]);
      }
      if (last)
        await q.query(`UPDATE show SET state=$1 WHERE id=$2`, [
          JSON.stringify(last),
          id,
        ]);
    }
    await q.query(
      `ALTER TABLE show ALTER score_id SET NOT NULL, ALTER model_id SET NOT NULL`,
    );
    await q.query(
      `ALTER TABLE decision ALTER score_id SET NOT NULL, ALTER model_id SET NOT NULL`,
    );
  }
  async down(q: QueryRunner) {
    await q.query(
      `ALTER TABLE decision DROP score_id, DROP model_id, DROP response, DROP request_id`,
    );
    await q.query(`ALTER TABLE show DROP score_id, DROP model_id, DROP parent`);
    await q.query(`DROP TABLE revoked, model, score`);
  }
}
/** The database itself refuses to rewrite history or a published show. */
export class Protection1700000000002 implements MigrationInterface {
  name = "Protection1700000000002";
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE decision ADD CONSTRAINT decision_version CHECK (version >= 1),
      ADD CONSTRAINT decision_actor CHECK (actor IN ('director','operator','critic'))`);
    await q.query(`CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION '% is immutable', TG_TABLE_NAME USING ERRCODE='23001'; END $$`);
    for (const t of ["decision", "score", "model"])
      await q.query(
        `CREATE TRIGGER ${t}_immutable BEFORE UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION refuse_change()`,
      );
    await q.query(`CREATE TRIGGER show_published BEFORE UPDATE OR DELETE ON show FOR EACH ROW
      WHEN (OLD.state::json->>'phase' = 'Published') EXECUTE FUNCTION refuse_change()`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP FUNCTION refuse_change() CASCADE`);
    await q.query(
      `ALTER TABLE decision DROP CONSTRAINT decision_version, DROP CONSTRAINT decision_actor`,
    );
  }
}
