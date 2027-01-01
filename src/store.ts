import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Counter } from "prom-client";
import type { EntityManager } from "typeorm";
import {
  Edit,
  Model,
  Score,
  analyse,
  applyEdits,
  identity,
  loadData,
  validateScore,
} from "./stage";
import {
  Command,
  State,
  authorise,
  decide,
  meaning,
  opening,
  validateCommand,
} from "./show";
import { Decision, ModelRow, ScoreRow, Show } from "./entities";
import { db, networked } from "./database";
import { cached } from "./cache";
import { Engine } from "./engine";

const commits = new Counter({
  name: "parallax_decisions_total",
  help: "Newly accepted decisions",
  labelNames: ["action"],
});
const repeats = new Counter({
  name: "parallax_replayed_commands_total",
  help: "Repeated commands answered from the journal",
});
export const defaultScore: Score = loadData(
  process.env.SCORE === "tide" ? "tide" : "orbit",
);
export const currentModel: Model = loadData("model");
type Context = {
  state: State;
  score: Score;
  model: Model;
  scoreId: string;
  modelId: string;
  parent: string | null;
  stored: boolean;
};

@Injectable()
export class Ledger {
  private tail: Promise<unknown> = Promise.resolve();
  private scores = new Map<string, Score>();
  private models = new Map<string, Model>();
  constructor(private readonly engine: Engine) {}

