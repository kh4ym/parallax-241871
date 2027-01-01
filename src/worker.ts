import { parentPort } from "node:worker_threads";
import {
  Score,
  Model,
  Position,
  placements,
  examine,
  identity,
  same,
  validateScore,
} from "./stage";
import { Planner, Node, compare, greedyTarget, pair } from "./planner";
import { smallestConcession } from "./edits";

/** Exact calculations run here so the HTTP thread stays responsive. */
const planners = new Map<string, Planner>();
function planner(score: Score, model: Model) {
  const k = identity(score) + identity(model);
  const p = planners.get(k) ?? new Planner(score, model);
  planners.delete(k);
  planners.set(k, p);
  if (planners.size > 6) planners.delete(planners.keys().next().value!);
  return p;
}
type Row = {
  version: number;
  command: { action: string; target?: number[]; stall?: number };
};
const ops = {
  certified: (p: Planner) => p.solve(p.root()) < Infinity,
  admissible: (p: Planner, a: { state: Node; target: number[] }) =>
    p.admissible(a.state, a.target),
  counts: (p: Planner, a: { state: Node }) => {
    const s = a.state;
    if (s.tick >= p.H) return { possible: 0, admissible: 0 };
    const all = p.targets(s.cells);
    return {
      possible: all.length,
      admissible: all.filter((o) => p.worth(s, o) < Infinity).length,
    };
  },
  recommend: (p: Planner, a: { state: Node & Position }) => ({
    ...p.recommend({
      tick: a.state.tick,
      cells: a.state.cells,
      fault: a.state.fault,
    }),
    greedy: greedyTarget(p.score, p.model, p, a.state),
  }),
  certificate: (p: Planner) => new Planner(p.score, p.model).certificate(),
  compare: (p: Planner) => compare(p),
  /** Recalculate a journal and measure it against the preferred policy. */
  audit: (p: Planner, a: { rows: Row[]; final: Position }) => {
    let s: Position = {
      cells: p.score.home,
      tick: 0,
      energy: 0,
      loss: 0,
      fault: false,
      previous: null,
    };
    const beats: unknown[] = [];
    let pending: number[] | null = null;
    let reason =
      p.solve(p.root()) === Infinity ? "the score is not certified" : "";
    let firstAlternative: number | null = null;
    for (const r of a.rows) {
      if (reason) break;
      if (r.command.action === "queue") {
        pending = r.command.target!;
        if (!p.admissible(s, pending))
          reason = `version ${r.version} queued an inadmissible target`;
      } else if (r.command.action === "record") {
        const preferred = p.choose(s)?.cells ?? null;
        const x = examine(p.score, p.model, s, pending ?? [], r.command.stall);
        if (!x.ok || !x.frame) reason = `version ${r.version}: ${x.reason}`;
        else {
          const followed = !!preferred && same(preferred, pending!);
          if (!followed) firstAlternative ??= x.frame.tick;
          beats.push({
            tick: x.frame.tick,
            version: r.version,
            target: pending,
            stall: r.command.stall,
            cells: x.frame.cells,
            masks: x.masks,
            wall: x.wall,
            immediate: x.immediate,
            total: [x.frame.energy, x.frame.loss],
            preferred,
            followed,
          });
          s = x.frame;
        }
      }
    }
    if (
      !reason &&
      (s.tick !== a.final.tick ||
        !same(s.cells, a.final.cells) ||
        s.energy !== a.final.energy ||
        s.loss !== a.final.loss ||
        s.fault !== a.final.fault)
    )
      reason = "recalculated state differs from the stored state";
    return {
      ok: !reason,
      reason: reason || undefined,
      beats,
      total: [s.energy, s.loss],
      guaranteed: pair(p.solve(p.root())),
      firstAlternative,
      verdict: reason
        ? "invalid"
        : firstAlternative
          ? "valid alternative"
          : "preferred policy",
    };
  },
  assess: (p: Planner) => {
    const fresh = new Planner(p.score, p.model);
    const r = fresh.recommend(fresh.root());
    return {
      scoreId: p.scoreId,
      modelId: p.modelId,
      modelVersion: p.model.version,
      cues: p.score.cues.map((c) => {
        const q = placements(p.score, c.masks);
        return {
          tick: c.tick,
          sets: q.sets.length,
          assignments: q.assignments.length,
          examples: q.sets.slice(0, 8),
        };
      }),
      uninterrupted: pair(fresh.solve({ ...fresh.root(true) })),
      guaranteed: r.guaranteed,
      target: r.target,
      measure: r.measure,
    };
  },
  concession: (p: Planner) => smallestConcession(p.score),
};
export type Op = keyof typeof ops;
parentPort?.on(
  "message",
  (m: { id: number; op: Op; score: Score; model: Model; arg: never }) => {
    try {
      if (validateScore(m.score).length) throw new Error("Invalid score");
      parentPort!.postMessage({
        id: m.id,
        value: ops[m.op](planner(m.score, m.model), m.arg),
      });
    } catch (e) {
      parentPort!.postMessage({ id: m.id, error: (e as Error).message });
    }
  },
);
