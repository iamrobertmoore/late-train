/**
 * Writes receipts.json: the transactions behind every deposit and every backed train, found from the contracts'
 * events. The RPC forgets events after about a week, so what an earlier file holds is kept and only added to.
 *
 *   node web/scripts/build-receipts.ts <out dir> [previous receipts.json]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const [outDir, previous] = process.argv.slice(2);
if (!outDir) throw new Error("usage: build-receipts.ts <out dir> [previous receipts.json]");

const vite = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), configFile: false, logLevel: "error", define: { global: "globalThis" }, server: { middlewareMode: true, hmr: false, ws: false } });
try {
  const load = async <T>(file: string) => (await vite.ssrLoadModule(file)) as T;
  const { allDealTxs, readDeal } = await load<typeof import("../src/chain/escrow")>("/src/chain/escrow.ts");
  const { weekOfMarkets } = await load<typeof import("../src/chain/events")>("/src/chain/events.ts");
  const { findMarkets } = await load<typeof import("../src/chain/find")>("/src/chain/find.ts");
  const { refusedPairs } = await load<typeof import("../src/chain/refused")>("/src/chain/refused.ts");
  const { RECEIPT_CONTRACTS } = await load<typeof import("../src/chain/receipts")>("/src/chain/receipts.ts");
  const { decodeReceipts, encodeReceipts, mergeReceipts } = await load<typeof import("../src/lib/receipts")>("/src/lib/receipts.ts");
  const { TESTNET } = await load<typeof import("../src/config")>("/src/config.ts");

  let prev;
  if (previous && existsSync(previous)) {
    prev = decodeReceipts(readFileSync(previous, "utf8"), RECEIPT_CONTRACTS);
    if (!prev) throw new Error(`${previous} is not a receipts.json for these contracts`);
  }

  // The ledger is noted before reading, so anything that happens during the read is picked up by the page.
  const rpc = await fetch(TESTNET.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) });
  const ledger = ((await rpc.json()) as { result: { sequence: number } }).result.sequence;

  const [deals, week] = await Promise.all([allDealTxs(), weekOfMarkets()]);
  const markets = Object.fromEntries([...week.backed].map(([id, backed]) => [id, { ...(week.listed.has(id) ? { listed: week.listed.get(id) } : {}), ...(week.settled.has(id) ? { settled: week.settled.get(id) } : {}), backed }]));
  const events = new Set<string>();
  for (const id of deals.keys()) {
    const d = await readDeal(id);
    if (d) events.add(d.event);
  }
  const next = { version: 1 as const, contracts: RECEIPT_CONTRACTS, asOf: Math.floor(Date.now() / 1000), ledger, deals: Object.fromEntries(deals), markets, refused: Object.fromEntries(await refusedPairs([...events])), trains: { ...prev?.trains, ...Object.fromEntries([...(await findMarkets([...events].filter((e) => prev?.trains?.[e] === undefined)))].map(([e, m]) => [e, m.id])) } };
  const all = mergeReceipts(prev, next);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "receipts.json"), encodeReceipts(all));
  const whole = Object.values(all.deals).filter((d) => d.lock && d.release).length;
  console.log(`${Object.keys(all.deals).length} deposits (${whole} with both transactions), ${Object.keys(all.markets).length} backed trains, ${Object.keys(all.refused).length} disagreements, to ledger ${ledger}`);
} finally {
  await vite.close();
}
process.exit(0);
