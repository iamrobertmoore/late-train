/**
 * Reads what one market contract and the oracle hold for the trains of a day, straight from testnet,
 * and saves it as scripts/replay-chain-<day>-<contract>.json for build-replay.ts.
 *
 *   node scripts/fetch-replay-chain.ts --contract market      # market v2, from about 16:30 UTC on 21 Dec
 *   node scripts/fetch-replay-chain.ts --contract marketV1    # the day-one contract
 *
 * `--contract` names a key of deployments/testnet.json. `--from-ledger` sets where the event scan starts.
 * Read-only: every call is a simulation or an RPC read. No key is used.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Account, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

const { values: args } = parseArgs({
  options: {
    contract: { type: "string", default: "market" },
    day: { type: "string", default: "2026-12-21" },
    /** The ledger of the day's first report, less some room. */
    "from-ledger": { type: "string", default: "6365000" },
  },
});

const dep = JSON.parse(readFileSync(new URL("../../deployments/testnet.json", import.meta.url), "utf8")) as Record<string, unknown>;
const MARKET = dep[args.contract!];
if (typeof MARKET !== "string" || !/^C[A-Z2-7]{55}$/.test(MARKET)) throw new Error(`deployments/testnet.json has no contract "${args.contract}"`);
const ORACLE = dep.eventOracle as string;
const RPC = dep.rpcUrl as string;
const PASSPHRASE = dep.networkPassphrase as string;
const START_LEDGER = Number(args["from-ledger"]);
/** Any funded account works as the source of a simulation; this is the deployment admin's public key. */
const SOURCE = dep.admin as string;
const OUT = new URL(`./replay-chain-${args.day}-${args.contract}.json`, import.meta.url);

const server = new rpc.Server(RPC);

async function call(contract: string, fn: string, ...callArgs: xdr.ScVal[]): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const tx = new TransactionBuilder(new Account(SOURCE, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(new Contract(contract).call(fn, ...callArgs))
      .setTimeout(30)
      .build();
    try {
      const r = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(r)) {
        // A contract error (an unknown id) is an answer, not load: no retry.
        if (/Error\(Contract, #\d+\)/.test(r.error)) throw Object.assign(new Error(`${fn}: ${r.error}`), { final: true });
        throw new Error(`${fn}: ${r.error}`);
      }
      return scValToNative(r.result!.retval);
    } catch (err) {
      // The public RPC sheds load ("preflight queue full"); wait and try again.
      if (attempt >= 4 || (err as { final?: boolean }).final) throw err;
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** attempt));
    }
  }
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
    const reached = Number(BigInt(r.cursor.split("-")[0] ?? "0") >> 32n);
    if (r.events.length < 200 && reached >= r.latestLedger - 1) break;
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

/** Pay-on-arrival deals on the arrival escrow; the escrow keeps no count, so read until an id is unknown. */
const deals: Record<string, unknown> = {};
for (let i = 0; i < 1000; i++) {
  try {
    // The first deals are on the first escrow; the one in use carried on from there.
    const escrow = (i < Number(dep.arrivalEscrowFirstDeal) ? dep.arrivalEscrowV1 : dep.arrivalEscrow) as string;
    deals[i] = plain(await call(escrow, "deal", nativeToScVal(BigInt(i), { type: "u64" })));
  } catch {
    break;
  }
}

const snapshot = {
  readAt: new Date().toISOString(),
  rpc: RPC,
  contract: args.contract,
  market: MARKET,
  oracle: ORACLE,
  config: plain(await call(ORACLE, "config")),
  reporters: plain(await call(ORACLE, "reporters")),
  markets,
  oracleEvents: oracle,
  escrow: dep.arrivalEscrow,
  deals,
  marketLog: await events(MARKET),
  oracleLog: await events(ORACLE),
};
writeFileSync(OUT, JSON.stringify(snapshot, null, 1) + "\n");
console.log(`${count} markets, ${snapshot.marketLog.length} market events, ${snapshot.oracleLog.length} oracle events -> ${OUT.pathname}`);
