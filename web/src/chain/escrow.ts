/**
 * The arrival escrow on testnet: read a deal, find the transactions that locked and released it,
 * and release a decided deal through the sponsor relay (release needs no signature, so anyone can).
 */
import { readEntries, storageKey, u64 } from "./ledger";
import { Client as EscrowClient, type Deal } from "arrival-escrow-client";
import { Address, Horizon, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, HORIZON_URL, TESTNET, USDC_ISSUER, escrowOf } from "../config";
import type { DealRecord } from "../lib/escrow";
import type { DealTxs } from "../lib/receipts";
import { loadReceipts } from "./receipts";

export type { DealTxs };

export const escrow = new EscrowClient({ contractId: CONTRACTS.escrow, ...TESTNET });

function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Where a deal is stored: on the escrow in use, or on the first one for the earliest deals. */
export const dealKey = (id: number): xdr.LedgerKey => storageKey(escrowOf(id), "Deal", u64(id));

/** A stored deal, from either escrow. The first one's deals have no refund time. */
export function toDealRecord(id: number, val: xdr.ScVal): DealRecord {
  const d = scValToNative(val) as Omit<Deal, "refund_at"> & { refund_at?: bigint };
  return {
    id,
    sender: d.sender,
    recipient: d.recipient,
    token: d.token,
    amount: d.amount,
    oracle: d.oracle,
    event: hex(d.event),
    maxDelay: Number(d.max_delay),
    ...(d.refund_at === undefined ? {} : { refundAt: Number(d.refund_at) }),
    released: d.released,
  };
}

/** One deal, or undefined when there is none with that id. */
export async function readDeal(id: number): Promise<DealRecord | undefined> {
  const [val] = await readEntries([dealKey(id)]);
  return val && toDealRecord(id, val);
}

const horizon = new Horizon.Server(HORIZON_URL);

/**
 * Whether `address` can receive testnet USDC. A contract always can; a classic account needs a USDC
 * trustline, or `release` cannot pay it and the deal ends in a refund.
 */
