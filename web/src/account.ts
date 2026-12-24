/**
 * A throwaway testnet account built into the page, so a judge needs no wallet.
 * The key lives in this browser's localStorage and is only ever used on testnet.
 * Friendbot funds it with test XLM; a trustline lets it hold testnet USDC; `/api/drip`
 * sends it 0.5 testnet USDC from a server-held key.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as EscrowClient } from "arrival-escrow-client";
import { Client as MarketClient } from "market-client";
import { CONTRACTS, FRIENDBOT_URL, HORIZON_URL, TESTNET, USDC_ISSUER } from "./config";
import { balanceChange } from "./lib/balance";
import type { Side } from "./lib/model";

const KEY = "late-train:test-account";
const horizon = new Horizon.Server(HORIZON_URL);
const USDC = new Asset("USDC", USDC_ISSUER);

export type Status = "none" | "creating" | "needs-usdc" | "ready" | "error";

export interface Account {
  publicKey: string;
  status: Status;
  /** USDC in token units (7 decimals), when known. */
  usdc?: bigint;
  /** What is happening or went wrong, in words. */
  note?: string;
}

let current: Account | undefined;
const listeners = new Set<() => void>();

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function set(next: Account | undefined): void {
  current = next;
  for (const fn of listeners) fn();
}

export function get(): Account | undefined {
  return current;
}

function keypair(): Keypair | undefined {
  const secret = localStorage.getItem(KEY);
  if (!secret) return undefined;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    return undefined;
  }
}

function toUnits(balance: string): bigint {
  const [w, f = ""] = balance.split(".");
  return BigInt(w ?? "0") * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7));
}

/** Reads the account's XLM and USDC from Horizon and works out what it still needs. */
export async function reload(): Promise<void> {
  const kp = keypair();
  if (!kp) return set(undefined);
  const publicKey = kp.publicKey();
  try {
    const acct = await horizon.loadAccount(publicKey);
    const line = acct.balances.find(
      (b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER,
    );
    if (!line) return set({ publicKey, status: "needs-usdc", note: "No USDC trustline yet." });
    const usdc = toUnits(line.balance);
    set(
      usdc > 0n || (current?.status === "ready" && current.publicKey === publicKey)
        ? { publicKey, status: "ready", usdc }
        : { publicKey, status: "needs-usdc", usdc, note: "Holds no testnet USDC right now." },
    );
  } catch {
    set({ publicKey, status: "needs-usdc", note: "Not funded on testnet yet." });
  }
}

/** Picks up money that arrived on its own, such as a payout. A failed read changes nothing. */
export async function refreshBalance(): Promise<void> {
  const publicKey = current?.publicKey;
  if (!publicKey) return;
  const acct = await horizon.loadAccount(publicKey).catch(() => undefined);
  const line = acct?.balances.find((b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER);
  if (!line || current?.publicKey !== publicKey) return;
  const change = balanceChange(current, toUnits(line.balance));
  if (change) set({ publicKey, ...change });
}

async function friendbot(publicKey: string): Promise<void> {
  const r = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
  if (!r.ok && r.status !== 400) throw new Error("Friendbot did not fund the account.");
}

async function trustUsdc(kp: Keypair): Promise<void> {
  const acct = await horizon.loadAccount(kp.publicKey());
  const has = acct.balances.some((b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER);
  if (has) return;
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  await horizon.submitTransaction(tx);
}

/** Asks the site's drip for 0.5 testnet USDC. */
async function drip(publicKey: string): Promise<boolean> {
  try {
    const r = await fetch("/api/drip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: publicKey }) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Makes (or finishes setting up) the throwaway account: fund, trust USDC, drip. */
export async function create(): Promise<void> {
  let kp = keypair();
  if (!kp) {
    kp = Keypair.random();
    localStorage.setItem(KEY, kp.secret());
  }
  const publicKey = kp.publicKey();
  try {
    set({ publicKey, status: "creating", note: "Funding with test XLM from friendbot…" });
    await friendbot(publicKey);
    set({ publicKey, status: "creating", note: "Adding a USDC trustline…" });
    await trustUsdc(kp);
    set({ publicKey, status: "creating", note: "Asking for 0.5 testnet USDC…" });
    const dripped = await drip(publicKey);
    await reload();
    if (!dripped && current?.status !== "ready") {
      set({ publicKey, status: "needs-usdc", usdc: current?.usdc, note: "The USDC drip is not running here. Send testnet USDC to this address from Circle's faucet." });
    }
  } catch (err) {
    set({ publicKey, status: "error", note: err instanceof Error ? err.message : String(err) });
  }
}

/** Forgets the key. Anything left in the account stays on testnet. */
export function forget(): void {
  localStorage.removeItem(KEY);
  set(undefined);
}

function signer() {
  const kp = keypair();
  if (!kp) throw new Error("Make a test account first.");
  return { kp, client: new MarketClient({ contractId: CONTRACTS.market, ...TESTNET, publicKey: kp.publicKey(), ...basicNodeSigner(kp, TESTNET.networkPassphrase) }) };
}

async function send<T>(tx: { signAndSend: () => Promise<{ result: T; sendTransactionResponse?: { hash: string } }> }): Promise<{ result: T; hash: string }> {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? "";
  void reload();
  return { result: sent.result, hash };
}

export async function back(market: number, side: Side, stake: bigint): Promise<{ payout: bigint; hash: string }> {
  const { kp, client } = signer();
  const tx = await client.back({
    who: kp.publicKey(),
    market: BigInt(market),
    side: side === "late" ? { tag: "Late", values: undefined } : { tag: "OnTime", values: undefined },
    stake,
  });
  const { result, hash } = await send(tx);
  return { payout: result, hash };
}

export async function deposit(amount: bigint): Promise<{ shares: bigint; hash: string }> {
  const { kp, client } = signer();
  const { result, hash } = await send(await client.deposit({ from: kp.publicKey(), amount }));
  return { shares: result, hash };
}

export async function withdraw(shares: bigint): Promise<{ amount: bigint; hash: string }> {
  const { kp, client } = signer();
  const { result, hash } = await send(await client.withdraw({ to: kp.publicKey(), shares }));
  return { amount: result, hash };
}

export interface LockArgs {
  recipient: string;
  amount: bigint;
  /** The oracle event id, as the contract client takes it. */
  event: Parameters<EscrowClient["lock"]>[0]["event"];
  maxDelay: bigint;
  /** When a deal with no outcome refunds the sender, unix seconds. */
  refundAt: bigint;
}

function escrowSigner() {
  const kp = keypair();
  if (!kp) throw new Error("Make a test account first.");
  return { kp, client: new EscrowClient({ contractId: CONTRACTS.escrow, ...TESTNET, publicKey: kp.publicKey(), ...basicNodeSigner(kp, TESTNET.networkPassphrase) }) };
}

/** Locks testnet USDC in the arrival escrow for one train. Returns the deal id. */
export async function lock(a: LockArgs): Promise<{ id: number; hash: string }> {
  const { kp, client } = escrowSigner();
  const tx = await client.lock({ sender: kp.publicKey(), recipient: a.recipient, token: CONTRACTS.usdc, amount: a.amount, oracle: CONTRACTS.oracle, event: a.event, max_delay: a.maxDelay, refund_at: a.refundAt });
  const { result, hash } = await send(tx);
  return { id: Number(result), hash };
}

/** Releases a decided deal, paying the fee in test XLM. Returns who was paid. */
export async function release(id: number): Promise<{ to: string; hash: string }> {
  const { client } = escrowSigner();
  const { result, hash } = await send(await client.release({ id: BigInt(id) }));
  return { to: result, hash };
}
