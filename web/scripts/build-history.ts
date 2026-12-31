/**
 * Counts the record from the contracts and writes it down, so the site need not read every old market again:
 *   history.json  totals and the latest settled trains (src/lib/history.ts)
 *   record.csv    every settled train, one row each, with its settlement transaction
 * Everything comes from testnet; run it yourself and compare. The RPC forgets events after about a week, so
 * older transaction hashes come from the previous record.csv, when there is one.
 *
 * Which feed reporter B read is not on chain. It comes from the keeper's log (`keeper sources`) or another
 * record.csv, when given, and from the previous record.csv otherwise.
 *
 *   node web/scripts/build-history.ts <out dir> [previous record.csv] [sources.csv or record.csv]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const [outDir, previous, sources] = process.argv.slice(2);
if (!outDir) throw new Error("usage: build-history.ts <out dir> [previous record.csv] [sources.csv]");

const vite = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), configFile: false, logLevel: "error", define: { global: "globalThis" }, server: { middlewareMode: true, hmr: false, ws: false } });
try {
  const chain = (await vite.ssrLoadModule("/src/chain/record.ts")) as typeof import("../src/chain/record");
  const { encodeHistory, HISTORY_BACKED, HISTORY_ROWS } = (await vite.ssrLoadModule("/src/lib/history.ts")) as typeof import("../src/lib/history");
  const { CONTRACTS, TESTNET } = (await vite.ssrLoadModule("/src/config.ts")) as typeof import("../src/config");

  const feedB = new Map<string, string>();
  if (previous && existsSync(previous)) {
    const [head, ...rows] = readFileSync(previous, "utf8").trim().split("\n");
    if (!head?.startsWith("contract,market,") || !head.endsWith(",settle_tx")) throw new Error(`${previous} is not a record.csv`);
    const at = head.split(",").indexOf("reporter_b");
    for (const row of rows) {
      const cells = row.split(",");
      const hash = cells.at(-1) ?? "";
      if (at > 0 && cells[at]) feedB.set(`${cells[0]}:${cells[1]}`, cells[at]);
      if (/^[0-9a-f]{64}$/.test(hash)) chain.readings.settleTx.set(`${cells[0]}:${cells[1]}`, { hash });
    }
  }

  if (sources) {
    const [head, ...rows] = readFileSync(sources, "utf8").trim().split("\n");
    const at = (head ?? "").split(",").indexOf("reporter_b");
    if (!head?.startsWith("contract,market,") || at < 0) throw new Error(`${sources} has no reporter_b column`);
    for (const row of rows) {
      const cells = row.split(",");
      const [contract, id] = cells;
      const b = cells[at];
      const tag = contract === "v2" || contract === CONTRACTS.market ? "v2" : contract === "v1" || contract === CONTRACTS.marketV1 ? "v1" : undefined;
      if (tag && b) feedB.set(`${tag}:${id}`, b);
    }
  }

  // The ledger is noted before reading, so a settlement during the read is picked up by the page, never lost.
  const rpc = await fetch(TESTNET.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) });
  const ledger = ((await rpc.json()) as { result: { sequence: number } }).result.sequence;
  const { summary, readAt } = await chain.recount();

  const all = [...chain.readings.markets.values()];
  const upTo = { v2: 0, v1: 0 };
  for (const { contract, market } of all) upTo[contract] = Math.max(upTo[contract], market.id + 1);
  const missing = upTo.v2 + upTo.v1 - all.length;
  if (missing) throw new Error(`${missing} markets could not be read: nothing written`);
  const pending = all.filter((r) => r.market.status === "Open").map((r) => `${r.contract}:${r.market.id}`);

  // Open markets are the page's to count: leave them out of the totals, and their oracle reads too.
  const { aggregateRecord } = (await vite.ssrLoadModule("/src/lib/record.ts")) as typeof import("../src/lib/record");
  const { events, settleTx } = chain.readings;
  const settled = aggregateRecord({ markets: all.filter((r) => r.market.status !== "Open"), events, deals: [], settleTx, tolerance: summary.oracle.tolerance });

  mkdirSync(outDir, { recursive: true });
  const cell = (s: string) => s.replace(/[",\n]/g, " ").trim();
  const usdc = (n: bigint) => (Number(n) / 1e7).toFixed(7);
  const csv = ["contract,market,due_utc,to,from,result,seconds_late,staked_usdc,paid_usdc,reporter_b,settle_tx"];
  const decided = (r: { state: string }) => r.state === "late" || r.state === "ontime";
  const feeds = { trust: 0, relay: 0 };
  let feedsTo = 0;
  for (const r of settled.rows) {
    const b = decided(r) ? feedB.get(r.key) : undefined;
    if (b === "trust") feeds.trust++;
    else if (b === "darwin-relay") feeds.relay++;
    if (b) feedsTo = Math.max(feedsTo, r.dueAt);
    csv.push([r.contract, r.id, new Date(r.dueAt * 1000).toISOString(), cell(r.to), cell(r.from), r.state, r.outcome ?? "", usdc(r.staked), usdc(r.paid), decided(r) ? (feedB.get(r.key) ?? "") : "", r.settleTx?.hash ?? ""].join(","));
  }
  writeFileSync(path.join(outDir, "record.csv"), csv.join("\n") + "\n");
  const brief = { ...settled, rows: settled.rows.slice(0, HISTORY_ROWS), pool: { ...settled.pool, rows: settled.pool.rows.slice(0, HISTORY_BACKED) } };
  writeFileSync(path.join(outDir, "history.json"), encodeHistory({ version: 1, contracts: { v2: CONTRACTS.market, v1: CONTRACTS.marketV1, oracle: CONTRACTS.oracle }, asOf: readAt, ledger, upTo, pending, summary: brief, feeds, ...(feedsTo ? { feedsTo } : {}) }));
  const linked = settled.rows.filter((r) => r.settleTx).length;
  console.log(`reporter B: ${feeds.trust} from TRUST, ${feeds.relay} from the Darwin relay`);
  console.log(`${settled.trains} settled trains to ledger ${ledger}, ${linked} with their settlement transaction, ${pending.length} left to the page`);
} finally {
  await vite.close();
}
process.exit(0);
