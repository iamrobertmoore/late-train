/**
 * A passkey smart account: the main way to sign on Late Train.
 *
 * The passkey (Touch ID, Windows Hello, a phone or a security key) controls an OpenZeppelin smart
 * account contract on testnet, made with Smart Account Kit. There is no seed phrase and the account
 * holds no XLM: `/api/relay` sponsors every fee, and `/api/drip` sends a new account 0.5 testnet USDC.
 * Each action asks for the passkey once. The kit loads only when someone uses a passkey.
 */
import { ACCOUNT_WASM_HASH, WEBAUTHN_VERIFIER } from "../../api/_lib/chain";
import { CONTRACTS, TESTNET } from "../config";
import { readUsdc } from "../chain/reads";
import { market as readClient } from "../chain/reads";
import { escrow as escrowReadClient } from "../chain/escrow";
import { balanceChange } from "../lib/balance";
import type { Side } from "../lib/model";
import { passkeyHost } from "./host";

type Kit = import("smart-account-kit").SmartAccountKit;

/** Set once a passkey account has been used in this browser, so a return visit restores it. */
const KNOWN = "late-train:passkey";

export type Status = "none" | "working" | "needs-usdc" | "ready" | "error";

export interface PasskeyAccount {
  status: Status;
  /** The smart account's contract address, once known. */
  contractId?: string;
  /** USDC in token units (7 decimals), when known. */
  usdc?: bigint;
  /** What is happening or went wrong, in words. */
  note?: string;
  /** The last transaction this account made, for a link. */
  lastTx?: { hash: string; label: string };
}

/** The stages of one signed action, in order. */
export type Step = "passkey" | "submitting";
export type OnStep = (step: Step) => void;

let current: PasskeyAccount = { status: "none" };
const listeners = new Set<() => void>();
let kitPromise: Promise<Kit> | undefined;
/** Told when the browser's passkey prompt opens. */
let onPrompt: (() => void) | undefined;
/** Told when the passkey prompt has answered. */
let onPrompted: (() => void) | undefined;

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function set(next: Partial<PasskeyAccount> & { status: Status }, replace = false): void {
  current = replace ? next : { ...current, ...next };
  for (const fn of listeners) fn();
}

export function get(): PasskeyAccount {
  return current;
}

/** Whether passkeys are offered on this host at all. */
export function available(): boolean {
  return typeof window !== "undefined" && "PublicKeyCredential" in window && passkeyHost(location) !== undefined;
}

/** Whether this browser has used a passkey account here before. */
export function known(): boolean {
  return localStorage.getItem(KNOWN) !== null;
}

async function loadKit(): Promise<Kit> {
  const host = passkeyHost(location);
  if (!host) throw new Error("Passkeys are not offered on this address.");
  kitPromise ??= (async () => {
    const [{ SmartAccountKit, IndexedDBStorage }, webauthn] = await Promise.all([import("smart-account-kit"), import("@simplewebauthn/browser")]);
    const stamp = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    return new SmartAccountKit({
      rpcUrl: TESTNET.rpcUrl,
      networkPassphrase: TESTNET.networkPassphrase,
      accountWasmHash: ACCOUNT_WASM_HASH,
      webauthnVerifierAddress: WEBAUTHN_VERIFIER,
      storage: new IndexedDBStorage(),
      rpName: "Late Train",
      rpId: host.rpId,
      allowedOrigins: host.allowedOrigins,
      relayerUrl: `${location.origin}/api/relay`,
      webAuthn: {
        // Wrapped so the page can say "waiting for your passkey" while the system sheet is open,
        // and so the passkey's label reads plainly in the device's passkey list.
        async startRegistration(o) {
          o.optionsJSON.user.name = `Late Train rider, ${stamp}`;
          o.optionsJSON.user.displayName = `Late Train rider, ${stamp}`;
          onPrompt?.();
          try {
            return await webauthn.startRegistration(o);
          } finally {
            onPrompted?.();
          }
        },
        async startAuthentication(o) {
          onPrompt?.();
          try {
            return await webauthn.startAuthentication(o);
          } finally {
            onPrompted?.();
          }
        },
      },
    });
  })();
  return kitPromise;
}

/** Runs `fn` with the prompt hooks pointed at `onStep`. */
async function withSteps<T>(onStep: OnStep, fn: () => Promise<T>): Promise<T> {
  onPrompt = () => onStep("passkey");
  onPrompted = () => onStep("submitting");
  try {
    return await fn();
  } finally {
    onPrompt = onPrompted = undefined;
  }
}

/** Reads the account's USDC and works out what it still needs. */
export async function reload(): Promise<void> {
  const id = current.contractId;
  if (!id) return;
  try {
    const usdc = await readUsdc(id);
    set(usdc > 0n || current.status === "ready" ? { status: "ready", usdc, note: undefined } : { status: "needs-usdc", usdc, note: current.status === "working" ? current.note : "Holds no testnet USDC right now." });
  } catch {
    if (current.status !== "ready") set({ status: "needs-usdc", note: "Could not read the balance from testnet." });
  }
}

