/**
 * The account the page signs with: a passkey smart account when there is one, else the
 * throwaway test account. Screens talk to this, not to either kind directly.
 */
import { Errors as MarketErrors } from "market-client";
import * as test from "./account";
import type { Side } from "./lib/model";
import * as passkey from "./passkey/account";

export type Kind = "passkey" | "test";
export type Status = "working" | "needs-usdc" | "ready" | "changed" | "error";

export interface Wallet {
  kind: Kind;
  /** G... for the test account, C... for a passkey account; empty while a passkey account is still being made. */
  address: string;
  status: Status;
  usdc?: bigint;
  note?: string;
  /** Which part of making the account is under way, from 1 to SETUP_STEPS. Absent when nothing is being made. */
  step?: number;
  lastTx?: { hash: string; label: string };
}

/** Making either kind of account takes three transactions or prompts. */
export const SETUP_STEPS = 3;

/** Plain words for each stage of a signed action. */
export type OnStep = (text: string) => void;

export const passkeysOffered = passkey.available;

export function get(): Wallet | undefined {
  const p = passkey.get();
  if (p.status !== "none") {
    return { kind: "passkey", address: p.contractId ?? "", status: p.status, usdc: p.usdc, note: p.note, step: p.status === "working" ? p.step : undefined, lastTx: p.lastTx };
  }
  const a = test.get();
  if (!a || a.status === "none") return undefined;
  return { kind: "test", address: a.publicKey, status: a.status === "creating" ? "working" : a.status, usdc: a.usdc, note: a.note, step: a.step };
}

export function subscribe(fn: () => void): () => void {
  const a = test.subscribe(fn);
  const b = passkey.subscribe(fn);
  return () => {
    a();
    b();
  };
}

/** The button that finishes whatever stops this account from paying. */
export const setupLabel = (w: Wallet): string => (w.status === "changed" ? "Use this account" : "Finish account setup");

/** On page load: the passkey account this browser used last, else the stored test account. */
export async function restore(): Promise<void> {
  test.watchOtherTabs();
  await Promise.all([passkey.restore(), test.reload()]);
}

let balanceReadAt = 0;

/** Called on every poll of testnet: a payout or refund lands without the page asking for it. */
export function refreshBalance(): void {
  if (!get()?.address || Date.now() - balanceReadAt < 8_000) return;
  balanceReadAt = Date.now();
  void (get()?.kind === "passkey" ? passkey.refreshBalance() : test.refreshBalance());
}

/** The main sign-in: reconnect if this browser has used a passkey here, else make one. */
export function signIn(): Promise<void> {
  return passkey.known() ? passkey.find() : passkey.create();
}
export const createPasskey = passkey.create;
export const findPasskey = passkey.find;
export const useTestAccount = test.create;

/** Retries whatever setup the current account still needs. */
export function finishSetup(): Promise<void> {
  return get()?.kind === "passkey" ? passkey.finish() : test.create();
}

/** Signs out of a passkey account, or forgets the test account's key. */
export async function signOut(): Promise<void> {
  if (get()?.kind === "passkey") await passkey.signOut();
  else test.forget();
}

export const dismiss = passkey.dismiss;

function passkeySteps(onStep: OnStep): passkey.OnStep {
  return (s) => onStep(s === "passkey" ? "Waiting for your passkey…" : "Sending it. Late Train pays the fee…");
}

const TEST_STEP = "Sending it from your test account…";

export async function back(market: number, side: Side, stake: bigint, onStep: OnStep): Promise<{ payout: bigint; hash: string }> {
  if (get()?.kind === "passkey") return passkey.back(market, side, stake, passkeySteps(onStep));
  onStep(TEST_STEP);
  return test.back(market, side, stake);
}

export async function deposit(amount: bigint, onStep: OnStep): Promise<{ shares: bigint; hash: string }> {
  if (get()?.kind === "passkey") return passkey.deposit(amount, passkeySteps(onStep));
  onStep(TEST_STEP);
  return test.deposit(amount);
}

export async function withdraw(shares: bigint, onStep: OnStep): Promise<{ amount: bigint; hash: string }> {
  if (get()?.kind === "passkey") return passkey.withdraw(shares, passkeySteps(onStep));
  onStep(TEST_STEP);
  return test.withdraw(shares);
}

export interface LockArgs {
  recipient: string;
  amount: bigint;
  /** The train's oracle event id, as bytes. */
  event: test.LockArgs["event"];
  /** Pay the recipient if the train arrives at most this many seconds after its timetable. */
  maxDelay: bigint;
  /** When a deal with no outcome refunds the sender, unix seconds. */
  refundAt: bigint;
}

/** Locks testnet USDC in the arrival escrow: one passkey prompt (the sponsor pays the fee), or the test account. */
export async function lock(a: LockArgs, onStep: OnStep): Promise<{ id: number; hash: string }> {
  if (get()?.kind === "passkey") return passkey.lock(a, passkeySteps(onStep));
  onStep(TEST_STEP);
  return test.lock(a);
}

/** Releases a decided deal with the test account, paying the fee in test XLM. Used when the sponsor is not running. */
export async function releaseWithTestAccount(id: number, onStep: OnStep): Promise<{ to: string; hash: string }> {
  onStep(TEST_STEP);
  return test.release(id);
}

const SWAPPED = "The test account was changed in another tab, so nothing was sent. Check the account and press Use this account.";

const ESCROW_WORDS: Record<string, string> = {
  "1": "The amount must be at least $0.01.",
  "2": "There is no such deposit on the escrow contract.",
  "3": "The oracle has not written this train's arrival yet, so the escrow cannot release.",
  "4": "This deposit has already been released.",
  "5": "The refund time must be in the next 30 days.",
  "7": "The escrow contract cannot be the one you pay.",
  "6": "The recipient cannot receive testnet USDC yet. If that is not fixed by the refund time, the payer gets it back.",
};

/** An arrival escrow error in words. Balance errors come first: the USDC contract's own codes overlap the escrow's. */
export function explainEscrow(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (text === "ACCOUNT_CHANGED") return SWAPPED;
  if (/balance|insufficient|resulting balance|Error\(Contract, #10\)/i.test(text)) return "This account does not hold enough test money.";
  if (/trustline|Error\(Contract, #13\)/i.test(text)) return "That account is not set up to receive USDC yet, so the money could not reach it.";
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  if (code && ESCROW_WORDS[code]) return ESCROW_WORDS[code];
  const pk = passkey.explainPasskey(err);
  if (pk) return pk;
  if (/queue full|-32004|try again/i.test(text)) return "Testnet is busy. Try again in a moment.";
  return `Testnet refused the transaction: ${text.slice(0, 160)}`;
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

/** A passkey, contract or network error in words a person can act on. */
export function explain(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (text === "ACCOUNT_CHANGED") return SWAPPED;
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const name = code ? (MarketErrors as Record<string, { message: string }>)[code]?.message : undefined;
  if (name && WORDS[name]) return WORDS[name];
  const pk = passkey.explainPasskey(err);
  if (pk) return pk;
  if (/balance|insufficient|resulting balance/i.test(text)) return "This account does not hold enough test money.";
  if (/trustline/i.test(text)) return "The test account is not set up for test dollars yet.";
  if (/queue full|-32004|try again/i.test(text)) return "Testnet is busy. Try again in a moment.";
  return `Testnet refused the transaction: ${text.slice(0, 160)}`;
}