export async function canReceiveUsdc(address: string): Promise<boolean | "unknown"> {
  if (StrKey.isValidContract(address)) return true;
  try {
    const acct = await horizon.loadAccount(address);
    return acct.balances.some((b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER);
  } catch (err) {
    const status = (err as { response?: { status?: number } }).response?.status;
    return status === 404 ? false : "unknown";
  }
}

const server = new rpc.Server(TESTNET.rpcUrl);
const WEEK_LEDGERS = 115_000;
const ESCROWS: string[] = [CONTRACTS.escrow, CONTRACTS.escrowV1];
const found = new Map<number, DealTxs>();
const seenTx = new Set<string>();
let cursor: string | undefined;
/** The first ledger the kept receipts do not cover. */
let keptTo = 0;
let scanning: Promise<void> | undefined;

/** The escrow call inside a transaction: its function, first argument and return value. */
async function inspect(hash: string): Promise<{ fn: string; arg?: unknown; ret?: unknown; at: number } | undefined> {
  const t = await server.getTransaction(hash);
  if (t.status !== "SUCCESS") return undefined;
  const env = TransactionBuilder.fromXDR(t.envelopeXdr.toXDR("base64"), TESTNET.networkPassphrase);
  const op = ("innerTransaction" in env ? env.innerTransaction : env).operations[0] as { type: string; func?: xdr.HostFunction };
  if (op?.type !== "invokeHostFunction" || !op.func || op.func.switch().name !== "hostFunctionTypeInvokeContract") return undefined;
  const call = op.func.invokeContract();
  if (!ESCROWS.includes(Address.fromScAddress(call.contractAddress()).toString())) return undefined;
  const first = call.args()[0];
  return {
    fn: call.functionName().toString(),
    arg: first ? scValToNative(first) : undefined,
    ret: t.returnValue ? scValToNative(t.returnValue) : undefined,
    at: Number(t.createdAt),
  };
}

const sym = (s: string) => nativeToScVal(s, { type: "symbol" }).toXDR("base64");
const addr = (a: string) => new Address(a).toScVal().toXDR("base64");

/** USDC transfers into the escrow (a lock) and out of it (a release), from the USDC contract's events. */
async function scan(): Promise<void> {
  const filters = [
    { type: "contract" as const, contractIds: [CONTRACTS.usdc], topics: ESCROWS.flatMap((e) => [[sym("transfer"), "*", addr(e), "*"], [sym("transfer"), addr(e), "*", "*"]]) },
  ];
  for (let i = 0; i < 40; i++) {
    let r: rpc.Api.GetEventsResponse;
    if (cursor) r = await server.getEvents({ cursor, filters, limit: 200 });
    else {
      const latest = (await server.getLatestLedger()).sequence;
      try {
        r = await server.getEvents({ startLedger: Math.max(keptTo, latest - WEEK_LEDGERS), filters, limit: 200 });
      } catch {
        r = await server.getEvents({ startLedger: Math.max(keptTo, latest - 17_280), filters, limit: 200 });
      }
    }
    for (const e of r.events) {
      if (seenTx.has(e.txHash)) continue;
      seenTx.add(e.txHash);
      const call = await inspect(e.txHash).catch(() => undefined);
      if (!call) continue;
      if (call.fn === "lock" && call.ret !== undefined) {
        const id = Number(call.ret as bigint);
        found.set(id, { ...found.get(id), lock: { hash: e.txHash, at: call.at } });
      } else if (call.fn === "release" && call.arg !== undefined) {
        const id = Number(call.arg as bigint);
        found.set(id, { ...found.get(id), release: { hash: e.txHash, at: call.at, to: String(call.ret ?? "") } });
      }
    }
    cursor = r.cursor;
    const reached = Number(BigInt(r.cursor.split("-")[0] ?? "0") >> 32n);
    if (r.events.length < 200 && reached >= r.latestLedger - 1) return;
  }
}

/** Puts the kept receipts under whatever this page has seen for itself. */
async function useKept(): Promise<void> {
  if (keptTo) return;
  const kept = await loadReceipts();
  if (!kept || keptTo) return;
  for (const [id, txs] of Object.entries(kept.deals)) found.set(Number(id), { ...txs, ...found.get(Number(id)) });
  keptTo = kept.ledger;
}

/** The lock and release transactions of a deal: from the kept receipts, else from the last week of ledgers. */
export async function dealTxs(id: number): Promise<DealTxs> {
  await useKept();
  const known = found.get(id);
  if (known?.lock && known.release) return known;
  scanning ??= scan().finally(() => (scanning = undefined));
  await scanning;
  return found.get(id) ?? {};
}

/** Every deal's transactions in the last week of ledgers, for `scripts/build-receipts.ts`. */
export async function allDealTxs(): Promise<ReadonlyMap<number, DealTxs>> {
  await scan();
  return found;
}

/** Remembers a transaction this page just made, so the deal page links it before the scan sees it. */
export function noteTx(id: number, kind: "lock" | "release", hash: string, to?: string): void {
  const at = Math.floor(Date.now() / 1000);
  const prev = found.get(id) ?? {};
  found.set(id, kind === "lock" ? { ...prev, lock: { hash, at } } : { ...prev, release: { hash, at, to: to ?? "" } });
}

/** The host function for `release(id)`. It carries no authorization: the contract asks for none. */
export function releaseFunc(id: number): xdr.HostFunction {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: new Address(CONTRACTS.escrow).toScAddress(),
      functionName: "release",
      args: [nativeToScVal(BigInt(id), { type: "u64" })],
    }),
  );
}

export class RelayUnavailable extends Error {}

/** Releases a decided deal through the sponsor, which pays the fee. Returns the transaction hash. */
export async function releaseViaRelay(id: number): Promise<string> {
  const r = await fetch("/api/relay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ func: releaseFunc(id).toXDR("base64"), auth: [] }),
  }).catch(() => undefined);
  if (!r) throw new RelayUnavailable("The fee sponsor did not answer.");
  const body = (await r.json().catch(() => ({}))) as { success?: boolean; data?: { hash?: string }; error?: string; code?: string };
  if (r.status === 503 && body.code === "UNAVAILABLE") throw new RelayUnavailable(body.error ?? "The sponsor is not configured here.");
  if (!r.ok || !body.success || !body.data?.hash) throw new Error(body.error ?? `The sponsor answered ${r.status}.`);
  return body.data.hash;
}
