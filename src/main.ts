import "reflect-metadata";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Injectable,
  Module,
  Param,
  PipeTransform,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  ValidationPipe,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Request, Response, NextFunction, static as files } from "express";
import { resolve } from "node:path";
import { collectDefaultMetrics, register } from "prom-client";
import { Guard, Sessions } from "./auth";
import { cacheReady, connectCache } from "./cache";
import { db, networked } from "./database";
import { Engine } from "./engine";
import { Call, Errors, node, trace } from "./http";
import {
  Accept,
  Branch,
  Check,
  Command,
  Light,
  Login,
  NewShow,
  ScoreBody,
} from "./show";
import { Ledger, currentModel, defaultScore } from "./store";
import {
  Position,
  Score,
  examine,
  identity,
  probability,
  validateScore,
} from "./stage";

const release = process.env.RELEASE || "development";
collectDefaultMetrics();

@Injectable()
class Version implements PipeTransform {
  transform(v: unknown) {
    if (v === undefined || v === "") return undefined;
    if (typeof v !== "string" || !/^\d{1,6}$/.test(v))
      throw new BadRequestException("at must be a version number");
    return Number(v);
  }
}
const sound = (score: Score) => {
  const details = validateScore(score);
  if (details.length)
    throw new BadRequestException({
      message: "The score is not valid",
      details,
    });
  return score;
};
const director = (req: Call) => {
  if (req.actor !== "director")
    throw new ForbiddenException("Only the director may do this");
};

