import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";
import { Edit, Model, Position, Score, examine } from "./stage";

export const SHOW_NAME = /^[a-z0-9-]{1,40}$/;
export class Login {
  @IsIn(["director", "operator", "critic"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export class Command {
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "queue", "record", "submit", "publish"]) action!: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(17, { each: true })
  target?: number[];
  @IsOptional() @IsInt() @Min(-1) @Max(3) stall?: number;
}
export class Check {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @IsInt({ each: true })
  target!: number[];
  @IsOptional() @IsInt() @Min(-1) @Max(3) stall?: number;
  /** Optional hypothetical branch; the live show is never touched. */
  @IsOptional() @IsObject() from?: unknown;
}
export class Branch {
  @IsInt() @Min(0) @Max(8) tick!: number;
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(17, { each: true })
  cells!: number[];
  @IsIn([true, false]) fault!: boolean;
}
export class ScoreBody {
  @IsObject() score!: Score;
}
export class Accept {
  @IsObject() base!: Score;
  @IsArray() edits!: Edit[];
  @IsString() @Matches(SHOW_NAME) show!: string;
  @IsOptional() @IsString() @Matches(SHOW_NAME) parentShow?: string;
}
export class NewShow {
  @IsString() @Matches(SHOW_NAME) id!: string;
  @IsObject() score!: Score;
  @IsOptional() @IsString() @Matches(SHOW_NAME) parent?: string;
}
export class Light {
  @IsNumber() @Min(0) @Max(100) contrast!: number;
  @IsNumber() @Min(0) @Max(100) focus!: number;
  @IsNumber() @Min(0) @Max(25) haze!: number;
}

export type State = Position & {
  phase: string;
  version: number;
  pending: number[];
};
export const opening = (score: Score): State => ({
  phase: "Dark",
  version: 0,
  pending: [],
  tick: 0,
  cells: score.home,
  energy: 0,
  loss: 0,
  fault: false,
  previous: null,
});
const PAYLOAD: Record<string, string | null> = {
  open: null,
  queue: "target",
  record: "stall",
  submit: null,
  publish: null,
};
/** The payload must belong to the selected action, and be present. */
export function validateCommand(c: Command) {
  const need = PAYLOAD[c.action];
  for (const f of ["target", "stall"] as const) {
    if (f === need && (c[f] === undefined || c[f] === null))
      throw new BadRequestException(`${c.action} requires ${f}`);
    if (f !== need && c[f] !== undefined)
      throw new BadRequestException(`${f} does not belong to ${c.action}`);
  }
}
/** Canonical meaning of a command, used to compare a repeated key. */
export const meaning = (c: Command) =>
  JSON.stringify([
    c.key,
    c.version,
    c.action,
    c.target ?? null,
    c.stall ?? null,
  ]);
export function authorise(action: string, actor: string) {
  const role =
    action === "record"
      ? "operator"
      : action === "publish"
        ? "critic"
        : "director";
  if (role !== actor)
    throw new ForbiddenException(`Only the ${role} may ${action}`);
}
export type Rules = {
  score: Score;
  model: Model;
  certified: () => Promise<boolean>;
  admissible: (s: State, target: number[]) => Promise<boolean>;
  audit: () => Promise<{ ok: boolean; reason?: string }>;
};
/** One accepted decision. Throws without changing anything when refused. */
export async function decide(
  rules: Rules,
  before: State,
  c: Command,
): Promise<State> {
  if (c.version !== before.version)
    throw new ConflictException(
      `The show is at version ${before.version}, not ${c.version}`,
    );
  const s = structuredClone(before);
  const H = rules.score.haze.length;
  const is = (phase: string, action: string) =>
    s.phase === phase && c.action === action;
  if (is("Dark", "open")) {
    if (!(await rules.certified()))
      throw new ConflictException("This score has no guaranteed performance");
    s.phase = "Live";
  } else if (is("Live", "queue") && s.tick < H) {
    const target = c.target!;
    if (target.length !== s.cells.length)
      throw new BadRequestException("Give one cell for every cube");
    const r = examine(rules.score, rules.model, s, target);
    if (!r.ok) throw new ConflictException(r.reason);
    if (!(await rules.admissible(s, target)))
      throw new ConflictException(
        "A permitted stall would leave no route to the closing pose",
      );
    s.pending = target;
    s.phase = "Pending";
  } else if (is("Pending", "record")) {
    const r = examine(rules.score, rules.model, s, s.pending, c.stall);
    if (!r.ok || !r.frame) throw new ConflictException(r.reason);
    Object.assign(s, r.frame);
    s.pending = [];
    s.phase = "Live";
  } else if (is("Live", "submit") && s.tick === H) s.phase = "Review";
  else if (is("Review", "publish")) {
    const a = await rules.audit();
    if (!a.ok)
      throw new ConflictException(
        "The journal failed verification: " + a.reason,
      );
    s.phase = "Published";
  } else
    throw new ConflictException(
      `${c.action} is not available while ${s.phase} at beat ${s.tick}`,
    );
  s.version++;
  return s;
}
