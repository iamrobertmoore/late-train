/**
 * Reads what the day-one market contract and the oracle hold for the trains of 21 Dec 2026,
 * straight from testnet, and saves it as scripts/replay-chain-2026-12-21.json for build-replay.ts.
 *
 *   node scripts/fetch-replay-chain.ts
 *
 * Read-only: every call is a simulation or an RPC read. No key is used.
 */
import { writeFileSync } from "node:fs";
import { Account, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

const RPC = "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const MARKET = "CB3UFFLOOYUNLLBOVWPAP6VEBDOKZDKBBM34BZPYMY75NX6B674N3OI3";
const ORACLE = "CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV";
/** The ledger of the first report on 21 Dec, less some room. */
const START_LEDGER = 6_365_000;
/** Any funded account works as the source of a simulation; this is the deployment admin's public key. */
const SOURCE = "GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW";
const OUT = new URL("./replay-chain-2026-12-21.json", import.meta.url);

const server = new rpc.Server(RPC);

async function call(contract: string, fn: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(SOURCE, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(30)
    .build();
  const r = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) throw new Error(`${fn}: ${r.error}`);
  return scValToNative(r.result!.retval);
}

const hex = (b: unknown) => Buffer.from(b as Uint8Array).toString("hex");

/** JSON can't hold bigint or bytes; write them as decimal strings and hex. */
function plain(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Uint8Array) return hex(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

async function events(contract: string) {
  const out: { at: string; ledger: number; tx: string; topic: unknown[]; value: unknown }[] = [];
  const filters = [{ type: "contract" as const, contractIds: [contract] }];
  let r = await server.getEvents({ startLedger: START_LEDGER, filters, limit: 200 });
  for (;;) {
    for (const e of r.events) {
      out.push({ at: e.ledgerClosedAt, ledger: e.ledger, tx: e.txHash, topic: e.topic.map((t) => plain(scValToNative(t))), value: plain(scValToNative(e.value)) });
    }
    if (r.events.length < 200) break;
    r = await server.getEvents({ cursor: r.cursor, filters, limit: 200 });
  }
  return out;
}

const count = Number(await call(MARKET, "market_count"));
const markets: Record<string, unknown> = {};
const oracle: Record<string, unknown> = {};
for (let i = 0; i < count; i++) {
  const m = (await call(MARKET, "market", nativeToScVal(BigInt(i), { type: "u64" }))) as { event: Uint8Array };
  markets[i] = plain(m);
  const id = hex(m.event);
  oracle[id] ??= plain(await call(ORACLE, "event", xdr.ScVal.scvBytes(Buffer.from(id, "hex"))));
}

const snapshot = {
  readAt: new Date().toISOString(),
  rpc: RPC,
  market: MARKET,
  oracle: ORACLE,
  config: plain(await call(ORACLE, "config")),
  reporters: plain(await call(ORACLE, "reporters")),
  markets,
  oracleEvents: oracle,
  marketLog: await events(MARKET),
  oracleLog: await events(ORACLE),
};
writeFileSync(OUT, JSON.stringify(snapshot, null, 1) + "\n");
console.log(`${count} markets, ${snapshot.marketLog.length} market events, ${snapshot.oracleLog.length} oracle events -> ${OUT.pathname}`);
