/**
 * A throwaway testnet account built into the page, so a judge needs no wallet.
 * The key lives in this browser's localStorage and is only ever used on testnet.
 * Friendbot funds it with test XLM; a trustline lets it hold testnet USDC; `/api/drip`
 * sends it 0.5 testnet USDC from a server-held key.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as MarketClient, Errors as MarketErrors } from "market-client";
import { CONTRACTS, FRIENDBOT_URL, HORIZON_URL, TESTNET, USDC_ISSUER } from "./config";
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
      usdc > 0n
        ? { publicKey, status: "ready", usdc }
        : { publicKey, status: "needs-usdc", usdc, note: "Holds no testnet USDC yet." },
    );
  } catch {
    set({ publicKey, status: "needs-usdc", note: "Not funded on testnet yet." });
  }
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

const WORDS: Record<string, string> = {
  BadParams: "The contract refused those parameters.",
  UnknownMarket: "There is no such market.",
  MarketClosed: "Stakes on this train are closed.",
  NotSettleable: "The oracle has not written this train's arrival yet.",
  OverCap: "The pool cannot take that much on one train. Try a smaller stake.",
  TooSmall: "That is below the smallest amount the contract takes.",
  TooManyPositions: "This market is full: it has 50 positions.",
  InsufficientShares: "You do not hold that many pool shares.",
  InsufficientFree: "That much is held back for open markets. Try a smaller amount.",
  AlreadySettled: "This market has already settled.",
  OutcomeKnown: "The oracle already knows the outcome, so stakes are closed.",
};

/** A contract or network error in words a person can act on. */
export function explain(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const name = code ? (MarketErrors as Record<string, { message: string }>)[code]?.message : undefined;
  if (name && WORDS[name]) return WORDS[name];
  if (/balance|insufficient|resulting balance/i.test(text)) return "The test account does not hold enough testnet USDC.";
  if (/trustline/i.test(text)) return "The test account has no USDC trustline yet.";
  return `Testnet refused the transaction: ${text.slice(0, 160)}`;
}
