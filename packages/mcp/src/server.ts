import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Chain } from "./chain.js";
import type { Config } from "./config.js";
import { toJson } from "./format.js";
import * as t from "./tools.js";

export const TOOL_NAMES = ["list_markets", "market", "pool", "oracle_outcome", "quote", "back"] as const;

export function buildServer(chain: Chain, cfg: Config, secret: string | undefined): McpServer {
  const server = new McpServer({ name: "late-train", version: "0.1.0" });

  const wrap =
    <A>(fn: (args: A) => Promise<unknown>) =>
    async (args: A) => {
      try {
        return { content: [{ type: "text" as const, text: toJson(await fn(args)) }] };
      } catch (e) {
        const msg = t.scrub(String((e as Error)?.message ?? e), secret);
        return { isError: true, content: [{ type: "text" as const, text: msg }] };
      }
    };

  const read = { readOnlyHint: true, openWorldHint: true } as const;

  server.registerTool(
    "list_markets",
    {
      title: "List markets",
      description:
        "Markets on UK train arrivals, newest first: label, route, status, closing time, prices for 'late' (5+ min after schedule) and 'on time', amount staked, and the outcome once settled. Read only.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().describe("How many markets to return, newest first (default 20)"),
        open_only: z.boolean().optional().describe("Only markets that are still open for backing"),
      },
      annotations: read,
    },
    wrap((a: { limit?: number; open_only?: boolean }) => t.listMarkets(chain, a)),
  );

  server.registerTool(
    "market",
    {
      title: "One market",
      description:
        "One market with its oracle event: each reporter's read, whether the fresh reads agree, refusals recorded on chain (stale, future, early or disagreeing reads), and the final outcome. Read only.",
      inputSchema: { id: z.number().int().min(0).describe("Market id from list_markets") },
      annotations: read,
    },
    wrap((a: { id: number }) => t.marketDetail(chain, a.id)),
  );

  server.registerTool(
    "pool",
    {
      title: "Pool",
      description:
        "The pool that takes the other side of every stake: its value, what open markets hold back, LP shares, margin and per-market loss cap. Give an address to see its shares. Read only.",
      inputSchema: { address: z.string().optional().describe("A Stellar address (G...) to show its LP shares") },
      annotations: read,
    },
    wrap((a: { address?: string }) => t.pool(chain, a.address)),
  );

  server.registerTool(
    "oracle_outcome",
    {
      title: "Oracle outcome",
      description:
        "Final outcome of one oracle event: how many seconds late the train arrived, or that it did not run. Look it up by subject (gb-rail:arr:<rid>:<CRS>, for example gb-rail:arr:202612218840589:KGX) or by event id (hex SHA-256 of the subject). Read only.",
      inputSchema: {
        subject: z.string().optional().describe("Event subject, for example gb-rail:arr:<rid>:<CRS>"),
        event_id: z.string().optional().describe("64-character hex event id"),
      },
      annotations: read,
    },
    wrap((a: { subject?: string; event_id?: string }) => t.oracleOutcome(chain, a)),
  );

  server.registerTool(
    "quote",
    {
      title: "Quote a route",
      description:
        "Prices a new market on a route would list at, from the route's punctuality record in the contract, and the record itself. Read only.",
      inputSchema: { route: z.string().describe("Route key exactly as list_markets shows it") },
      annotations: read,
    },
    wrap((a: { route: string }) => t.quote(chain, a.route)),
  );

  server.registerTool(
    "back",
    {
      title: "Back a side",
      description:
        "Stake testnet USDC on 'late' or 'on_time' in an open market, signed with the operator's testnet key (LATE_TRAIN_SECRET). Testnet only, at most 1 USDC per call. Use dry_run to see the price and payout without sending.",
      inputSchema: {
        market: z.number().int().min(0).describe("Market id from list_markets"),
        side: z.enum(["late", "on_time"]),
        stake_usdc: z.union([z.string(), z.number()]).describe("Stake in USDC, at most 1, up to 7 decimals"),
        dry_run: z.boolean().optional().describe("Simulate only; nothing is signed or sent"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    wrap((a: t.BackInput) => t.back(chain, cfg, secret, a)),
  );

  return server;
}
