import type { Side } from "./lib/model";

type Route = { name: "board" } | { name: "pool" } | { name: "market"; id: number; side?: Side };

/** Reads the hash: "#/", "#/pool", "#/market/3?side=late". */
export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const m = /^\/market\/(\d+)$/.exec(path);
  if (m) {
    const side = new URLSearchParams(query).get("side");
    return { name: "market", id: Number(m[1]), side: side === "late" || side === "ontime" ? side : undefined };
  }
  if (path === "/pool") return { name: "pool" };
  return { name: "board" };
}
