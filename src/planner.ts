import {
  Score,
  Model,
  Position,
  beatLoss,
  distance,
  pixelsOf,
  identity,
  geometryProblem,
  placements,
  examine,
  moversOf,
  same,
  label,
} from "./stage";

/** Energy and loss packed so that numeric order is the required pair order. */
const UNIT = 1e6;
export const pair = (v: number): [number, number] | null =>
  Number.isFinite(v) ? [Math.floor(v / UNIT), v % UNIT] : null;
export type Node = { tick: number; cells: number[]; fault: boolean };
export const keyOf = (s: Node) =>
  `${s.tick}|${s.cells.join(",")}|${s.fault ? 1 : 0}`;
type Option = {
  code: number;
  cells: number[];
  movers: number[];
  energy: number;
};

/**
 * Exact minimax over (beat, labelled pose, stall already used). The previous
 * wall is not part of the key: the next visible wall needs only the present pose.
 */
export class Planner {
  readonly H: number;
  readonly n: number;
  private memo: Float64Array;
  private pow: number[];
  private optionsOf = new Map<number, Option[]>();
  private near: number[][];
  private bits: number[][];
  private seal: number;
  private cue = new Map<number, number[]>();
  private losses = new Map<number, number>();
  states = 0;
  elapsedMs = 0;
  readonly scoreId: string;
  readonly modelId: string;
  constructor(
    readonly score: Score,
    readonly model: Model,
  ) {
    this.H = score.haze.length;
    this.n = score.home.length;
    this.pow = [1, 18, 324, 5832, 104976];
    this.memo = new Float64Array(this.pow[this.n] * (this.H + 1) * 2).fill(-1);
    this.near = Array.from({ length: 18 }, (_, c) =>
      Array.from({ length: 18 }, (_, d) => d).filter(
        (d) => !score.blocked.includes(d) && distance(c, d) <= 1,
      ),
    );
    this.bits = Array.from({ length: 18 }, (_, c) =>
      pixelsOf(c).map((p) => 1 << p),
    );
    this.seal = score.seal.reduce((a, p) => a | (1 << p), 0);
    for (const c of score.cues)
      this.cue.set(
        c.tick,
        c.masks.map((m) => m.reduce((a, p) => a | (1 << p), 0)),
      );
    this.scoreId = identity(score);
    this.modelId = identity(model);
  }
  private code(cells: number[]) {
    let v = 0;
    for (let i = 0; i < cells.length; i++) v += cells[i] * this.pow[i];
    return v;
  }
  private mask(cells: number[], k: number) {
    let v = 0;
    for (const c of cells) v |= this.bits[c][k];
    return v;
  }
  private slot(t: number, code: number, fault: boolean) {
    return (t * 2 + Number(fault)) * this.pow[this.n] + code;
  }
  /** Geometrically possible instructions in target order (A first). */
  targets(cells: number[]): Option[] {
    const code = this.code(cells);
    const known = this.optionsOf.get(code);
    if (known) return known;
    const out: Option[] = [];
    const visit = (a: number[], movers: number[]) => {
      const i = a.length;
      if (i === this.n) {
        for (const p of movers)
          for (const q of movers)
            if (p < q && a[p] === cells[q] && a[q] === cells[p]) return;
        out.push({
          code: this.code(a),
          cells: a,
          movers,
          energy: movers.reduce(
            (n, m) => n + (Math.abs(a[m] - cells[m]) === 9 ? 2 : 1),
            0,
          ),
        });
        return;
      }
      for (const c of this.near[cells[i]]) {
        if (c !== cells[i] && movers.length === 2) continue;
        if (a.includes(c)) continue;
        visit([...a, c], c === cells[i] ? movers : [...movers, i]);
      }
    };
    visit([], []);
    // Bounded: four free cubes have 73,440 poses and this cache dominates memory.
    if (this.optionsOf.size < 20000) this.optionsOf.set(code, out);
    return out;
  }
  /** A cube too far from home can never satisfy the closing obligation. */
  late(tick: number, cells: number[]) {
    const left = this.H - tick;
    let sum = 0;
    for (let i = 0; i < cells.length; i++) {
      const d = distance(cells[i], this.score.home[i]);
      if (d > left) return true;
      sum += d;
    }
    return sum > 2 * left;
  }
  /** Immediate violation of a realised frame, or null. */
  violation(tick: number, from: number[], to: number[]): string | null {
    for (let i = 0; i < to.length; i++)
      for (let j = i + 1; j < to.length; j++)
        if (to[i] === to[j]) return "collision";
    if (((this.mask(from, 3) | this.mask(to, 3)) & this.seal) === this.seal)
      return "breach";
    const cue = this.cue.get(tick);
    if (cue && cue.some((m, k) => m !== this.mask(to, k))) return "cue";
    if (tick === this.H && !same(to, this.score.home)) return "home";
    return null;
  }
  private immediate(tick: number, to: number[], moved: number, energy: number) {
    let m = this.mask(to, 3),
      marks = 0;
    for (; m; m &= m - 1) marks++;
    const k = tick * 100 + marks * 10 + moved;
    let loss = this.losses.get(k);
    if (loss === undefined) {
      loss = beatLoss(this.model, marks, moved, this.score.haze[tick - 1]);
      this.losses.set(k, loss);
    }
    return energy * UNIT + loss;
  }
  outcomes(s: Node, o: Option) {
    const all = [{ stall: -1, cells: o.cells, fault: s.fault }];
    if (!s.fault)
      for (const m of o.movers) {
        const r = o.cells.slice();
        r[m] = s.cells[m];
        all.push({ stall: m, cells: r, fault: true });
      }
    return all;
  }
  /** Guaranteed value of one instruction. Infinity when it is inadmissible. */
  worth(s: Node, o: Option) {
    const t = s.tick + 1;
    const all = this.outcomes(s, o);
    for (const r of all)
      if (this.violation(t, s.cells, r.cells)) return Infinity;
    let worst = 0;
    for (const r of all) {
      const tail = this.value({ tick: t, cells: r.cells, fault: r.fault });
      if (tail === Infinity) return Infinity;
      const v =
        tail +
        this.immediate(
          t,
          r.cells,
          o.movers.length - Number(r.stall >= 0),
          o.energy,
        );
      if (v > worst) worst = v;
    }
    return worst;
  }
  value(s: Node): number {
    const slot = this.slot(s.tick, this.code(s.cells), s.fault);
    if (this.memo[slot] !== -1) return this.memo[slot];
    let best = Infinity;
    if (s.tick === this.H) best = same(s.cells, this.score.home) ? 0 : Infinity;
    else if (!this.late(s.tick, s.cells))
      for (const o of this.targets(s.cells))
        best = Math.min(best, this.worth(s, o));
    this.states++;
    this.memo[slot] = best;
    return best;
  }
  root(fault = false): Node {
    return { tick: 0, cells: this.score.home, fault };
  }
  openingBreach() {
    return (this.mask(this.score.home, 3) & this.seal) === this.seal;
  }
  solve(s: Node) {
    const t = performance.now();
    const v = s.tick === 0 && this.openingBreach() ? Infinity : this.value(s);
    this.elapsedMs += performance.now() - t;
    return v;
  }
  /** First target in lexicographic order that attains the value. */
  choose(s: Node): Option | null {
    const v = this.solve(s);
    if (s.tick >= this.H || v === Infinity) return null;
    return this.targets(s.cells).find((o) => this.worth(s, o) === v)!;
  }
  admissible(s: Node, target: number[]) {
    if (s.tick >= this.H || geometryProblem(this.score, s.cells, target))
      return false;
    const o = this.targets(s.cells).find((x) => same(x.cells, target));
    return !!o && this.worth(s, o) < Infinity;
  }
  recommend(s: Node) {
    const value = pair(this.solve(s));
    const before = s.tick < this.H ? this.targets(s.cells) : [];
    const ranked = before
      .map((o) => ({ target: o.cells, value: this.worth(s, o) }))
      .filter((o) => o.value < Infinity);
    const pick = this.choose(s);
    return {
      state: s,
      feasible: !!value,
      target: pick?.cells ?? null,
      guaranteed: value,
      possible: before.length,
      admissible: ranked.length,
      alternatives: ranked
        .sort((a, b) => a.value - b.value)
        .slice(0, 12)
        .map((o) => ({ target: o.target, value: pair(o.value) })),
      outcomes: pick
        ? this.outcomes(s, pick).map((r) => {
            const t = s.tick + 1;
            const next = { tick: t, cells: r.cells, fault: r.fault };
            const now = this.immediate(
              t,
              r.cells,
              pick.movers.length - Number(r.stall >= 0),
              pick.energy,
            );
            return {
              stall: r.stall,
              label: r.stall < 0 ? "Full execution" : "Stall " + label(r.stall),
              next,
              immediate: pair(now),
              continuation: pair(this.value(next)),
              total: pair(now + this.value(next)),
              nextTarget: this.choose(next)?.cells ?? null,
            };
          })
        : [],
      uninterrupted: value ? this.trace(s, () => -1) : null,
      worst: value ? this.worstPath(s) : null,
      measure: this.measure(),
    };
  }
  /** Follow the policy while `pick` decides each outcome. */
  trace(s: Node, pick: (s: Node, o: Option) => number) {
    const beats = [];
    let total = 0,
      at = s;
    while (at.tick < this.H) {
      const o = this.choose(at);
      if (!o) return null;
      const stall = pick(at, o);
      const r = this.outcomes(at, o).find((x) => x.stall === stall)!;
      const now = this.immediate(
        at.tick + 1,
        r.cells,
        o.movers.length - Number(stall >= 0),
        o.energy,
      );
      total += now;
      beats.push({
        key: keyOf(at),
        tick: at.tick + 1,
        target: o.cells,
        stall,
        cells: r.cells,
        cost: pair(now),
      });
      at = { tick: at.tick + 1, cells: r.cells, fault: r.fault };
    }
    return { total: pair(total)!, beats };
  }
  worstPath(s: Node) {
    return this.trace(s, (at, o) => {
      let best = -1,
        top = -1;
      for (const r of this.outcomes(at, o)) {
        const v =
          this.immediate(
            at.tick + 1,
            r.cells,
            o.movers.length - Number(r.stall >= 0),
            o.energy,
          ) + this.value({ tick: at.tick + 1, cells: r.cells, fault: r.fault });
        if (v > top) {
          top = v;
          best = r.stall;
        }
      }
      return best;
    });
  }
  measure() {
    return {
      states: this.states,
      elapsedMs: Math.round(this.elapsedMs * 10) / 10,
      peakRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
    };
  }
  /** Policy and state values, or a finite refutation graph. */
  certificate() {
    const root = this.root();
    const value = this.solve(root);
    const head = {
      format: "parallax-certificate-1",
      scoreId: this.scoreId,
      modelId: this.modelId,
      modelVersion: this.model.version,
      root: keyOf(root),
    };
    if (value === Infinity) {
      const refutations: Record<string, unknown> = {};
      if (this.openingBreach()) {
        refutations[head.root] = { terminal: "breach" };
        return { ...head, kind: "impossible" as const, refutations };
      }
      const queue = [root];
      const seen = new Set([head.root]);
      while (queue.length) {
        const s = queue.pop()!;
        if (this.late(s.tick, s.cells)) {
          refutations[keyOf(s)] = { terminal: "late" };
          continue;
        }
        const t = s.tick + 1;
        refutations[keyOf(s)] = {
          moves: this.targets(s.cells).map((o) => {
            const all = this.outcomes(s, o);
            for (const r of all) {
              const v = this.violation(t, s.cells, r.cells);
              if (v) return { target: o.cells, outcome: r.stall, violation: v };
            }
            const losing = all
              .map((r) => ({
                stall: r.stall,
                node: { tick: t, cells: r.cells, fault: r.fault },
              }))
              .filter((r) => this.value(r.node) === Infinity);
            const r = losing.find((r) => seen.has(keyOf(r.node))) ?? losing[0];
            const k = keyOf(r.node);
            if (!seen.has(k)) {
              seen.add(k);
              queue.push(r.node);
            }
            return { target: o.cells, outcome: r.stall, next: k };
          }),
        };
      }
      return { ...head, kind: "impossible" as const, refutations };
    }
    const policy: Record<string, unknown> = {};
    const walk = (s: Node) => {
      const k = keyOf(s);
      if (k in policy) return;
      if (s.tick === this.H) {
        policy[k] = { closing: true, value: [0, 0] };
        return;
      }
      const o = this.choose(s)!;
      const outcomes: Record<string, string> = {};
      policy[k] = { target: o.cells, value: pair(this.value(s)), outcomes };
      for (const r of this.outcomes(s, o)) {
        const next = { tick: s.tick + 1, cells: r.cells, fault: r.fault };
        outcomes[r.stall] = keyOf(next);
        walk(next);
      }
    };
    walk(root);
    // Every state value the search relied on; this is the optimality evidence.
    const table: Record<string, [number, number] | null> = {};
    const stride = this.pow[this.n];
    this.memo.forEach((v, slot) => {
      if (v === -1) return;
      const layer = Math.floor(slot / stride);
      let code = slot % stride;
      const cells = this.score.home.map(() => {
        const c = code % 18;
        code = Math.floor(code / 18);
        return c;
      });
      table[keyOf({ tick: layer >> 1, cells, fault: !!(layer & 1) })] = pair(v);
    });
    const worst = this.worstPath(root)!;
    return {
      ...head,
      kind: "success" as const,
      value: pair(value),
      policy,
      worstPath: worst.beats.map((b) => ({ key: b.key, outcome: b.stall })),
      table,
    };
  }
}

