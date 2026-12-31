import { checkRecipient } from "./lib/escrow";
import type { Side } from "./lib/model";
import { parseRequest, type DepositRequest } from "./lib/request";

type Route =
  | { name: "board" }
  | { name: "pool" }
  | { name: "record" }
  | { name: "fool" }
  | { name: "ask" }
  | { name: "pay"; market?: number; request?: DepositRequest }
  | { name: "deal"; id: number; request?: DepositRequest }
  | { name: "deposits"; address?: string }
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

/** Reads the hash: "#/", "#/pool", "#/record", "#/fool", "#/market/3?side=late", "#/pay?market=3", "#/ask", "#/pay/0", "#/deposits?to=C...", "#/replay?at=18:05&speed=60", "#/replay/market/4". */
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
  if (path === "/ask") return { name: "ask" };
  const deal = /^\/pay\/(\d+)$/.exec(path);
  if (deal) {
    const request = parseRequest(q);
    return { name: "deal", id: Number(deal[1]), ...(request ? { request } : {}) };
  }
  if (path === "/deposits") {
    const to = checkRecipient(q.get("to") ?? "");
    return { name: "deposits", ...(to.ok ? { address: to.value } : {}) };
  }
  if (path === "/pay") {
    const m = q.get("market");
    const request = parseRequest(q);
    return { name: "pay", ...(m !== null && /^\d+$/.test(m) ? { market: Number(m) } : {}), ...(request ? { request } : {}) };
  }
  return { name: "board" };
}
