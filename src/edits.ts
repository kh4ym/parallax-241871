import { Score, Edit, distance, identity, pixelsOf } from "./stage";
import { Planner } from "./planner";

type Win = { free: Map<string, number[]>; used: Map<string, number[]> };
const count = (v: number) => {
  let n = 0;
  for (; v; v &= v - 1) n++;
  return n;
};
/**
 * Fewest pixel toggles that admit a guaranteed performance.
 *
 * Works backwards from the closing pose. Between cues it keeps the exact set of
 * winning poses, with the stall allowance free or used. At a cue every branch must
 * show one common image, so we branch on each image held by a winning pose and pay
 * its Hamming distance to the request. Increasing budgets make the first hit
 * minimal; collecting all hits of that size gives the lexicographic tie-break.
 */
export function smallestConcession(score: Score, maxEdits = 84) {
  const started = performance.now();
  const H = score.haze.length;
  // Only its instruction geometry and frame checks are used, never its values.
  const tower = new Planner(
    { ...score, cues: [] },
    { version: "none", kind: "constant", p: 1 },
  );
  const image = (cells: number[]) => {
    let v = 0;
    for (const c of cells) {
      const p = pixelsOf(c);
      v |= (1 << p[0]) | (1 << (6 + p[1])) | (1 << (12 + p[2]));
    }
    return v;
  };
  const wanted = score.cues.map((c) =>
    c.masks.reduce(
      (v, m, k) => m.reduce((a, p) => a | (1 << (p + 6 * k)), v),
      0,
    ),
  );
  const reachable = (cells: number[], t: number) => {
    let sum = 0;
    for (let i = 0; i < cells.length; i++) {
      const d = distance(cells[i], score.home[i]);
      if (d > t) return false;
      sum += d;
    }
    return sum <= 2 * t;
  };
  // Optimistic price of each cue over poses that distance alone allows.
  const floor = score.cues.map((c, i) => {
    let best = 99;
    const visit = (a: number[]) => {
      if (a.length === score.home.length) {
        if (reachable(a, Math.min(c.tick, H - c.tick)))
          best = Math.min(best, count(image(a) ^ wanted[i]));
        return;
      }
      for (let p = 0; p < 18; p++)
        if (!score.blocked.includes(p) && !a.includes(p)) visit([...a, p]);
    };
    visit([]);
    return best;
  });
  const before = floor.map((_, i) =>
    floor.slice(0, i).reduce((a, b) => a + b, 0),
  );
  const back = (w: Win, t: number): Win => {
    const out: Win = { free: new Map(), used: new Map() };
    for (const v of w.used.values())
      for (const u of tower.targets(v)) {
        const k = u.cells.join();
        if (
          !out.used.has(k) &&
          reachable(u.cells, t) &&
          !tower.violation(t + 1, u.cells, v)
        )
          out.used.set(k, u.cells);
      }
    for (const v of w.free.values())
      for (const u of tower.targets(v)) {
        const k = u.cells.join();
        if (out.free.has(k) || !reachable(u.cells, t)) continue;
        if (tower.violation(t + 1, u.cells, v)) continue;
        const safe = u.movers.every((m) => {
          const r = v.slice();
          r[m] = u.cells[m];
          return w.used.has(r.join()) && !tower.violation(t + 1, u.cells, r);
        });
        if (safe) out.free.set(k, u.cells);
      }
    return out;
  };
  const cache = new Map<string, Win>();
  const retreat = (w: Win, from: number, to: number, key: string) => {
    const known = cache.get(key);
    if (known) return known;
    let x = w;
    for (let t = from - 1; t >= to; t--) x = back(x, t);
    cache.set(key, x);
    return x;
  };
  let nodes = 0;
  let hits: number[][] = [];
  const dfs = (
    i: number,
    w: Win,
    left: number,
    chosen: number[],
    key: string,
  ) => {
    nodes++;
    if (!w.free.size) return;
    if (i < 0) {
      if (left === 0 && w.free.has(score.home.join())) hits.push(chosen);
      return;
    }
    const seen = new Set<number>();
    for (const c of w.free.values()) seen.add(image(c));
    for (const m of seen) {
      const price = count(m ^ wanted[i]);
      if (price + before[i] > left) continue;
      const only = (s: Map<string, number[]>) =>
        new Map([...s].filter(([, c]) => image(c) === m));
      const k = key + "/" + m;
      const down = retreat(
        { free: only(w.free), used: only(w.used) },
        score.cues[i].tick,
        i ? score.cues[i - 1].tick : 0,
        k,
      );
      dfs(i - 1, down, left - price, [m, ...chosen], k);
    }
  };
  const end: Win = {
    free: new Map([[score.home.join(), score.home]]),
    used: new Map([[score.home.join(), score.home]]),
  };
  const last = score.cues.length - 1;
  const start = last < 0 ? 0 : score.cues[last].tick;
  const info = () => ({
    scoreId: identity(score),
    nodes,
    elapsedMs: Math.round(performance.now() - started),
  });
  if (tower.openingBreach())
    return {
      possible: false as const,
      reason:
        "The opening wall already shows the seal; no cue edit can change it",
      ...info(),
    };
  const top = retreat(end, H, start, "");
  const base = floor.reduce((a, b) => a + b, 0);
  for (let k = base; k <= maxEdits; k++) {
    hits = [];
    dfs(last, top, k, [], "");
    if (!hits.length) continue;
    const lists = hits.map((chosen) =>
      chosen.flatMap((m, i) => {
        const edits: Edit[] = [];
        for (let b = 0; b < 21; b++)
          if (((m ^ wanted[i]) >> b) & 1) {
            const screen = b < 6 ? 0 : b < 12 ? 1 : 2;
            edits.push({
              beat: score.cues[i].tick,
              screen,
              pixel: b - 6 * screen,
            });
          }
        return edits;
      }),
    );
    const order = (a: Edit[], b: Edit[]) => {
      for (let i = 0; i < a.length; i++) {
        const d =
          a[i].beat - b[i].beat ||
          a[i].screen - b[i].screen ||
          a[i].pixel - b[i].pixel;
        if (d) return d;
      }
      return 0;
    };
    lists.sort(order);
    return {
      possible: true as const,
      edits: lists[0],
      size: k,
      ties: lists.length,
      ...info(),
    };
  }
  return {
    possible: false as const,
    reason: "No set of cue edits admits a guarantee",
    ...info(),
  };
}
