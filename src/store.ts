import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Command, State, decide, opening, view } from "./show";
import { Counter } from "prom-client";
@Entity()
export class Show {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
}
@Entity()
@Index(["show", "version"], { unique: true })
@Index(["show", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() show!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column() at!: string;
}
const url = process.env.DATABASE_URL;
const common = { entities: [Show, Decision], synchronize: !url };
export const db = new DataSource(
  url
    ? { type: "postgres", url, ...common }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "parallax.sqlite",
        autoSave: true,
        ...common,
      },
);
const hits = new Counter({
  name: "parallax_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "parallax_decisions_total",
  help: "Decisions",
  labelNames: ["action"],
});
const cache = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null;
cache?.on("error", () => console.warn("Cache offline"));
export async function init() {
  await db.initialize();
  if (cache)
    void cache.connect().catch(() => console.warn("Cache unavailable"));
}
@Injectable()
export class Ledger {
  private tail = Promise.resolve();
  async events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { show: id }, order: { version: "ASC" } });
  }
  async read(id: string, cut?: number) {
    const k = "show:" + id;
    const cached = cache?.isReady ? await cache.get(k).catch(() => null) : null;
    if (cached) {
      hits.inc({ result: "hit" });
      return JSON.parse(cached);
    }
    hits.inc({ result: "miss" });
    let state =
      (await db.getRepository(Show).findOneBy({ id }))?.state ?? opening();
    if (cut !== undefined) {
      if (!Number.isInteger(cut) || cut < 0 || cut > state.version)
        throw new BadRequestException("Unknown version");
      state =
        (await this.events(id)).filter((e) => e.version <= cut).at(-1)
          ?.snapshot ?? opening();
    }
    const data = view(state);
    if (cache?.isReady)
      await cache.set(k, JSON.stringify(data), { EX: 20 }).catch(() => null);
    return data;
  }
  async apply(id: string, c: Command, actor: string) {
    const run = () =>
      db.transaction(async (manager) => {
        const repo = manager.getRepository(Show);
        if (url)
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            id,
          ]);
        let show = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (!show) show = repo.create({ id, state: opening() });
        const journal = manager.getRepository(Decision);
        const prev = await journal.findOneBy({ show: id, key: c.key });
        if (prev) {
          if (prev.actor !== actor || prev.command.action !== c.action)
            throw new ConflictException("Key taken");
          return view(show.state);
        }
        show.state = decide(show.state, c, actor);
        await repo.save(show);
        await journal.insert({
          show: id,
          version: show.state.version,
          key: c.key,
          actor,
          command: c,
          snapshot: show.state,
          at: new Date().toISOString(),
        });
        return view(show.state);
      });
    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    const state = await op;
    commits.inc({ action: c.action });
    if (cache?.isReady) await cache.del("show:" + id).catch(() => null);
    return state;
  }
}
