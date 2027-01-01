import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes, randomUUID } from "node:crypto";
import { LessThan } from "typeorm";
import { db, networked } from "./database";
import { Revoked } from "./entities";
import type { Call } from "./http";
import { SHOW_NAME } from "./show";

const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (networked && (process.env.JWT_SECRET ?? "").length < 32)
  throw new Error("Set a shared signing key");
const roles = ["director", "operator", "critic"];
const credentials = new Map(
  roles.map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (networked && !pass) throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const claims = { issuer: "parallax", audience: "console" };
const ttl = Number(process.env.SESSION_SECONDS || 2700);

@Injectable()
export class Sessions {
  async open(name: string, password: string) {
    if (!(await compare(password, credentials.get(name)!)))
      throw new UnauthorizedException("Name or password is wrong");
    const token = jwt.sign({}, secret, {
      ...claims,
      subject: name,
      jwtid: randomUUID(),
      expiresIn: ttl,
    });
    return {
      role: name,
      token,
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }
  async check(header: string | undefined) {
    let p: jwt.JwtPayload;
    try {
      p = jwt.verify((header || "").replace(/^Bearer /, ""), secret, {
        ...claims,
        algorithms: ["HS256"],
      }) as jwt.JwtPayload;
    } catch (e) {
      throw new UnauthorizedException(
        (e as Error).name === "TokenExpiredError"
          ? "The session has expired"
          : "Sign in first",
      );
    }
    // Shared table, so a sign-out on one replica is honoured by the other.
    if (await db.manager.existsBy(Revoked, { jti: p.jti! }))
      throw new UnauthorizedException("The session was signed out");
    return p;
  }
  async close(jti: string, expires: number) {
    await db.manager.delete(Revoked, {
      expires: LessThan(Math.floor(Date.now() / 1000)),
    });
    await db.manager.upsert(Revoked, { jti, expires }, ["jti"]);
    return { signedOut: true };
  }
}
@Injectable()
export class Guard implements CanActivate {
  constructor(private readonly sessions: Sessions) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Call>();
    const p = await this.sessions.check(req.headers.authorization);
    req.actor = p.sub!;
    req.jti = p.jti!;
    req.exp = p.exp!;
    const id = req.params.id as string | undefined;
    if (id && !SHOW_NAME.test(id))
      throw new BadRequestException("Invalid show name");
    return true;
  }
}
