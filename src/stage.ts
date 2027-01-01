import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

/** Pure tower geometry. No framework, database or environment lookups here. */
export type Cue = { tick: number; masks: number[][] };
export type Score = {
  title: string;
  home: number[];
  blocked: number[];
  seal: number[];
  haze: number[];
  cues: Cue[];
};
export type Stump = { f: number; cut: number; lo: number; hi: number };
export type Model = {
  version: string;
  kind?: "logistic" | "constant" | "stumps";
  w?: number[];
  p?: number;
  base?: number;
  stumps?: Stump[];
  [extra: string]: unknown;
};
export type Position = {
  cells: number[];
  tick: number;
  energy: number;
  loss: number;
  fault: boolean;
  previous?: number[] | null;
};
export type Edit = { beat: number; screen: number; pixel: number };

export const loadData = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? "[" + v.map(canonical).join(",") + "]"
    : v && typeof v === "object"
      ? "{" +
        Object.keys(v)
          .sort()
          .map(
            (k) =>
              JSON.stringify(k) +
              ":" +
              canonical((v as Record<string, unknown>)[k]),
          )
          .join(",") +
        "}"
      : JSON.stringify(v);
export const identity = (v: unknown) =>
  createHash("sha256").update(canonical(v)).digest("hex").slice(0, 16);

export const coord = (i: number) => [
  i % 3,
  Math.floor(i / 3) % 3,
  Math.floor(i / 9),
];
const unique = (a: number[]) => Array.from(new Set(a)).sort((a, b) => a - b);
export const pixelsOf = (cell: number) => {
  const [x, y, z] = coord(cell);
  return [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z];
};
export function project(cells: number[]) {
  const pixels = cells.map(pixelsOf);
  return [0, 1, 2, 3].map((k) => unique(pixels.map((p) => p[k])));
}
export const distance = (a: number, b: number) => {
  const p = coord(a),
    q = coord(b);
  return p.reduce((n, v, i) => n + Math.abs(v - q[i]), 0);
};
/** Visible salt wall: union of the previous and the current marks. */
export function wall(previous: number[] | null | undefined, cells: number[]) {
  const now = project(cells)[3];
  const before = previous ? project(previous)[3] : [];
  return {
    fresh: now.filter((p) => !before.includes(p)),
    persisting: before.filter((p) => !now.includes(p)),
    both: now.filter((p) => before.includes(p)),
    visible: unique([...before, ...now]),
  };
}
export const breached = (score: Score, visible: number[]) =>
  score.seal.every((p) => visible.includes(p));

/** Returns every problem with a score. An empty list means well formed. */
export function validateScore(input: unknown): string[] {
  const out: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input))
    return ["score must be an object"];
  const s = input as Score;
  const allowed = ["title", "home", "blocked", "seal", "haze", "cues"];
  for (const k of Object.keys(s))
    if (!allowed.includes(k)) out.push(k + " is not a score field");
  if (typeof s.title !== "string" || !s.title.trim() || s.title.length > 120)
    out.push("title must be 1 to 120 characters");
  const list = (
    v: unknown,
    name: string,
    lo: number,
    hi: number,
    max: number,
    distinct = true,
  ) => {
    if (!Array.isArray(v)) {
      out.push(name + " must be an array");
      return false;
    }
    if (v.length < lo || v.length > hi)
      out.push(`${name} must have ${lo} to ${hi} entries`);
    if (!v.every((n) => Number.isInteger(n) && n >= 0 && n <= max)) {
      out.push(`${name} entries must be integers from 0 to ${max}`);
      return false;
    }
    if (distinct && new Set(v).size !== v.length)
      out.push(name + " contains a duplicate");
    return true;
  };
  const home = list(s.home, "home", 2, 4, 17);
  const blocked = list(s.blocked, "blocked", 0, 4, 17);
  if (home && blocked && s.home.some((c) => s.blocked.includes(c)))
    out.push("home occupies a blocked cell");
  list(s.seal, "seal", 1, 10, 9);
  list(s.haze, "haze", 4, 8, 25, false);
  if (!Array.isArray(s.cues)) return [...out, "cues must be an array"];
  let last = 0;
  s.cues.forEach((c, i) => {
    const at = `cues[${i}]`;
    if (!c || typeof c !== "object") return out.push(at + " must be an object");
    for (const k of Object.keys(c))
      if (k !== "tick" && k !== "masks")
        out.push(`${at}.${k} is not a cue field`);
    if (
      !Number.isInteger(c.tick) ||
      c.tick < 1 ||
      c.tick > (s.haze?.length ?? 8)
    )
      out.push(at + ".tick must be a beat of the show");
    else if (c.tick <= last) out.push(at + ".tick must increase");
    last = Math.max(last, c.tick || 0);
    if (!Array.isArray(c.masks) || c.masks.length !== 3)
      return out.push(at + ".masks must list East, West and Roof");
    c.masks.forEach((m, k) =>
      list(m, `${at}.masks[${k}]`, 0, [6, 6, 9][k], [5, 5, 8][k]),
    );
  });
  return out;
}

