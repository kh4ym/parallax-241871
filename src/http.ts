import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { Histogram } from "prom-client";

export const node = process.env.INSTANCE || hostname();
export type Call = Request & {
  actor: string;
  jti: string;
  exp: number;
  request: string;
  outcome?: object;
};
const latency = new Histogram({
  name: "parallax_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status", "kind"],
  buckets: [0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
const kindOf = (p: string) =>
  p === "/health" || p === "/metrics"
    ? "probe"
    : p.startsWith("/api") || p === "/login" || p === "/logout"
      ? "api"
      : "page";
/** One identifier joins the response header, the log line and the journal row. */
export function trace(req: Request, res: Response, next: NextFunction) {
  const call = req as Call;
  call.request = randomUUID();
  const stop = latency.startTimer();
  res.setHeader("X-Request-Id", call.request);
  res.setHeader("X-Node", node);
  res.on("finish", () => {
    const kind = kindOf(req.path);
    const seconds = stop({
      method: req.method,
      status: String(res.statusCode),
      kind,
    });
    if (kind !== "probe" || res.statusCode >= 400)
      console.log(
        JSON.stringify({
          at: new Date().toISOString(),
          request: call.request,
          node,
          actor: call.actor ?? null,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          ms: Math.round(seconds * 1e4) / 10,
          ...call.outcome,
        }),
      );
  });
  next();
}
const NAMES: Record<number, string> = {
  400: "malformed",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "too_large",
  503: "unavailable",
};
@Catch()
export class Errors implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const http = host.switchToHttp(),
      res = http.getResponse<Response>(),
      call = http.getRequest<Call>();
    let status = 500,
      code = "internal",
      message: unknown = "Unexpected error",
      details: unknown;
    const sql = String(e?.driverError?.code ?? e?.code ?? "");
    if (e instanceof HttpException) {
      status = e.getStatus();
      const body = e.getResponse() as any;
      message = body?.message ?? body;
      details = body?.details;
      if (Array.isArray(message))
        [message, details] = ["The request is malformed", message];
      code = NAMES[status] ?? "error";
    } else if (sql === "55P03")
      [status, code, message] = [
        503,
        "busy",
        "Another decision holds this show; try again",
      ];
    else if (
      /^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|08|57P)/.test(sql) ||
      /connect|terminated|timeout|not established/i.test(e?.message ?? "")
    )
      [status, code, message] = [
        503,
        "database_unavailable",
        "The system of record is unavailable; no decision was made",
      ];
    else if (sql === "23505")
      [status, code, message] = [
        409,
        "conflict",
        "Another decision was accepted first",
      ];
    else if (typeof e?.status === "number" && e.status < 500)
      [status, code, message] = [
        e.status,
        NAMES[e.status] ?? "malformed",
        e.message,
      ];
    if (status >= 500)
      console.error(
        JSON.stringify({
          request: call.request,
          node,
          code,
          error: e?.message,
        }),
      );
    call.outcome = { ...call.outcome, refused: code };
    res.status(status).json({
      statusCode: status,
      code,
      message,
      details,
      requestId: call.request,
    });
  }
}