@Controller()
class Public {
  constructor(private readonly sessions: Sessions) {}
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node, release, cache: cacheReady() };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") login(@Body() input: Login) {
    return this.sessions.open(input.name, input.password);
  }
  @Post("logout") @UseGuards(Guard) logout(@Req() req: Call) {
    return this.sessions.close(req.jti, req.exp);
  }
}
@Controller("api")
@UseGuards(Guard)
class ConsoleApi {
  constructor(
    private readonly ledger: Ledger,
    private readonly engine: Engine,
  ) {}
  @Get("session") session(@Req() req: Call) {
    return {
      role: req.actor,
      expiresAt: new Date(req.exp * 1000).toISOString(),
    };
  }
  /** Without a show this is the production's default score, as in the starter. */
  @Get("score") async score(@Query("show") show?: string) {
    if (!show)
      return {
        ...defaultScore,
        scoreId: identity(defaultScore),
        model: currentModel,
      };
    const c = await this.ledger.at(show);
    return { ...c.score, scoreId: c.scoreId, model: c.model };
  }
  @Get("scores/:sid") stored(@Param("sid") sid: string) {
    return this.ledger.score(sid);
  }
  @Get("shows") shows() {
    return this.ledger.shows();
  }
  @Post("shows") create(@Body() b: NewShow, @Req() req: Call) {
    director(req);
    return this.ledger.create(b.id, sound(b.score), b.parent ?? null);
  }
  @Post("proposals/accept") accept(@Body() b: Accept, @Req() req: Call) {
    director(req);
    return this.ledger.accept(b.base, b.edits, b.show, b.parentShow ?? null);
  }
  @Post("lab/validate") validate(@Body() b: ScoreBody) {
    const errors = validateScore(b.score);
    return { valid: !errors.length, errors };
  }
  @Post("lab/assess") assess(@Body() b: ScoreBody) {
    return this.engine.study("assess", sound(b.score), currentModel);
  }
  @Post("lab/concession") concession(@Body() b: ScoreBody) {
    return this.engine.study("concession", sound(b.score), currentModel);
  }
  @Post("lab/certificate") labCertificate(@Body() b: ScoreBody) {
    return this.engine.study("certificate", sound(b.score), currentModel);
  }
  @Post("model/predict") predict(@Body() b: Light) {
    return {
      p: probability(currentModel, b),
      model: currentModel.version,
      modelId: identity(currentModel),
    };
  }
  @Get("show/:id/plan") async plan(
    @Param("id") id: string,
    @Query("at", Version) at?: number,
  ) {
    const c = await this.ledger.at(id, at);
    return {
      show: id,
      version: c.state.version,
      scoreId: c.scoreId,
      modelId: c.modelId,
      ...(await this.engine.run("recommend", c.score, c.model, {
        state: c.state,
      })),
    };
  }
  /** The policy at any hypothetical state, for a reviewer expanding branches. */
  @Post("show/:id/explore") async explore(
    @Param("id") id: string,
    @Body() b: Branch,
  ) {
    const c = await this.ledger.at(id);
    const state = this.branch(c.score, b);
    return {
      show: id,
      version: c.state.version,
      scoreId: c.scoreId,
      modelId: c.modelId,
      ...(await this.engine.run("recommend", c.score, c.model, { state })),
    };
  }
  @Get("show/:id/analysis") async analysis(
    @Param("id") id: string,
    @Query("at", Version) at?: number,
  ) {
    const c = await this.ledger.at(id, at);
    return {
      view: await this.ledger.read(id, at),
      ...(await this.engine.study("assess", c.score, c.model)),
    };
  }
  @Get("show/:id/compare") async compare(@Param("id") id: string) {
    const c = await this.ledger.at(id);
    return {
      show: id,
      scoreId: c.scoreId,
      modelId: c.modelId,
      ...(await this.engine.study("compare", c.score, c.model)),
    };
  }
  @Get("show/:id/certificate") async certificate(@Param("id") id: string) {
    const c = await this.ledger.at(id);
    return this.engine.study("certificate", c.score, c.model);
  }
  @Get("show/:id/report") report(
    @Param("id") id: string,
    @Query("at", Version) at?: number,
  ) {
    return this.ledger.report(id, at);
  }
  @Get("show/:id/events") events(@Param("id") id: string) {
    return this.ledger.events(id);
  }
  @Post("show/:id/check") async check(
    @Param("id") id: string,
    @Body() b: Check,
    @Query("at", Version) at?: number,
  ) {
    const c = await this.ledger.at(id, at);
    const s: Position = b.from
      ? this.branch(c.score, b.from as Branch)
      : c.state;
    const r = examine(c.score, c.model, s, b.target, b.stall ?? -1);
    const safe =
      r.ok &&
      !!r.frame &&
      (await this.engine.run<boolean>("admissible", c.score, c.model, {
        state: s,
        target: b.target,
      }));
    return {
      preview: true,
      show: id,
      version: c.state.version,
      admissible: safe,
      ...r,
    };
  }
  @Get("show/:id") state(
    @Param("id") id: string,
    @Query("at", Version) at?: number,
  ) {
    return this.ledger.read(id, at);
  }
  @Post("show/:id") async command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Call,
    @Res({ passthrough: true }) res: Response,
  ) {
    req.outcome = { show: id, key: c.key, action: c.action };
    const r = await this.ledger.apply(id, c, req.actor, req.request);
    res.setHeader("X-Replayed", String(r.replayed));
    req.outcome = {
      ...req.outcome,
      version: (r.body as { version: number }).version,
      replayed: r.replayed,
    };
    return r.body;
  }
  private branch(score: Score, b: Branch): Position {
    const ok =
      Number.isInteger(b.tick) &&
      b.tick >= 0 &&
      b.tick <= score.haze.length &&
      typeof b.fault === "boolean" &&
      Array.isArray(b.cells) &&
      b.cells.length === score.home.length &&
      new Set(b.cells).size === b.cells.length &&
      b.cells.every(
        (c) =>
          Number.isInteger(c) && c >= 0 && c < 18 && !score.blocked.includes(c),
      );
    if (!ok)
      throw new BadRequestException(
        "The branch is not a legal pose of this score",
      );
    return {
      tick: b.tick,
      cells: b.cells,
      fault: b.fault,
      energy: 0,
      loss: 0,
      previous: null,
    };
  }
}
@Module({
  controllers: [Public, ConsoleApi],
  providers: [Engine, Ledger, Sessions, Guard],
})
class App {}

async function main() {
  await db.initialize();
  if (networked && (await db.showMigrations()))
    throw new Error("Run node dist/migrate.js before starting");
  connectCache();
  const app = await NestFactory.create(App, { logger: ["error", "warn"] });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalFilters(new Errors());
  app.enableShutdownHooks();
  app.use(trace);
  app.use(files("public"));
  // Routed views are addresses of the single page.
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.method === "GET" &&
    !/^\/(api|health|metrics)(\/|$)/.test(req.path) &&
    !req.path.includes(".")
      ? res.sendFile(resolve("public/index.html"))
      : next(),
  );
  void app.get(Engine).run("certified", defaultScore, currentModel);
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
  console.log(JSON.stringify({ event: "ready", node, release }));
}
main().catch((e) => {
  console.error(JSON.stringify({ event: "failed_start", message: e.message }));
  process.exit(1);
});
