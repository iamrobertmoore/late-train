/** Loads the kept receipts (`lib/receipts.ts`): the copy this build shipped with, or the daily job's if that is newer. */
import { CONTRACTS } from "../config";
import { decodeReceipts, type Receipts } from "../lib/receipts";

export const RECEIPT_CONTRACTS = { escrow: CONTRACTS.escrow, escrowV1: CONTRACTS.escrowV1, market: CONTRACTS.market, oracle: CONTRACTS.oracle };

/** The copy this build shipped with, and the branch the daily job writes to. */
export const SHIPPED = "/";
export const DAILY = "https://raw.githubusercontent.com/iamrobertmoore/late-train/data/";
/** Past this age the shipped copy is worth replacing. */
export const DAY = 26 * 3600;

async function at(base: string): Promise<Receipts | undefined> {
  const res = await fetch(`${base}receipts.json`, { signal: AbortSignal.timeout(4000) }).catch(() => undefined);
  return res?.ok ? decodeReceipts(await res.text().catch(() => ""), RECEIPT_CONTRACTS) : undefined;
}

let loading: Promise<Receipts | undefined> | undefined;

/** The kept receipts, read once. Undefined when there are none, and then the pages search the chain instead. */
export function loadReceipts(): Promise<Receipts | undefined> {
  loading ??= (async () => {
    const shipped = await at(SHIPPED);
    const daily = !shipped || Date.now() / 1000 - shipped.asOf > DAY ? await at(DAILY) : undefined;
    return daily && (!shipped || daily.ledger > shipped.ledger) ? daily : shipped;
  })();
  return loading;
}
