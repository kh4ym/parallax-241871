import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import type { Model, Score } from "./stage";
import type { Op } from "./worker";

class Lane {
  private worker?: Worker;
  private next = 0;
  private waiting = new Map<
    number,
    { ok: (v: never) => void; no: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  constructor(private readonly limitMs: number) {}
  private start() {
    const w = new Worker(join(__dirname, "worker.js"));
    w.on("message", (m: { id: number; value: never; error?: string }) => {
      const p = this.waiting.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.waiting.delete(m.id);
      if (m.error) p.no(new Error(m.error));
      else p.ok(m.value);
    });
    w.on("error", () => this.reset("The calculation stopped unexpectedly"));
    w.unref();
    return w;
  }
  reset(why: string) {
    void this.worker?.terminate();
    this.worker = undefined;
    for (const p of this.waiting.values()) {
      clearTimeout(p.timer);
      p.no(new ServiceUnavailableException(why));
    }
    this.waiting.clear();
  }
  run<T>(op: Op, score: Score, model: Model, arg?: unknown) {
    this.worker ??= this.start();
    const id = ++this.next;
    return new Promise<T>((ok, no) => {
      const timer = setTimeout(
        () =>
          this.reset(
            `The calculation exceeded ${this.limitMs / 1000} s and was abandoned`,
          ),
        this.limitMs,
      );
      this.waiting.set(id, { ok: ok as never, no, timer });
      this.worker!.postMessage({ id, op, score, model, arg });
    });
  }
}
/** Two lanes: a long editor search can never delay a live decision. */
@Injectable()
export class Engine implements OnModuleDestroy {
  private live = new Lane(20_000);
  private lab = new Lane(120_000);
  run<T = any>(op: Op, score: Score, model: Model, arg?: unknown) {
    return this.live.run<T>(op, score, model, arg);
  }
  study<T = any>(op: Op, score: Score, model: Model, arg?: unknown) {
    return this.lab.run<T>(op, score, model, arg);
  }
  onModuleDestroy() {
    this.live.reset("Shutting down");
    this.lab.reset("Shutting down");
  }
}
