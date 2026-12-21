/**
 * Writes src/chain/settle-archive.json: the settle transaction of every train market the keeper
 * settled, for both market contracts. The record page reads settle links from RPC events, which
 * testnet keeps for about a week; this archive keeps older rows linking to their transaction.
 * Every hash in it is a public testnet transaction. Events read live override it.
 *
 *   node scripts/build-settle-archive.ts <keeper state for v1> <keeper state for v2>
 */
import { readFileSync, writeFileSync } from "node:fs";

type State = { market: string; markets: Record<string, { market: number; tx: { settle?: string } }> };
const [v1Path, v2Path] = process.argv.slice(2);
if (!v1Path || !v2Path) throw new Error("usage: build-settle-archive.ts <v1 state> <v2 state>");

const out: Record<string, string> = {};
for (const [tag, path] of [["v1", v1Path], ["v2", v2Path]] as const) {
  const s = JSON.parse(readFileSync(path, "utf8")) as State;
  for (const m of Object.values(s.markets)) if (m.tx.settle) out[`${tag}:${m.market}`] = m.tx.settle;
}
writeFileSync(new URL("../src/chain/settle-archive.json", import.meta.url), JSON.stringify(out, null, 0) + "\n");
console.log(`${Object.keys(out).length} settle transactions archived`);
