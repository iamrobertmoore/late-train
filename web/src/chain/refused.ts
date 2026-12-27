/** Finds, for given oracle events, the last pair of reads the oracle turned down for being too far apart. */
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, TESTNET } from "../config";
import type { RefusedPair } from "../lib/receipts";
import { eventBytes, sym } from "./ledger";

const server = new rpc.Server(TESTNET.rpcUrl);
/** About as far back as the RPC keeps events. */
const WEEK_LEDGERS = 115_000;
/** Events per call: the RPC takes at most five topic filters. */
const PER_CALL = 2;

export async function refusedPairs(events: readonly string[]): Promise<Map<string, RefusedPair>> {
  const out = new Map<string, RefusedPair>();
  const start = Math.max((await server.getHealth()).oldestLedger + 1, (await server.getLatestLedger()).sequence - WEEK_LEDGERS);
  for (let n = 0; n < events.length; n += PER_CALL) {
    const topics = events.slice(n, n + PER_CALL).flatMap((h) => ["reported", "refused"].map((name) => [sym(name).toXDR("base64"), xdr.ScVal.scvBytes(eventBytes(h)).toXDR("base64")]));
    const filters = [{ type: "contract" as const, contractIds: [CONTRACTS.oracle], topics }];
    /** Each reporter's latest read, by event. */
    const reads = new Map<string, Map<string, number>>();
    let cursor: string | undefined;
    for (let i = 0; i < 40; i++) {
      const r: rpc.Api.GetEventsResponse = cursor ? await server.getEvents({ cursor, filters, limit: 200 }) : await server.getEvents({ startLedger: start, filters, limit: 200 });
      for (const e of r.events) {
        const name = String(scValToNative(e.topic[0]!));
        const id = Array.from(scValToNative(e.topic[1]!) as Uint8Array, (b) => b.toString(16).padStart(2, "0")).join("");
        const v = scValToNative(e.value) as { reporter: string; value?: bigint };
        const mine = reads.get(id) ?? new Map<string, number>();
        reads.set(id, mine);
        if (name === "reported") mine.set(v.reporter, Number(v.value));
        else if (mine.size === 2) {
          // Both reads were in and the second was refused: the oracle clears the pair.
          out.set(id, { hash: e.txHash, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000), reads: [...mine].map(([reporter, value]) => ({ reporter, value })) });
          mine.clear();
        }
      }
      cursor = r.cursor;
      const reached = Number(BigInt(r.cursor.split("-")[0] ?? "0") >> 32n);
      if (r.events.length < 200 && reached >= r.latestLedger - 1) break;
    }
  }
  return out;
}
