/**
 * What the sponsor relay agrees to pay for, decided before anything touches the network.
 *
 * The relay is the sponsor's only door, so it pays for three shapes and nothing else:
 *  - deploying a passkey smart account: the kit's v0.8.0 account WASM, from the kit's shared deployer;
 *  - a passkey account calling the market: `back`, `deposit` or `withdraw`;
 *  - a passkey account moving its own USDC: `transfer` on the USDC contract;
 *  - the arrival escrow: a passkey account's `lock`, and `release`, which the contract lets anyone
 *    call and which carries no signature at all (it can succeed once per deal, and only once the
 *    oracle's outcome is final; simulation refuses it otherwise, before any fee is spent).
 * Every authorization must come from an address credential (a signature someone else made).
 * A source-account credential would be signed by the sponsor's own envelope signature, so it
 * is refused here and again after simulation.
 */
import { Address, StrKey, xdr } from "sdk17";
import { ACCOUNT_WASM_HASH, ARRIVAL_ESCROW, MARKET, SHARED_DEPLOYER, USDC_SAC } from "./chain.js";

export class Refusal extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "REFUSED",
  ) {
    super(message);
  }
}

/** Contract and function pairs the sponsor pays for. */
export const ALLOWED_CALLS: Readonly<Record<string, readonly string[]>> = {
  [MARKET]: ["back", "deposit", "withdraw"],
  [USDC_SAC]: ["transfer"],
  [ARRIVAL_ESCROW]: ["lock", "release"],
};

/** Calls the contract lets anyone make, with no authorization. Sponsored with no auth entries at all. */
export const UNSIGNED_CALLS: Readonly<Record<string, readonly string[]>> = {
  [ARRIVAL_ESCROW]: ["release"],
};

/**
 * 60 XLM. Most of a fee is storage rent, which climbs steeply once testnet holds more state than its target:
 * a create cost 0.085 XLM on 21 Dec 2026 and 3.65 the next morning, for the same work. So the cap sits well
 * above today's price and only stops runaway calls; the daily budget bounds what the sponsor can spend.
 */
export const MAX_FEE_STROOPS = 600_000_000n;
/** A request body larger than this is not a passkey call. */
export const MAX_BODY_BYTES = 64 * 1024;

export interface Allowed {
  kind: "deploy" | "invoke";
  /** The contract called, or the deployer for a deploy. */
  target: string;
  fn: string;
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
}

/** Hex of a 32-byte hash, whether the SDK hands it over bare or wrapped as `{ value }`. */
export function hashHex(h: Uint8Array | { value: Uint8Array } | undefined): string {
  const b = h instanceof Uint8Array ? h : h?.value;
  return b ? Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("") : "";
}

function credentialAddress(entry: xdr.SorobanAuthorizationEntry): string {
  const c = entry.credentials as unknown as { type: string; address?: { address: xdr.ScAddress }; addressV2?: { address: xdr.ScAddress } };
  const inner = c.type === "sorobanCredentialsAddress" ? c.address : c.type === "sorobanCredentialsAddressV2" ? c.addressV2 : undefined;
  if (!inner) throw new Refusal("Source-account authorization is never sponsored.");
  return Address.fromScAddress(inner.address).toString();
}

/** Throws unless every entry is an address credential. Run on the request and again on the assembled transaction. */
export function assertNoSourceAccountAuth(entries: readonly xdr.SorobanAuthorizationEntry[]): void {
  for (const e of entries) credentialAddress(e);
}

function decode(body: unknown): { func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] } {
  const b = body as { func?: unknown; auth?: unknown; xdr?: unknown } | null;
  if (b && typeof b === "object" && "xdr" in b) throw new Refusal("Signed envelopes are not sponsored; send { func, auth }.");
  if (!b || typeof b.func !== "string" || !Array.isArray(b.auth) || !b.auth.every((a) => typeof a === "string")) {
    throw new Refusal("Expected { func, auth[] }.");
  }
  if (b.auth.length > 8) throw new Refusal("Too many authorization entries.");
  try {
    return {
      func: xdr.HostFunction.fromXDR(b.func, "base64"),
      auth: (b.auth as string[]).map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64")),
    };
  } catch {
    throw new Refusal("That is not valid transaction XDR.");
  }
}