/** Picks up money that arrived on its own, such as a payout. A failed read changes nothing. */
export async function refreshBalance(): Promise<void> {
  const id = current.contractId;
  if (!id) return;
  const usdc = await readUsdc(id).catch(() => undefined);
  if (usdc === undefined || current.contractId !== id) return;
  const change = balanceChange(current, usdc);
  if (change) set({ ...change, note: undefined });
}

/** On page load: restores the account this browser used last, without a prompt. */
export async function restore(): Promise<void> {
  if (!available() || !known()) return;
  try {
    const kit = await loadKit();
    const r = await kit.connectWallet();
    if (!r) return;
    set({ status: "needs-usdc", contractId: r.contractId, note: undefined });
    await reload();
  } catch {
    set({ status: "none" }, true);
  }
}

async function drip(contractId: string): Promise<{ ok: boolean; hash?: string }> {
  try {
    const r = await fetch("/api/drip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: contractId }) });
    const body = (await r.json().catch(() => ({}))) as { hash?: string };
    return { ok: r.ok, hash: body.hash };
  } catch {
    return { ok: false };
  }
}

async function topUp(contractId: string): Promise<void> {
  set({ status: "working", note: "Asking for 0.5 testnet USDC…" });
  const d = await drip(contractId);
  if (d.hash) set({ status: "working", lastTx: { hash: d.hash, label: "USDC drip" } });
  await reload();
  if (!d.ok && current.status !== "ready") {
    set({ status: "needs-usdc", note: "The USDC drip is not running here. Send testnet USDC to this address from Circle's faucet." });
  }
}

/** Makes a new passkey and a smart account for it, then asks the drip for USDC. */
export async function create(): Promise<void> {
  const sponsor = await fetch("/api/relay").then((r) => r.ok, () => false);
  if (!sponsor) {
    set({ status: "error", note: "The fee sponsor is not running here, so passkeys cannot be used. Use a test account instead." }, true);
    return;
  }
  set({ status: "working", note: "Loading…", contractId: undefined, usdc: undefined, lastTx: undefined }, true);
  try {
    const kit = await loadKit();
    const r = await withSteps(
      (s) => set({ status: "working", note: s === "passkey" ? "Waiting for your passkey…" : "Creating your account on testnet. Late Train pays the fee…" }),
      () => kit.createWallet("Late Train", "Late Train rider", { autoSubmit: true }),
    );
    if (!r.submitResult?.success) {
      throw new Error(r.submitResult && !r.submitResult.success ? r.submitResult.error.message : "The account was not created.");
    }
    localStorage.setItem(KNOWN, "1");
    set({ status: "working", contractId: r.contractId, lastTx: { hash: r.submitResult.hash, label: "Account created" } });
    await topUp(r.contractId);
  } catch (err) {
    set({ status: current.contractId ? "needs-usdc" : "error", note: explainPasskey(err) ?? (err instanceof Error ? err.message : String(err)) });
  }
}

/** Finds a passkey made here before (on this device or synced) and reconnects to its account. */
export async function find(): Promise<void> {
  set({ status: "working", note: "Loading…", contractId: undefined, usdc: undefined, lastTx: undefined }, true);
  try {
    const kit = await loadKit();
    const r = await withSteps(
      (s) => set({ status: "working", note: s === "passkey" ? "Waiting for your passkey…" : "Finding your account on testnet…" }),
      () => kit.connectWallet({ fresh: true }),
    );
    if (!r) throw new Error("No Late Train account was found for that passkey.");
    localStorage.setItem(KNOWN, "1");
    set({ status: "needs-usdc", contractId: r.contractId, note: undefined });
    await reload();
  } catch (err) {
    set({ status: "error", note: explainPasskey(err) ?? (err instanceof Error ? err.message : String(err)) });
  }
}

/** Retries the drip for an account that still holds no USDC. */
export async function finish(): Promise<void> {
  if (current.contractId) await topUp(current.contractId);
}

/** Signs out here. The passkey and the account stay; "find my passkey" reconnects. */
export async function signOut(): Promise<void> {
  try {
    await (await loadKit()).disconnect();
  } catch {
    /* nothing stored */
  }
  set({ status: "none" }, true);
}

/** The status-only reset after an error, back to the sign-in choices. */
export function dismiss(): void {
  if (current.status === "error") set({ status: "none" }, true);
}

// The public testnet RPC sometimes answers -32004 "preflight queue full"; retry those, before any prompt.
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if (!/queue full|try again later|429|-32004/i.test(text) || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

type Assembled<T> = import("sdk17").contract.AssembledTransaction<T>;
interface MarketCalls {
  back(a: { who: string; market: bigint; side: { tag: "Late" | "OnTime"; values: undefined }; stake: bigint }): Promise<Assembled<bigint>>;
  deposit(a: { from: string; amount: bigint }): Promise<Assembled<bigint>>;
  withdraw(a: { to: string; shares: bigint }): Promise<Assembled<bigint>>;
}

let marketPromise: Promise<MarketCalls> | undefined;

/** The market contract client on the kit's SDK, built from the spec the read client already carries. */
function market(): Promise<MarketCalls> {
  marketPromise ??= import("sdk17").then(({ contract }) => {
    const spec = new contract.Spec(readClient.spec.entries.map((e) => e.toXDR("base64")));
    return new contract.Client(spec, { contractId: CONTRACTS.market, ...TESTNET }) as unknown as MarketCalls;
  });
  return marketPromise;
}

interface EscrowCalls {
  lock(a: { sender: string; recipient: string; token: string; amount: bigint; oracle: string; event: unknown; max_delay: bigint; refund_at: bigint }): Promise<Assembled<bigint>>;
}

let escrowPromise: Promise<EscrowCalls> | undefined;

/** The arrival escrow client on the kit's SDK, from the read client's spec. */
function escrow(): Promise<EscrowCalls> {
  escrowPromise ??= import("sdk17").then(({ contract }) => {
    const spec = new contract.Spec(escrowReadClient.spec.entries.map((e) => e.toXDR("base64")));
    return new contract.Client(spec, { contractId: CONTRACTS.escrow, ...TESTNET }) as unknown as EscrowCalls;
  });
  return escrowPromise;
}

async function signed<T, C = MarketCalls>(
  label: string,
  build: (m: C, who: string) => Promise<Assembled<T>>,
  onStep: OnStep,
  client: () => Promise<C> = market as unknown as () => Promise<C>,
): Promise<{ result: T; hash: string }> {
  const who = current.contractId;
  if (!who || current.status === "none") throw new Error("Sign in with a passkey first.");
  const [kit, m] = await Promise.all([loadKit(), client()]);
  const tx = await withRetry(() => build(m, who));
  const r = await withSteps(onStep, () => kit.signAndSubmit(tx));
  if (!r.success) throw new Error(r.error.message);
  set({ status: current.status, lastTx: { hash: r.hash, label } });
  void reload();
  return { result: tx.result, hash: r.hash };
}

export async function back(id: number, side: Side, stake: bigint, onStep: OnStep): Promise<{ payout: bigint; hash: string }> {
  const sideVal = side === "late" ? ({ tag: "Late", values: undefined } as const) : ({ tag: "OnTime", values: undefined } as const);
  const { result, hash } = await signed("Backed", (m, who) => m.back({ who, market: BigInt(id), side: sideVal, stake }), onStep);
  return { payout: result, hash };
}

export async function deposit(amount: bigint, onStep: OnStep): Promise<{ shares: bigint; hash: string }> {
  const { result, hash } = await signed("Deposit", (m, who) => m.deposit({ from: who, amount }), onStep);
  return { shares: result, hash };
}

export async function withdraw(shares: bigint, onStep: OnStep): Promise<{ amount: bigint; hash: string }> {
  const { result, hash } = await signed("Withdrawal", (m, who) => m.withdraw({ to: who, shares }), onStep);
  return { amount: result, hash };
}

/** Locks testnet USDC in the arrival escrow for one train, with one passkey prompt. Returns the deal id. */
export async function lock(a: { recipient: string; amount: bigint; event: unknown; maxDelay: bigint; refundAt: bigint }, onStep: OnStep): Promise<{ id: number; hash: string }> {
  const { result, hash } = await signed(
    "Paid into escrow",
    (e: EscrowCalls, who) => e.lock({ sender: who, recipient: a.recipient, token: CONTRACTS.usdc, amount: a.amount, oracle: CONTRACTS.oracle, event: a.event, max_delay: a.maxDelay, refund_at: a.refundAt }),
    onStep,
    escrow,
  );
  return { id: Number(result), hash };
}

/** Passkey and sponsor failures in plain words, or undefined when the error is something else. */
export function explainPasskey(err: unknown): string | undefined {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "";
  const text = `${name} ${code} ${err instanceof Error ? err.message : String(err)}`;
  if (/NotAllowedError|ERROR_CEREMONY_ABORTED|timed out or was not allowed|AbortError|cancel/i.test(text)) {
    return "The passkey prompt was closed before it finished. Nothing was sent.";
  }
  if (/InvalidStateError|ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED/i.test(text)) {
    return "This device already holds a Late Train passkey. Choose “Find my passkey” instead.";
  }
  if (/SecurityError|ERROR_INVALID_RP_ID|ERROR_INVALID_DOMAIN/i.test(text)) return "Passkeys do not work on this address. Use a test account instead.";
  if (/NotSupportedError|WebAuthn is not supported/i.test(text)) return "This browser cannot make passkeys. Use a test account instead.";
  if (/not found|no .*account|CredentialNotFound|WalletOwnership/i.test(text)) return "No Late Train account was found for that passkey.";
  if (/Too many|budget|sponsor/i.test(text)) return err instanceof Error ? err.message : String(err);
  return undefined;
}
