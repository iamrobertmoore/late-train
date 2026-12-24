import type { Side } from "./lib/model";

type Route =
  | { name: "board" }
  | { name: "pool" }
  | { name: "record" }
  | { name: "fool" }
  | { name: "pay"; market?: number }
  | { name: "deal"; id: number }
  | { name: "market"; id: number; side?: Side }
  | { name: "replay"; at?: string; speed?: number }
  | { name: "replay-market"; id: number; at?: string; speed?: number };

/** "?at=18:05&speed=60": where a replay starts and how fast, for a link or a recording. */
function replayQuery(q: URLSearchParams): { at?: string; speed?: number } {
  const out: { at?: string; speed?: number } = {};
  const at = q.get("at");
  const speed = Number(q.get("speed"));
  if (at) out.at = at;
  if (speed === 1 || speed === 20 || speed === 60) out.speed = speed;
  return out;
}

/** Reads the hash: "#/", "#/pool", "#/record", "#/fool", "#/market/3?side=late", "#/pay?market=3", "#/pay/0", "#/replay?at=18:05&speed=60", "#/replay/market/4". */
export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const q = new URLSearchParams(query);
  const m = /^\/market\/(\d+)$/.exec(path);
  if (m) {
    const side = q.get("side");
    return { name: "market", id: Number(m[1]), side: side === "late" || side === "ontime" ? side : undefined };
  }
  const rm = /^\/replay\/market\/(\d+)$/.exec(path);
  if (rm) return { name: "replay-market", id: Number(rm[1]), ...replayQuery(q) };
  if (path === "/replay") return { name: "replay", ...replayQuery(q) };
  if (path === "/pool") return { name: "pool" };
  if (path === "/record") return { name: "record" };
  if (path === "/fool") return { name: "fool" };
  const deal = /^\/pay\/(\d+)$/.exec(path);
  if (deal) return { name: "deal", id: Number(deal[1]) };
  if (path === "/pay") {
    const m = q.get("market");
    return m !== null && /^\d+$/.test(m) ? { name: "pay", market: Number(m) } : { name: "pay" };
  }
  return { name: "board" };
}