/** Decodes a relay request and returns it only if the sponsor may pay for it. */
export function checkRequest(body: unknown): Allowed {
  const { func, auth } = decode(body);
  assertNoSourceAccountAuth(auth);
  const f = func as unknown as {
    type: string;
    invokeContract?: { contractAddress: xdr.ScAddress; functionName: { toString(): string } };
    createContractV2?: { contractIdPreimage: { type: string; fromAddress?: { address: xdr.ScAddress } }; executable: { type: string; wasmHash?: Uint8Array | { value: Uint8Array } } };
  };

  if (f.type === "hostFunctionTypeCreateContractV2" && f.createContractV2) {
    const { contractIdPreimage: pre, executable } = f.createContractV2;
    if (pre.type !== "contractIdPreimageFromAddress" || !pre.fromAddress) throw new Refusal("Only smart account deploys are sponsored.");
    const deployer = Address.fromScAddress(pre.fromAddress.address).toString();
    if (deployer !== SHARED_DEPLOYER) throw new Refusal("Only the passkey kit's deployer is sponsored.");
    if (hashHex(executable.wasmHash) !== ACCOUNT_WASM_HASH) throw new Refusal("Only the passkey smart account contract is sponsored.");
    if (auth.length === 0) throw new Refusal("A deploy needs the deployer's signature.");
    for (const e of auth) {
      if (credentialAddress(e) !== SHARED_DEPLOYER) throw new Refusal("A deploy may only carry the deployer's signature.");
    }
    return { kind: "deploy", target: deployer, fn: "deploy", func, auth };
  }

  if (f.type === "hostFunctionTypeInvokeContract" && f.invokeContract) {
    const target = Address.fromScAddress(f.invokeContract.contractAddress).toString();
    const fn = f.invokeContract.functionName.toString();
    const allowed = ALLOWED_CALLS[target];
    if (!allowed) throw new Refusal("The sponsor only pays for calls to the market and USDC contracts and the arrival escrow.");
    if (!allowed.includes(fn)) throw new Refusal(`The sponsor does not pay for ${fn} on that contract.`);
    if (UNSIGNED_CALLS[target]?.includes(fn)) {
      if (auth.length > 0) throw new Refusal(`${fn} needs no signature; send it with no authorization entries.`);
      return { kind: "invoke", target, fn, func, auth };
    }
    if (auth.length === 0) throw new Refusal("A sponsored call must carry the passkey account's signature.");
    for (const e of auth) {
      if (!StrKey.isValidContract(credentialAddress(e))) throw new Refusal("Only passkey smart accounts are sponsored.");
    }
    return { kind: "invoke", target, fn, func, auth };
  }

  throw new Refusal("That kind of transaction is not sponsored.");
}

export function checkFee(fee: string | bigint, max = MAX_FEE_STROOPS): void {
  if (BigInt(fee) > max) throw new Refusal("The network fee for that is above the sponsor's limit.", 400, "FEE_LIMIT_EXCEEDED");
}

/** A fixed-window counter per key, in memory. Each warm function instance keeps its own. */
export class RateLimiter {
  private hits = new Map<string, { start: number; count: number }>();
  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** Counts one request for `key`; false when the key is over its limit for this window. */
  take(key: string): boolean {
    const t = this.now();
    const h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      this.hits.set(key, { start: t, count: 1 });
      if (this.hits.size > 10_000) this.sweep(t);
      return true;
    }
    if (h.count >= this.limit) return false;
    h.count++;
    return true;
  }

  /** Takes a counted request back, for one that failed through no fault of the caller. */
  giveBack(key: string): void {
    const h = this.hits.get(key);
    if (h && h.count > 0) h.count--;
  }

  /** Seconds until `key` starts a new window; 0 when it is not in one. */
  retryAfter(key: string): number {
    const h = this.hits.get(key);
    return h ? Math.max(0, Math.ceil((h.start + this.windowMs - this.now()) / 1000)) : 0;
  }

  private sweep(t: number): void {
    for (const [k, h] of this.hits) if (t - h.start >= this.windowMs) this.hits.delete(k);
  }
}

/** The caller's IP: the first hop of x-forwarded-for (Vercel sets it), else x-real-ip. */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || headers.get("x-real-ip")?.trim() || "unknown";
}
