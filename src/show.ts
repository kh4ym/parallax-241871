import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsString,
  Length,
  Matches,
  Min,
  IsOptional,
  IsInt,
  IsIn,
  IsArray,
} from "class-validator";
import { Position, score, analyse, inspect } from "./stage";
export class Login {
  @IsIn(["director", "operator", "critic"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "queue", "record", "submit", "publish"]) action!: string;
  @IsOptional() @IsArray() @IsInt({ each: true }) target?: number[];
  @IsOptional() @IsInt() @Min(-1) stall?: number;
}
export type State = Position & {
  phase: string;
  version: number;
  pending: number[];
};
export function opening(): State {
  return {
    phase: "Dark",
    version: 0,
    pending: [],
    tick: 0,
    cells: score.home,
    energy: 0,
    loss: 0,
    fault: false,
  };
}
export function decide(before: State, c: Command, actor: string) {
  const role =
    c.action === "record"
      ? "operator"
      : c.action === "publish"
        ? "critic"
        : "director";
  if (role !== actor) throw new ForbiddenException();
  if (c.version !== before.version)
    throw new ConflictException("Version conflict");
  const s = structuredClone(before);
  if (s.phase === "Dark" && c.action === "open") s.phase = "Live";
  else if (s.phase === "Live" && c.action === "queue") {
    if (!c.target || !inspect(s, c.target))
      throw new BadRequestException("Invalid target");
    s.pending = c.target;
    s.phase = "Pending";
  } else if (s.phase === "Pending" && c.action === "record") {
    const next = inspect(s, s.pending, c.stall);
    if (!next) throw new BadRequestException("Invalid frame");
    Object.assign(s, next);
    s.pending = [];
    s.phase = "Live";
  } else if (
    s.phase === "Live" &&
    c.action === "submit" &&
    s.tick === score.haze.length
  )
    s.phase = "Review";
  else if (s.phase === "Review" && c.action === "publish")
    s.phase = "Published";
  else throw new ConflictException("Action unavailable");
  s.version++;
  return s;
}
export function view(s: State) {
  return { ...s, ...analyse(s) };
}