export function featuresOf(s: {
  contrast: number;
  focus: number;
  haze: number;
}) {
  return [1, s.contrast / 100, s.focus / 100, s.haze / 25];
}
export function probability(
  model: Model,
  s: { contrast: number; focus: number; haze: number },
) {
  if (model.kind === "constant") return model.p!;
  const x = featuresOf(s);
  const z =
    model.kind === "stumps"
      ? model.stumps!.reduce(
          (a, t) => a + (x[t.f] <= t.cut ? t.lo : t.hi),
          model.base!,
        )
      : x.reduce((a, v, i) => a + v * model.w![i], 0);
  return 1 / (1 + Math.exp(-z));
}
/** Integer loss, halves rounded upward. */
export const beatLoss = (
  model: Model,
  marks: number,
  moved: number,
  haze: number,
) =>
  Math.floor(
    1000 *
      (1 -
        probability(model, {
          contrast: 20 * marks,
          focus: 100 - 20 * moved,
          haze,
        })) +
      0.5,
  );

export const same = (a: number[], b: number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
export const moversOf = (from: number[], to: number[]) =>
  to.map((v, i) => (v !== from[i] ? i : -1)).filter((i) => i >= 0);
export const label = (i: number) => String.fromCharCode(65 + i);

/** Target geometry plus simultaneous motion under full execution. */
export function geometryProblem(
  score: Score,
  from: number[],
  target: number[],
) {
  if (!Array.isArray(target) || target.length !== from.length)
    return { code: "shape", reason: "Give one cell for every cube" };
  const outside = target.findIndex(
    (c) => !Number.isInteger(c) || c < 0 || c > 17,
  );
  if (outside >= 0)
    return {
      code: "outside",
      reason: `Cube ${label(outside)} would leave the lattice`,
    };
  const onBlocked = target.findIndex((c) => score.blocked.includes(c));
  if (onBlocked >= 0)
    return { code: "blocked", reason: `Cell ${target[onBlocked]} is blocked` };
  const moving = moversOf(from, target);
  if (moving.length > 2)
    return { code: "movers", reason: "At most two cubes may move in one beat" };
  const far = moving.find((i) => distance(from[i], target[i]) !== 1);
  if (far !== undefined)
    return {
      code: "step",
      reason: `Cube ${label(far)} must change one coordinate by one unit`,
    };
  if (new Set(target).size !== target.length)
    return { code: "duplicate", reason: "Two cubes share a destination" };
  // Unit steps at uniform speed on a lattice meet mid-flight only when a pair
  // exchanges cells, so the exchange test is the complete swept-motion test.
  for (const i of moving)
    for (const j of moving)
      if (i < j && target[i] === from[j] && target[j] === from[i])
        return {
          code: "exchange",
          reason: `${label(i)} and ${label(j)} would meet`,
        };
  return null;
}

/** Full account of one target and one outcome. Never mutates its input. */
export function examine(
  score: Score,
  model: Model,
  s: Position,
  target: number[],
  stall = -1,
) {
  const refuse = (code: string, reason: string) => ({
    ok: false as const,
    code,
    reason,
    proposed: target,
    realised: null,
    moving: [] as string[],
    frame: null,
  });
  if (s.tick >= score.haze.length)
    return refuse("closed", "The last beat has been played");
  const problem = geometryProblem(score, s.cells, target);
  if (problem) return refuse(problem.code, problem.reason);
  const moving = moversOf(s.cells, target);
  if (stall !== -1) {
    if (s.fault)
      return refuse(
        "stall-used",
        "The single permitted stall was already used",
      );
    if (!moving.includes(stall))
      return refuse("stall-idle", "Only a cube instructed to move can stall");
  }
  const cells = target.map((v, i) => (i === stall ? s.cells[i] : v));
  const tick = s.tick + 1;
  const masks = project(cells);
  const salt = wall(s.cells, cells);
  const cue = score.cues.find((c) => c.tick === tick);
  const cueDiff = cue
    ? cue.masks.map((m, i) => ({
        missing: m.filter((p) => !masks[i].includes(p)),
        extra: masks[i].filter((p) => !m.includes(p)),
      }))
    : null;
  const energy = moving.reduce(
    (n, i) => n + (Math.abs(target[i] - s.cells[i]) === 9 ? 2 : 1),
    0,
  );
  const loss = beatLoss(
    model,
    masks[3].length,
    moving.length - Number(stall >= 0),
    score.haze[s.tick],
  );
  let code = "",
    reason = "";
  if (new Set(cells).size !== cells.length) {
    code = "collision";
    reason = `The stall of ${label(stall)} causes a collision`;
  } else if (breached(score, salt.visible)) {
    code = "breach";
    reason = `The salt wall reveals the seal at beat ${tick}`;
  } else if (cueDiff?.some((d) => d.missing.length || d.extra.length)) {
    code = "cue";
    reason = `The cue at beat ${tick} is not matched`;
  } else if (tick === score.haze.length && !same(cells, score.home)) {
    code = "home";
    reason = "The closing pose is not the labelled opening pose";
  }
  return {
    ok: !code,
    code,
    reason,
    proposed: target,
    realised: cells,
    moving: moving.map(label),
    masks,
    wall: salt,
    cueDiff,
    immediate: [energy, loss],
    frame: {
      tick,
      cells,
      energy: s.energy + energy,
      loss: s.loss + loss,
      fault: s.fault || stall >= 0,
      previous: s.cells,
    },
  };
}

/** Static catalogue: cue masks, cell limits and blocked cells alone. */
export function placements(score: Score, masks: number[][]) {
  const sets: number[][] = [];
  const n = score.home.length;
  const fits = Array.from({ length: 18 }, (_, c) => c).filter((c) => {
    const p = pixelsOf(c);
    return (
      !score.blocked.includes(c) && masks.every((m, k) => m.includes(p[k]))
    );
  });
  const visit = (start: number, a: number[]) => {
    if (a.length === n) {
      const got = project(a);
      if (masks.every((m, k) => same(unique(m), got[k]))) sets.push(a);
      return;
    }
    for (let i = start; i < fits.length; i++) visit(i + 1, [...a, fits[i]]);
  };
  visit(0, []);
  const permute = (a: number[]): number[][] =>
    a.length < 2
      ? [a]
      : a.flatMap((v, i) =>
          permute([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [v, ...r]),
        );
  return { sets, assignments: sets.flatMap(permute) };
}

export function analyse(score: Score, s: Position) {
  const masks = project(s.cells);
  const cue = score.cues.find((c) => c.tick === s.tick);
  const diff =
    cue?.masks.map((m, i) => ({
      missing: m.filter((p) => !masks[i].includes(p)),
      extra: masks[i].filter((p) => !m.includes(p)),
    })) ?? [];
  const salt = wall(s.previous, s.cells);
  return {
    masks,
    wall: salt,
    breach: breached(score, salt.visible),
    cue: cue ?? null,
    diff,
    distance: diff.map((d) => d.missing.length + d.extra.length),
    match: diff.every((d) => !d.missing.length && !d.extra.length),
    next: score.cues.find((c) => c.tick > s.tick) ?? null,
  };
}
export const applyEdits = (score: Score, edits: Edit[]): Score => ({
  ...score,
  cues: score.cues.map((c) => ({
    tick: c.tick,
    masks: c.masks.map((m, k) => {
      const set = new Set(m);
      for (const e of edits)
        if (e.beat === c.tick && e.screen === k)
          if (!set.delete(e.pixel)) set.add(e.pixel);
      return unique([...set]);
    }),
  })),
});