  /** sql.js has one connection, so local mode runs transactions one at a time. */
  private exclusive<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    if (networked) return db.transaction(fn);
    const op = this.tail.then(() => db.transaction(fn));
    this.tail = op.catch(() => null);
    return op;
  }
  async remember(
    m: EntityManager,
    score: Score,
    model: Model,
    parent: string | null = null,
    edits: Edit[] | null = null,
  ) {
    const errors = validateScore(score);
    if (errors.length)
      throw new BadRequestException({
        message: "The score is not valid",
        details: errors,
      });
    const scoreId = identity(score),
      modelId = identity(model);
    await m
      .createQueryBuilder()
      .insert()
      .into(ScoreRow)
      .values({
        id: scoreId,
        body: score,
        parent,
        edits: edits as never,
        at: new Date().toISOString(),
      })
      .orIgnore()
      .execute();
    await m
      .createQueryBuilder()
      .insert()
      .into(ModelRow)
      .values({ id: modelId, body: model as never })
      .orIgnore()
      .execute();
    return { scoreId, modelId };
  }
  private async context(
    m: EntityManager,
    id: string,
    row: Show | null,
  ): Promise<Context> {
    if (!row)
      return {
        state: opening(defaultScore),
        score: defaultScore,
        model: currentModel,
        scoreId: identity(defaultScore),
        modelId: identity(currentModel),
        parent: null,
        stored: false,
      };
    const score =
      this.scores.get(row.scoreId) ??
      (await m.findOneByOrFail(ScoreRow, { id: row.scoreId })).body;
    const model =
      this.models.get(row.modelId) ??
      (await m.findOneByOrFail(ModelRow, { id: row.modelId })).body;
    if (this.scores.size > 500) this.scores.clear();
    this.scores.set(row.scoreId, score);
    this.models.set(row.modelId, model);
    return {
      state: row.state,
      score,
      model,
      scoreId: row.scoreId,
      modelId: row.modelId,
      parent: row.parent,
      stored: true,
    };
  }
  private async view(id: string, c: Context, s: State) {
    return {
      show: id,
      opened: c.stored,
      parent: c.parent,
      scoreId: c.scoreId,
      modelId: c.modelId,
      modelVersion: c.model.version,
      title: c.score.title,
      H: c.score.haze.length,
      ...s,
      ...analyse(c.score, s),
      instructions: await this.engine.run("counts", c.score, c.model, {
        state: s,
      }),
    };
  }
  async at(id: string, cut?: number): Promise<Context> {
    const c = await this.context(
      db.manager,
      id,
      await db.manager.findOneBy(Show, { id }),
    );
    if (cut === undefined || cut === c.state.version) return c;
    if (cut > c.state.version)
      throw new BadRequestException(
        `Version ${cut} does not exist; the latest is ${c.state.version}`,
      );
    if (cut === 0) return { ...c, state: opening(c.score) };
    const row = await db.manager.findOneByOrFail(Decision, {
      show: id,
      version: cut,
    });
    return { ...c, state: row.snapshot };
  }
  async read(id: string, cut?: number) {
    const c = await this.at(id, cut);
    return cached(
      `${id}:${c.scoreId}:${c.modelId}:${c.stored ? c.state.version : "dark"}`,
      () => this.view(id, c, c.state),
    );
  }
  async events(id: string) {
    const rows = await db.manager.find(Decision, {
      where: { show: id },
      order: { version: "ASC" },
      select: [
        "version",
        "key",
        "actor",
        "command",
        "snapshot",
        "scoreId",
        "modelId",
        "requestId",
        "at",
        "seq",
        "show",
      ],
    });
    return rows;
  }
  shows() {
    return db.manager
      .createQueryBuilder(Show, "s")
      .orderBy("s.id")
      .limit(200)
      .getMany()
      .then((r) =>
        r.map((s) => ({
          id: s.id,
          phase: s.state.phase,
          version: s.state.version,
          scoreId: s.scoreId,
          parent: s.parent,
        })),
      );
  }
  async score(id: string) {
    const s = await db.manager.findOneBy(ScoreRow, { id });
    if (!s) throw new NotFoundException("Unknown score");
    return s;
  }
  private async lock(m: EntityManager, id: string) {
    if (!networked) return;
    // 1) advisory lock on the show name: covers a show that has no row yet.
    // 2) the show row. 3) journal insert. Every writer uses this order, and no
    // writer takes two shows, so unrelated shows never wait for each other.
    await m.query("SET LOCAL lock_timeout = '4s'");
    await m.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 41))", [
      id,
    ]);
  }
  private row(m: EntityManager, id: string) {
    return m.findOne(Show, {
      where: { id },
      ...(networked ? { lock: { mode: "pessimistic_write" as const } } : {}),
    });
  }
  async create(
    id: string,
    score: Score,
    parent: string | null,
    edits: Edit[] | null = null,
    base: Score | null = null,
  ) {
    return this.exclusive(async (m) => {
      await this.lock(m, id);
      if (await this.row(m, id))
        throw new ConflictException("That show name is already in use");
      if (parent && !(await m.findOneBy(Show, { id: parent })))
        throw new NotFoundException("The parent show does not exist");
      const parentScore = base
        ? (await this.remember(m, base, currentModel)).scoreId
        : null;
      const ids = await this.remember(
        m,
        score,
        currentModel,
        parentScore,
        edits,
      );
      await m.insert(Show, {
        id,
        state: opening(score) as never,
        ...ids,
        parent,
      });
      return { id, parent, ...ids, parentScore };
    });
  }
  async accept(
    base: Score,
    edits: Edit[],
    show: string,
    parentShow: string | null,
  ) {
    const errors = validateScore(base);
    if (errors.length)
      throw new BadRequestException({
        message: "The score is not valid",
        details: errors,
      });
    if (
      !edits.length ||
      !edits.every(
        (e) =>
          base.cues.some((c) => c.tick === e.beat) &&
          [0, 1, 2].includes(e.screen) &&
          Number.isInteger(e.pixel) &&
          e.pixel >= 0 &&
          e.pixel < (e.screen === 2 ? 9 : 6),
      )
    )
      throw new BadRequestException(
        "Each edit needs a cue beat, a screen and a pixel",
      );
    return this.create(show, applyEdits(base, edits), parentShow, edits, base);
  }
  async apply(id: string, c: Command, actor: string, requestId: string) {
    validateCommand(c);
    authorise(c.action, actor);
    // Warm the planner before taking any lock; the lock then covers only lookups.
    if (c.action === "open" || c.action === "queue") {
      const k = await this.at(id);
      await this.engine.run("certified", k.score, k.model);
    }
    const result = await this.exclusive(async (m) => {
      await this.lock(m, id);
      const prev = await m.findOneBy(Decision, { show: id, key: c.key });
      if (prev) {
        if (prev.actor !== actor || meaning(prev.command) !== meaning(c))
          throw new ConflictException(
            "This command key was already used with a different meaning",
          );
        return { replayed: true, body: prev.response ?? prev.snapshot };
      }
      const show = await this.row(m, id);
      const ctx = await this.context(m, id, show);
      const { score, model } = ctx;
      const state = await decide(
        {
          score,
          model,
          certified: () => this.engine.run("certified", score, model),
          admissible: (s, target) =>
            this.engine.run("admissible", score, model, { state: s, target }),
          audit: async () => {
            const rows = await m.find(Decision, {
              where: { show: id },
              order: { version: "ASC" },
            });
            return this.engine.run("audit", score, model, {
              rows,
              final: ctx.state,
            });
          },
        },
        ctx.state,
        c,
      );
      const ids = show
        ? { scoreId: ctx.scoreId, modelId: ctx.modelId }
        : await this.remember(m, score, model);
      if (show) await m.update(Show, { id }, { state: state as never });
      else
        await m.insert(Show, {
          id,
          state: state as never,
          ...ids,
          parent: null,
        });
      const body = await this.view(id, { ...ctx, stored: true }, state);
      await m.insert(Decision, {
        show: id,
        version: state.version,
        key: c.key,
        actor,
        command: c as never,
        snapshot: state as never,
        response: body as never,
        ...ids,
        requestId,
        at: new Date().toISOString(),
      });
      return { replayed: false, body };
    });
    if (result.replayed) repeats.inc();
    else commits.inc({ action: c.action });
    return result;
  }
  async report(id: string, cut?: number) {
    const c = await this.at(id, cut);
    const rows = (await this.events(id)).filter(
      (r) => r.version <= c.state.version,
    );
    const audit = await this.engine.run("audit", c.score, c.model, {
      rows,
      final: c.state,
    });
    return {
      show: id,
      version: c.state.version,
      phase: c.state.phase,
      parent: c.parent,
      score: c.score,
      scoreId: c.scoreId,
      modelId: c.modelId,
      model: c.model,
      release: process.env.RELEASE || "development",
      state: c.state,
      audit,
      comparison: await this.engine.run("compare", c.score, c.model),
      events: rows.map((r) => ({
        version: r.version,
        actor: r.actor,
        action: r.command.action,
        key: r.key,
        at: r.at,
        command: r.command,
      })),
    };
  }
}
