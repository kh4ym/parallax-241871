import { createClient } from "redis";
import { Counter } from "prom-client";

const reads = new Counter({
  name: "parallax_cache_reads_total",
  help: "View lookups",
  labelNames: ["result"],
});
const client = process.env.REDIS_URL
  ? createClient({
      url: process.env.REDIS_URL,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 1000,
        reconnectStrategy: (n) => Math.min(200 * n, 2000),
      },
    })
  : null;
let warned = 0;
client?.on("error", () => {
  if (Date.now() - warned > 10_000)
    console.warn(JSON.stringify({ event: "cache_offline" }));
  warned = Date.now();
});
const soon = <T>(p: Promise<T>) =>
  Promise.race([
    p,
    new Promise<null>((r) => setTimeout(() => r(null), 150).unref()),
  ]).catch(() => null);
export const connectCache = () => void client?.connect().catch(() => null);
export const cacheReady = () => !!client?.isReady;

/**
 * Key parallax:3:{show}:{score}:{model}:{version}. The version is read from
 * PostgreSQL first, so an entry describes a fact that can no longer change.
 * Nothing has to be invalidated; the 300 s expiry only bounds memory.
 */
export async function cached<T>(
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  const hit = client?.isReady
    ? await soon(client.get("parallax:3:" + key))
    : null;
  if (hit) {
    reads.inc({ result: "hit" });
    return JSON.parse(hit as string);
  }
  reads.inc({
    result: client ? (client.isReady ? "miss" : "offline") : "disabled",
  });
  const value = await load();
  if (client?.isReady)
    void soon(
      client.set("parallax:3:" + key, JSON.stringify(value), { EX: 300 }),
    );
  return value;
}
