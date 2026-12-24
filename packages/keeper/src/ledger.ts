// Contract storage read straight from the ledger. One `getLedgerEntries` call answers up to 200
// keys, so counting every market takes a dozen calls where asking the contract takes two per market.
// The site reads the record the same way (web/src/chain/ledger.ts).
import { Address, contract, nativeToScVal, xdr, type rpc } from '@stellar/stellar-sdk';
import { withRetry } from './chain.ts';
import { log } from './log.ts';

/** The RPC answers at most 200 keys per `getLedgerEntries`. */
export const BATCH = 200;
/** Batches in flight at once: quick, and polite to a shared public RPC. */
const PARALLEL = 4;

export const u64Key = (n: number) => nativeToScVal(BigInt(n), { type: 'u64' });
export const bytesKey = (b: Buffer) => xdr.ScVal.scvBytes(b);

/** The ledger key of a contract's `Key::Name(arg)` entry in persistent storage. */
export function storageKey(contractId: string, name: string, arg: xdr.ScVal): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), arg]),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

/** Decodes a stored value as the contract's own type `name`, from the generated client's spec. */
export function decodeAs<T>(spec: contract.Spec, name: string, v: xdr.ScVal): T {
  return spec.scValToNative<T>(v, xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name })));
}

/** The stored value for each key, in order; undefined where nothing is stored. `onRead` hears how many keys are done. */
export async function readEntries(server: Pick<rpc.Server, 'getLedgerEntries'>, keys: xdr.LedgerKey[], onRead?: (done: number) => void): Promise<(xdr.ScVal | undefined)[]> {
  const found = new Map<string, xdr.ScVal>();
  const queue = Array.from({ length: Math.ceil(keys.length / BATCH) }, (_, i) => keys.slice(i * BATCH, (i + 1) * BATCH));
  let done = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let part = queue.shift(); part; part = queue.shift()) {
      const batch = part;
      const r = await withRetry('ledger entries', () => server.getLedgerEntries(...batch));
      for (const e of r.entries) found.set(e.key.toXDR('base64'), e.val.contractData().val());
      done += batch.length;
      onRead?.(done);
    }
  }));
  return keys.map((k) => found.get(k.toXDR('base64')));
}

/** Logs "what done of total" at most every `everyMs`, and always at the end. */
export function progress(what: string, total: number, everyMs = 2000): (done: number) => void {
  let last = Date.now();
  return (done) => {
    if (done < total && Date.now() - last < everyMs) return;
    last = Date.now();
    log(`read ${done} of ${total} ${what}`);
  };
}