/** Comparison director: nearest placement at the next cue, full execution only. */
export function greedyTarget(
  score: Score,
  model: Model,
  planner: Planner,
  s: Position,
) {
  const cue = score.cues.find((c) => c.tick > s.tick);
  const goals = cue ? placements(score, cue.masks).assignments : [score.home];
  let best: { target: number[]; distance: number } | null = null;
  if (s.tick < score.haze.length)
    for (const o of planner.targets(s.cells)) {
      if (!examine(score, model, s, o.cells).ok) continue;
      for (const g of goals) {
        const d = g.reduce((n, c, i) => n + distance(c, o.cells[i]), 0);
        if (!best || d < best.distance) best = { target: o.cells, distance: d };
      }
    }
  return best;
}
const opening = (score: Score): Position => ({
  cells: score.home,
  tick: 0,
  energy: 0,
  loss: 0,
  fault: false,
  previous: null,
});
type Trace = {
  stall: { beat: number; label: string } | null;
  beats: { tick: number; target: number[]; outcome: number; cells: number[] }[];
  total: [number, number];
  completed: boolean;
  stoppedAt?: number;
  reason?: string;
};
/** Every outcome trace (none, or one stall anywhere) for a target rule. */
export function allTraces(
  score: Score,
  model: Model,
  rule: (s: Position) => number[] | null,
): Trace[] {
  const out: Trace[] = [];
  const visit = (s: Position, stall: Trace["stall"], beats: Trace["beats"]) => {
    const end = (x: Partial<Trace>) =>
      out.push({
        stall,
        beats,
        total: [s.energy, s.loss],
        completed: false,
        ...x,
      });
    if (s.tick === score.haze.length) return end({ completed: true });
    const target = rule(s);
    if (!target)
      return end({ stoppedAt: s.tick + 1, reason: "No legal target remains" });
    for (const o of [-1, ...(s.fault ? [] : moversOf(s.cells, target))]) {
      const r = examine(score, model, s, target, o);
      const mark = o < 0 ? stall : { beat: s.tick + 1, label: label(o) };
      if (!r.ok || !r.frame)
        out.push({
          stall: mark,
          beats,
          total: [s.energy, s.loss],
          completed: false,
          stoppedAt: s.tick + 1,
          reason: r.reason,
        });
      else
        visit(r.frame, mark, [
          ...beats,
          { tick: s.tick + 1, target, outcome: o, cells: r.frame.cells },
        ]);
    }
  };
  visit(opening(score), null, []);
  return out;
}
export function compare(planner: Planner) {
  const { score, model } = planner;
  const root = planner.recommend(planner.root());
  const greedy = allTraces(
    score,
    model,
    (s) => greedyTarget(score, model, planner, s)?.target ?? null,
  );
  const fixedTargets = root.uninterrupted?.beats.map((b) => b.target) ?? null;
  const fixed = fixedTargets
    ? allTraces(score, model, (s) => fixedTargets[s.tick])
    : [];
  const adaptive = root.feasible
    ? allTraces(score, model, (s) => planner.choose(s)?.cells ?? null)
    : [];
  let differ: unknown = null;
  for (const t of adaptive)
    for (const b of t.beats) {
      const d = differ as { beat: number } | null;
      if (!same(b.target, fixedTargets![b.tick - 1]) && (!d || b.tick < d.beat))
        differ = {
          beat: b.tick,
          after: t.stall,
          fixed: fixedTargets![b.tick - 1],
          adaptive: b.target,
        };
    }
  const brief = (ts: Trace[]) => ({
    traces: ts.length,
    completed: ts.filter((t) => t.completed).length,
    failures: ts
      .filter((t) => !t.completed)
      .map((t) => ({ stall: t.stall, beat: t.stoppedAt, reason: t.reason })),
    uninterrupted: ts.find((t) => !t.stall) ?? null,
  });
  return {
    policy: { guaranteed: root.guaranteed, ...brief(adaptive) },
    greedy: brief(greedy),
    fixed: { targets: fixedTargets, ...brief(fixed) },
    earliestDifference: differ,
    note: differ
      ? "The adaptive policy changes its next target at the stated beat after the stated stall."
      : "No stall changes the next target, so the fixed sequence and the policy coincide on every trace.",
  };
}
