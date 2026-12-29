/**
 * Contract storage read straight from the ledger. One `getLedgerEntries` call answers up to 200 keys,
 * so hundreds of markets take a few calls where asking the contract takes one call each.
 */
import { Address, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import type { Market } from "market-client";
import { TESTNET } from "../config";
import { mapLimit } from "../lib/pool";

/** The RPC answers at most 200 keys per `getLedgerEntries`. */
export const BATCH = 200;
/** Batches in flight at once: quick, and polite to a shared public RPC. */
const PARALLEL = 4;

const server = new rpc.Server(TESTNET.rpcUrl);

export const udt = (name: string) => xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
export const sym = (s: string) => xdr.ScVal.scvSymbol(s);
export const u64 = (n: number) => nativeToScVal(BigInt(n), { type: "u64" });

/** Bytes for an event id held as hex, in the Buffer the contract clients expect. */
export function eventBytes(hexId: string): Market["event"] {
  const B = (globalThis as unknown as { Buffer: { from(s: string, enc: "hex"): Market["event"] } }).Buffer;
  return B.from(hexId, "hex");
}

/** The ledger key of a contract's `Key::Name(arg)` entry in persistent storage. */
export function storageKey(contract: string, name: string, arg: xdr.ScVal): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvVec([sym(name), arg]), durability: xdr.ContractDataDurability.persistent() }),
  );
}

export function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** The stored value for each key, in order; undefined where nothing is stored. */
export async function readEntries(keys: xdr.LedgerKey[]): Promise<(xdr.ScVal | undefined)[]> {
  const found = new Map<string, xdr.ScVal>();
  // Asked for the same key twice in one call, the RPC refuses the whole call.
  const once = [...new Map(keys.map((k) => [k.toXDR("base64"), k])).values()];
  await mapLimit(chunks(once, BATCH), PARALLEL, async (part) => {
    const r = await server.getLedgerEntries(...part);
    for (const e of r.entries) found.set(e.key.toXDR("base64"), e.val.contractData().val());
  });
  return keys.map((k) => found.get(k.toXDR("base64")));
}
