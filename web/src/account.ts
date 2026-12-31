/**
 * A throwaway testnet account built into the page, so a visitor needs no wallet.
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
import { again, askSite, sleep, topUp } from "./lib/topup";

const KEY = "late-train:test-account";
const horizon = new Horizon.Server(HORIZON_URL);
const USDC = new Asset("USDC", USDC_ISSUER);

/** "changed": another tab swapped the key this one was using, and nobody has agreed to the new account here yet. */
export type Status = "none" | "creating" | "needs-usdc" | "ready" | "changed" | "error";

export interface Account {
  publicKey: string;
  status: Status;
  /** USDC in token units (7 decimals), when known. */
  usdc?: bigint;
  /** What is happening or went wrong, in words. */
  note?: string;
  /** Which part of the setup is under way, counted from 1. */
  step?: number;
}

let current: Account | undefined;
/** The account this tab last showed, kept when another tab forgets it, so the next one is not taken up unannounced. */
let shown: string | undefined;
const listeners = new Set<() => void>();

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function set(next: Account | undefined): void {
  current = next;
  if (next && next.status !== "changed") shown = next.publicKey;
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
  if (current && current.publicKey !== publicKey) return onSwap();
  try {
    const acct = await horizon.loadAccount(publicKey);
    const line = acct.balances.find(
      (b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER,
    );
    if (!line) return set({ publicKey, status: "needs-usdc", note: "This account is not set up for test dollars yet. Press Try again." });
    const usdc = toUnits(line.balance);
    set(
      usdc > 0n || (current?.status === "ready" && current.publicKey === publicKey)
        ? { publicKey, status: "ready", usdc }
        : { publicKey, status: "needs-usdc", usdc, note: "This account has no test money right now." },
    );
  } catch {
    set({ publicKey, status: "needs-usdc", note: "This account is not open on testnet yet. Press Try again." });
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
  if (!r.ok && r.status !== 400) throw new Error("Testnet did not open the account. Wait a minute and press Try again.");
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

/** Makes (or finishes setting up) the throwaway account: fund, trust USDC, drip. Accepts a swapped one first. */
export async function create(): Promise<void> {
  if (current?.status === "changed") {
    current = undefined;
    return reload();
  }
  let kp = keypair();
  if (kp && current && current.publicKey !== kp.publicKey()) return onSwap();
  if (!kp) {
    kp = Keypair.random();
    localStorage.setItem(KEY, kp.secret());
  }
  const publicKey = kp.publicKey();
  const account = kp;
  let at = 0;
  const say = (note: string) => set({ publicKey, status: "creating", note, step: at });
  const step = <T>(doing: string, fn: () => Promise<T>) => (at++, say(doing), again(fn, { say, sleep }, doing));
  try {
    await step("Opening a test account…", () => friendbot(publicKey));
    await step("Getting it ready to hold test dollars…", () => trustUsdc(account));
    at++;
    say("Adding $0.50 of test money…");
    const got = await topUp({ ask: () => askSite(publicKey), say, sleep, now: () => Date.now() / 1000 });
    await reload();
    if (!got.ok && current?.status !== "ready") set({ publicKey, status: "needs-usdc", usdc: current?.usdc, note: got.note });
  } catch (err) {
    set({ publicKey, status: "error", note: err instanceof Error ? err.message : String(err) });
  }
}

/** Forgets the key. Anything left in the account stays on testnet. */
export function forget(): void {
  localStorage.removeItem(KEY);
  shown = undefined;
  set(undefined);
}

/** The key to sign with: the account this page shows, never one another tab has put in its place. */
function signingKey(): Keypair {
  const kp = keypair();
  if (!kp) throw new Error("Make a test account first.");
  if (current?.status === "changed" || (current && current.publicKey !== kp.publicKey())) {
    onSwap();
    throw new Error("ACCOUNT_CHANGED");
  }
  return kp;
}

/** Another tab made, forgot or replaced the test account. Nothing is signed with the new one until it is accepted here. */
function onSwap(): void {
  const kp = keypair();
  if (!kp) return set(undefined);
  const publicKey = kp.publicKey();
  if (current?.publicKey === publicKey) return;
  if (!current && (!shown || shown === publicKey)) return void reload();
  set({ publicKey, status: "changed", note: "The test account was changed in another tab. Check this is the one you want to pay from." });
}

export function watchOtherTabs(): void {
  addEventListener("storage", (e) => {
    if (e.key === KEY || e.key === null) onSwap();
  });
}

function signer() {
  const kp = signingKey();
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
  const kp = signingKey();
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
